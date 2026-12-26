#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../deploy/monitoring"
# 固定 Prometheus v3.5.0，多架构镜像只读挂载离线演练数据。
image='prom/prometheus:v3.5.0@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996'
run_promtool() {
  docker run --rm --network none --entrypoint /bin/promtool \
    -v "$PWD:/rules:ro" -w /rules "$image" "$@"
}
run_promtool check rules *-alerts.yml
run_promtool test rules *-alerts.test.yml
