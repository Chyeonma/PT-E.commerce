#!/usr/bin/env sh
set -eu
project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_root"
./services/payment/mvnw -f services/payment/pom.xml -q package
./services/order/mvnw -f services/order/pom.xml -q package
