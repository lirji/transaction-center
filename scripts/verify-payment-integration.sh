#!/usr/bin/env bash
# 仅在隔离 Linux runner 上启动本次核验的临时服务。端口冲突直接失败，不接管已有服务。
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077
broker=''
store=''
cleanup() {
  if [[ -n "$store" ]]; then docker rm -fv "$store" >/dev/null; fi
  if [[ -n "$broker" ]]; then docker rm -fv "$broker" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# 固定 Kafka 3.9.1、MinIO 2025.7.23 和 mc 2025.7.21 的镜像摘要，不使用宿主机的共享桶或主题。
broker=$(docker run -d -p 127.0.0.1:9092:9092 \
  apache/kafka@sha256:4ceccc577f03f51f6af8dbfda55194d0d892f4fa7913ffbded567ce3895622ed)
export MINIO_ROOT_USER=verification-admin
MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)
export MINIO_ROOT_PASSWORD
store=$(docker run -d -p 127.0.0.1::9000 -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD \
  --entrypoint /bin/bash bitnamilegacy/minio@sha256:6dabb4a2088c9a79908de3bc05f4586c23ad2182c8908e7e3acbf61c1467fb20 \
  -ec 'exec minio server /tmp/verification --address :9000')
TRADE_ARCHIVE_TEST_ENDPOINT="http://$(docker port "$store" 9000/tcp)"
export TRADE_ARCHIVE_TEST_ENDPOINT
curl --fail --silent --show-error --retry 25 --retry-delay 2 --retry-connrefused --max-time 3 \
  "$TRADE_ARCHIVE_TEST_ENDPOINT/minio/health/ready" >/dev/null
export TRADE_ARCHIVE_WRITE_KEY=verification-writer TRADE_ARCHIVE_RESTORE_KEY=verification-reader
TRADE_ARCHIVE_WRITE_SECRET=$(openssl rand -hex 24)
TRADE_ARCHIVE_RESTORE_SECRET=$(openssl rand -hex 24)
export TRADE_ARCHIVE_WRITE_SECRET TRADE_ARCHIVE_RESTORE_SECRET
docker run --rm -i --network "container:$store" --entrypoint /bin/bash \
  -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD -e TRADE_ARCHIVE_WRITE_KEY -e TRADE_ARCHIVE_WRITE_SECRET \
  -e TRADE_ARCHIVE_RESTORE_KEY -e TRADE_ARCHIVE_RESTORE_SECRET \
  bitnamilegacy/minio-client@sha256:73bd39f7899a0cef12b8dd5df13aa93a3ed1aaa44236542442e9ac76819ac158 -es <<'INIT'
export HOME=/tmp
mc alias set teststore http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
mc mb teststore/trade-audit-verification
mc version enable teststore/trade-audit-verification
mc admin user add teststore "$TRADE_ARCHIVE_WRITE_KEY" "$TRADE_ARCHIVE_WRITE_SECRET"
mc admin user add teststore "$TRADE_ARCHIVE_RESTORE_KEY" "$TRADE_ARCHIVE_RESTORE_SECRET"
cat >/tmp/write.json <<'POLICY'
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Action":["s3:GetBucketVersioning"],"Resource":["arn:aws:s3:::trade-audit-verification"]},
  {"Effect":"Allow","Action":["s3:GetObject","s3:GetObjectVersion","s3:PutObject"],"Resource":["arn:aws:s3:::trade-audit-verification/*"]}
]}
POLICY
cat >/tmp/read.json <<'POLICY'
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Action":["s3:GetObjectVersion","s3:GetObject"],"Resource":["arn:aws:s3:::trade-audit-verification/*"]}
]}
POLICY
mc admin policy create teststore archive-write /tmp/write.json
mc admin policy create teststore archive-read /tmp/read.json
mc admin policy attach teststore archive-write --user "$TRADE_ARCHIVE_WRITE_KEY"
mc admin policy attach teststore archive-read --user "$TRADE_ARCHIVE_RESTORE_KEY"
INIT
unset MINIO_ROOT_PASSWORD MINIO_ROOT_USER
docker exec "$broker" /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list
MAVEN_ARGS="${MAVEN_ARGS:-} -Dtrade.test.kafka.bootstrap=127.0.0.1:9092" bash scripts/verify.sh
