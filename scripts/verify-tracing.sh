#!/usr/bin/env bash
# 每次使用独立项目与回环随机端口，绝不接入现有监控实例。
set -euo pipefail
cd "$(dirname "$0")/.."
TRADE_DRILL_PASSWORD=$(openssl rand -hex 24)
export TRADE_DRILL_PASSWORD
project="trade-trace-$(openssl rand -hex 6)"
compose=(docker compose -p "$project" -f deploy/monitoring/tracing/compose.yml)
# 本机 Docker 默认地址池耗尽时可为本次演练指定独立子网。
if [[ -n "${TRADE_DRILL_SUBNET:-}" ]]; then
  compose+=(-f deploy/monitoring/tracing/subnet.yml)
fi
if [[ ${1:-} == --recovery ]]; then
  TRADE_DRILL_CONFIG=$(mktemp -d)
  export TRADE_DRILL_CONFIG
  compose+=(-f deploy/monitoring/tracing/recovery.yml)
fi
cleanup() {
  "${compose[@]}" down -v
  if [[ ${1:-} == --recovery ]]; then rm -rf "$TRADE_DRILL_CONFIG"; fi
}
trap 'cleanup "$@"' EXIT
trap 'exit 130' INT TERM
if [[ ${1:-} == --recovery ]]; then
  for name in trade-oncall trade-operations; do
    echo "http://relay:8080/$name" > "$TRADE_DRILL_CONFIG/$name-url"
  done
  # 只缩短持续时间和分组等待，保留真实队列年龄阈值与新鲜度条件。
  sed 's/for: 2m/for: 5s/' deploy/monitoring/outbox-alerts.yml > "$TRADE_DRILL_CONFIG/rules.yml"
  sed -E 's/group_wait: [0-9]+s/group_wait: 1s/;s/group_interval: [0-9]+m/group_interval: 2s/' \
    deploy/monitoring/alertmanager.yml > "$TRADE_DRILL_CONFIG/drill.yml"
  chmod 755 "$TRADE_DRILL_CONFIG"
  chmod 644 "$TRADE_DRILL_CONFIG"/*
fi
"${compose[@]}" up -d
grafana=$("${compose[@]}" port grafana 3000)
collector=$("${compose[@]}" port collector 4318)
[[ $grafana == 127.0.0.1:* && $collector == 127.0.0.1:* ]]
# 等首次建库完成后才用已认证查询校验两个数据源。
curl --noproxy '*' -fsS --retry 120 --retry-delay 2 --retry-all-errors --max-time 3 \
  "http://$grafana/api/health" >/dev/null
python3 scripts/verify-tracing.py "${grafana##*:}" --ready
if [[ ${1:-} == --recovery ]]; then
  relay=$("${compose[@]}" port relay 8080)
  [[ $relay == 127.0.0.1:* ]]
  mvn -B -Dtest=PaymentRecoveryIT -Dtrade.drill.relay="${relay##*:}" \
    -Dtrade.tracing.otlp-enabled=true -Dtrade.tracing.otlp-endpoint="http://$collector" \
    -Dsurefire.failIfNoSpecifiedTests=false test
  python3 scripts/verify-tracing.py "${grafana##*:}" --recovery
  exit 0
fi
mvn -B -Dtest=OtlpDrillIT -Dtrade.drill.port="${collector##*:}" -Dsurefire.failIfNoSpecifiedTests=false test
python3 scripts/verify-tracing.py "${grafana##*:}"
