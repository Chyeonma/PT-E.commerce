#!/usr/bin/env sh
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_root"
./mvnw -q -DskipTests package
exec "${JAVA:-java}" -jar services/payment/target/payment-service.jar
