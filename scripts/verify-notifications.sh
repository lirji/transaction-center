#!/usr/bin/env bash
# 在无外网的同一容器网络命名空间内运行 Alertmanager 和回环接收端。
set -euo pipefail
cd "$(dirname "$0")/.."
am='prom/alertmanager:v0.28.1@sha256:27c475db5fb156cab31d5c18a4251ac7ed567746a2483ff264516437a39b15ba'
python='python:3.12-alpine@sha256:bc21b0346f531d55bcf3759f1f03df668fa0f0ba6bb1f5fa50f395f9dd680ea7'
fixture=$(mktemp -d)
server=''
cleanup() {
  if [[ -n "$server" ]]; then docker rm -f -v "$server" >/dev/null; fi
  rm -rf "$fixture"
}
trap cleanup EXIT
chmod 755 "$fixture"
for name in trade-oncall trade-operations; do
  echo "http://127.0.0.1:18081/$name" > "$fixture/$name-url"
done
config=deploy/monitoring/alertmanager.yml
# 先校验原配置，再只压缩分组等待时间。重复提醒仍按原间隔，演练期间不应重复。
docker run --rm --network none --entrypoint /bin/amtool \
  -v "$PWD/$config:/alertmanager.yml:ro" -v "$fixture:/run/secrets:ro" "$am" check-config /alertmanager.yml
sed -E 's/group_wait: [0-9]+s/group_wait: 1s/;s/group_interval: [0-9]+m/group_interval: 2s/' \
  "$config" > "$fixture/drill.yml"
chmod 644 "$fixture"/*
server=$(docker run -d --network none -v "$fixture:/run/secrets:ro" "$am" \
  --config.file=/run/secrets/drill.yml --cluster.listen-address= --web.listen-address=127.0.0.1:9093)
docker run --rm --network "container:$server" \
  -v "$PWD/scripts/verify-notifications.py:/verify.py:ro" \
  -v "$PWD/deploy/monitoring:/rules:ro" "$python" python /verify.py || {
  docker logs "$server" >&2
  exit 1
}
