#!/usr/bin/env sh
# Demo minh chứng người 3: gửi lại yêu cầu thanh toán sau khi mất phản hồi vẫn trả kết quả
# phù hợp và chỉ ghi nhận MỘT lần tính tiền; cộng thêm luồng đặt hàng và các nhánh lỗi.
# Yêu cầu: docker compose, curl, jq.
set -e
GW=${GW:-http://localhost:8080}
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.nguoi3.yml"
RUN=$(date +%s)

pay() { # pay <key> <orderId> <token>
  curl -s -D /tmp/demo-n3-headers -X POST "$GW/payments" -H 'content-type: application/json' \
    -H "Idempotency-Key: $1" \
    -d "{\"orderId\":\"$2\",\"amount\":300000,\"currency\":\"VND\",\"method\":{\"type\":\"card\",\"token\":\"$3\"}}"
}
hdr() { grep -i "^$1:" /tmp/demo-n3-headers | tr -d '\r' | sed 's/^[^:]*: //'; }
charges() { curl -s "$GW/payments/_ledger?orderId=$1" | jq '.charges'; }

if [ "${SKIP_UP:-0}" != "1" ]; then
  echo "== 0. Khởi động hệ thống (registry, gateway, postgres, 2 inventory, 2 pricing, 2 payment, 2 order)"
  $COMPOSE up --build -d
  echo "   chờ các dịch vụ đăng ký vào registry..."
  for _ in $(seq 1 30); do
    n=$(curl -s "$GW/gateway/routes" 2>/dev/null | jq '[.routes[].instances | length] | min' 2>/dev/null || echo 0)
    [ "${n:-0}" -ge 1 ] && break
    sleep 1
  done
fi
curl -s "$GW/gateway/routes" | jq -r '.routes[] | "   \(.service): \([.instances[].instanceId] | join(", "))"'

echo
echo "== 1. MINH CHỨNG: thanh toán bị mất phản hồi rồi được gửi lại"
ORD="ord_demo_lost_$RUN"
echo "-- 1a. Gửi trực tiếp tới 1 bản sao Payment (không qua gateway), token tok_lost_response:"
set +e
$COMPOSE exec -T gateway node -e '
  (async () => {
    const orderId = process.argv[1];
    const registry = process.env.REGISTRY_URL;
    const { instances } = await (await fetch(registry + "/services/payment-service")).json();
    const response = await fetch(instances[0].endpoint + "/payments", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": orderId + ":pay" },
      body: JSON.stringify({ orderId, amount: 300000, currency: "VND",
        method: { type: "card", token: "tok_lost_response" } }),
    });
    await response.text();
  })().catch(() => { process.exitCode = 1; });
' "$ORD" >/dev/null 2>&1
echo "   -> client KHÔNG nhận được phản hồi (exit=$?, kết nối bị đóng)"
set -e
echo "   sổ cái: charges = $(charges "$ORD")   (tiền đã bị tính dù client không biết)"
echo "-- 1b. Client gửi lại CÙNG Idempotency-Key qua gateway:"
pay "$ORD:pay" "$ORD" tok_lost_response | jq -c '{paymentId, status}'
echo "   Idempotent-Replayed: $(hdr idempotent-replayed)   X-Served-By: $(hdr x-served-by)"
echo "   sổ cái: charges = $(charges "$ORD")   <- vẫn 1"

echo
echo "== 2. 10 yêu cầu trùng ĐỒNG THỜI (cùng khóa) qua gateway -> 2 bản sao Payment"
ORD="ord_demo_conc_$RUN"
for i in $(seq 1 10); do
  ( curl -s -o /dev/null -w '%{http_code}\n' -X POST "$GW/payments" -H 'content-type: application/json' \
      -H "Idempotency-Key: $ORD:pay" \
      -d "{\"orderId\":\"$ORD\",\"amount\":300000,\"currency\":\"VND\",\"method\":{\"token\":\"tok_ok\"}}" ) &
done > /tmp/demo-n3-codes
wait
echo "   mã HTTP: $(sort /tmp/demo-n3-codes | uniq -c | tr '\n' ' ')  (201 = xử lý, 409 = đang xử lý)"
echo "   sổ cái: charges = $(charges "$ORD")"

echo
echo "== 3. Đặt hàng hoàn chỉnh qua gateway (Order -> Pricing -> Inventory -> Payment -> Inventory)"
curl -s -X POST "$GW/orders" -H 'content-type: application/json' -H "Idempotency-Key: client-$RUN-1" \
  -d '{"customerId":"c1","items":[{"sku":"P1","quantity":2}],"payment":{"type":"card","token":"tok_ok"}}' \
  > /tmp/demo-n3-order
jq -c '{orderId, state, totalAmount, history: [.history[].state]}' /tmp/demo-n3-order
OID=$(jq -r .orderId /tmp/demo-n3-order)
echo "   sổ cái: charges = $(charges "$OID")"
echo "-- Gửi lại CreateOrder cùng Idempotency-Key -> cùng đơn:"
curl -s -X POST "$GW/orders" -H 'content-type: application/json' -H "Idempotency-Key: client-$RUN-1" \
  -d '{"customerId":"c1","items":[{"sku":"P1","quantity":2}],"payment":{"type":"card","token":"tok_ok"}}' \
  | jq -c '{orderId, state}'

echo
echo "== 4. Đơn có thanh toán mất phản hồi -> gateway tự gửi lại sang bản sao khác (có Idempotency-Key)"
curl -s -X POST "$GW/orders" -H 'content-type: application/json' \
  -d '{"customerId":"c1","items":[{"sku":"P2","quantity":1}],"payment":{"token":"tok_lost_response"}}' \
  > /tmp/demo-n3-order
jq -c '{orderId, state}' /tmp/demo-n3-order
echo "   sổ cái: charges = $(charges "$(jq -r .orderId /tmp/demo-n3-order)")"

echo
echo "== 5. Các nhánh lỗi"
echo "-- Hết hàng (P_LAST mặc định chỉ có 1):"
curl -s -X POST "$GW/orders" -H 'content-type: application/json' \
  -d '{"customerId":"c1","items":[{"sku":"P_LAST","quantity":2}],"payment":{"token":"tok_ok"}}' | jq -c '{state, failureReason}'
echo "-- Thẻ bị từ chối (giữ hàng được giải phóng):"
curl -s -X POST "$GW/orders" -H 'content-type: application/json' \
  -d '{"customerId":"c1","items":[{"sku":"P1","quantity":1}],"payment":{"token":"tok_declined"}}' | jq -c '{state, failureReason}'
curl -s "$GW/inventory/stock/P1" | jq -c .

echo
echo "Xong. Xem log: $COMPOSE logs payment-service order-service | tail -40"
echo "Dừng:       $COMPOSE down"
