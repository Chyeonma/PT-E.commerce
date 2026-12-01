#!/usr/bin/env sh
# Run Java tests against a disposable PostgreSQL, isolated from the application's database.
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_root"
engine=${CONTAINER_ENGINE:-docker}
container_name="pt-payment-java-test-$(date +%s)-$$"
"$engine" run -d --rm --pull=never --name "$container_name" \
  --tmpfs /var/lib/postgresql/data:rw \
  -e POSTGRES_USER=payment_test -e POSTGRES_PASSWORD=payment_test -e POSTGRES_DB=payment_test \
  -p 127.0.0.1::5432 docker.io/library/postgres:16-alpine >/dev/null
cleanup() { "$engine" stop --time 1 "$container_name" >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM
attempt=0
until "$engine" exec "$container_name" pg_isready -U payment_test -d payment_test >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    "$engine" logs "$container_name"
    exit 1
  fi
  sleep 1
done
db_port=$("$engine" port "$container_name" 5432/tcp | sed -n 's/^127\.0\.0\.1://p')
case "$db_port" in ''|*[!0-9]*) echo 'Cannot determine PostgreSQL test port' >&2; exit 1 ;; esac
PAYMENT_TEST_DATABASE_URL="postgres://payment_test:payment_test@127.0.0.1:$db_port/payment_test" \
  ./services/payment/mvnw -f services/payment/pom.xml -B -ntp verify "$@"
