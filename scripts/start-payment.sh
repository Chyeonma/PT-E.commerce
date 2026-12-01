#!/usr/bin/env sh
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_root/services/payment"
./mvnw -q -DskipTests package
exec "${JAVA:-java}" -jar target/payment-service.jar
