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
cleanup() {
  "${compose[@]}" down -v
}
trap cleanup EXIT
trap 'exit 130' INT TERM
"${compose[@]}" up -d
grafana=$("${compose[@]}" port grafana 3000)
collector=$("${compose[@]}" port collector 4318)
[[ $grafana == 127.0.0.1:* && $collector == 127.0.0.1:* ]]
# 等首次建库完成后才用已认证查询校验两个数据源。
curl --noproxy '*' -fsS --retry 120 --retry-delay 2 --retry-all-errors --max-time 3 \
  "http://$grafana/api/health" >/dev/null
python3 scripts/verify-tracing.py "${grafana##*:}" --ready
mvn -B -Dtest=OtlpDrillIT -Dtrade.drill.port="${collector##*:}" -Dsurefire.failIfNoSpecifiedTests=false test
python3 scripts/verify-tracing.py "${grafana##*:}"
