#!/usr/bin/env sh
# Helpers sourced by the three demo scripts.
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_root"
GW=${GW:-http://localhost:8080}
REG=${REG:-http://localhost:4000}
RUN="$(date +%s)-$$"
for command_name in docker curl jq; do
  command -v "$command_name" >/dev/null 2>&1 || { echo "Cần cài $command_name để chạy demo" >&2; exit 1; }
done
demo_tmp=$(mktemp -d)
trap 'rm -rf "$demo_tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

compose() { docker compose "$@"; }

start_demo() {
  if [ "${SKIP_UP:-0}" != "1" ]; then compose up --build -d "$@"; fi
}

wait_instances() {
  service_name=$1
  expected=$2
  attempt=0
  while [ "$attempt" -lt 60 ]; do
    count=$(curl -fsS "$REG/services/$service_name" 2>/dev/null | jq -r '.instances | length' 2>/dev/null || echo 0)
    if [ "${count:-0}" -eq "$expected" ]; then return; fi
    attempt=$((attempt + 1))
    sleep 1
  done
  echo "Timeout: $service_name chưa có đủ $expected bản sao" >&2
  return 1
}
