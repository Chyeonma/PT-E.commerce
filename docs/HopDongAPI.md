# Hợp đồng API chung — bản nháp (người 3 soạn, cần cả nhóm duyệt)

Tài liệu liên quan: [Đề tài](chu%20de/DeTai.md) · [Sơ đồ](chu%20de/SoDoHeThong.md) · [Registry/Gateway (người 1)](Nguoi1-Registry-Gateway.md).

> Đề tài yêu cầu cả nhóm thống nhất trước: hợp đồng API, tên dịch vụ, định danh, cấu trúc lỗi và trạng thái nghiệp vụ.
> Tài liệu mô tả hành vi hiện tại của các dịch vụ. Những mục cần nhóm duyệt vẫn được đánh dấu. Các ví dụ phản hồi chỉ liệt kê trường liên quan.

## 1. Quy ước chung

| Mục | Quy ước |
|---|---|
| Giao thức | REST/JSON qua HTTP, gửi JSON với `Content-Type: application/json` và mã hóa UTF-8 |
| Truy cập | Order gọi Pricing, Inventory và Payment **qua Gateway** (`http://gateway:8080`). Mỗi dịch vụ đăng ký và gửi heartbeat trực tiếp tới Registry |
| Tên dịch vụ (Registry) | `inventory-service`, `pricing-service`, `order-service`, `payment-service` (khớp `services/gateway/routes.json`) |
| Tiền tố đường dẫn | Gateway giữ nguyên đường dẫn → service phục vụ `/inventory/...`, `/pricing/...`, `/orders/...`, `/payments/...` |
| Tiền | Số nguyên theo đơn vị nhỏ nhất (VND → đồng), kèm `currency` (`"VND"`). Không dùng số thực |
| Thời gian | Chuỗi ISO-8601 UTC, ví dụ `"2026-11-14T08:30:00.000Z"` |
| Mã sản phẩm | `sku` (chuỗi), ví dụ `"P1"` |

### Định danh

| Định danh | Ai sinh | Dạng | Ví dụ |
|---|---|---|---|
| `orderId` | Order | `ord_` + 16 ký tự hex | `ord_3f9a0c1d2e4b5a69` |
| `reservationId` | Inventory | `res_` + hex | `res_8c1e...` |
| `paymentId` | Payment | `pay_` + hex | `pay_a71b...` |
| `X-Request-Id` | Gateway giữ giá trị client gửi hoặc tự tạo | chuỗi | lần vết từng yêu cầu |

### Idempotency-Key

- Client phải gửi `Idempotency-Key` khi tạo đơn. Các API thu tiền và giữ cả giỏ hàng cũng yêu cầu khóa. Order tự sinh khóa cho từng thao tác phía sau.
- Gateway chỉ gửi lại `POST` sang bản sao khác khi request có header này. Vì vậy Order **luôn** gắn khóa khi gọi Inventory/Payment.
- Khóa do bên gọi sinh, **ổn định cho một thao tác logic**. Order dùng khóa suy ra từ đơn hàng:

| Thao tác | Khóa |
|---|---|
| Giữ hàng | `<orderId>:reserve` |
| Thanh toán | `<orderId>:pay` |
| Xác nhận hàng | `<orderId>:confirm` |
| Giải phóng hàng | `<orderId>:release` |
| Hoàn tiền | `<orderId>:refund` |

Khi nhận lại cùng khóa và cùng nội dung, từng API phản hồi như sau.

| API | Kết quả khi gửi lại |
|---|---|
| Tạo đơn | Trả đơn đã lưu với `202` nếu còn dở hoặc `200` nếu đã kết thúc. |
| Giữ cả giỏ | Trả `200` cùng thông tin giữ hàng hiện tại. |
| Thu tiền | Trả kết quả thu tiền ban đầu khi đã xong. Nếu đang xử lý và chưa hết lease, trả `409 idempotency_in_progress` với `Retry-After: 1`. |
| Xác nhận, giải phóng | Inventory dựa vào trạng thái của `reservationId`. Xem mục 3. |
| Hoàn tiền | Payment dựa vào trạng thái của `paymentId`. Xem mục 4. |

Ba API tạo đơn, giữ cả giỏ và thu tiền trả `Idempotent-Replayed: true` khi trả lại kết quả đã lưu. Nếu cùng khóa nhưng nội dung nghiệp vụ khác, các API này trả `422 idempotency_key_mismatch`. Khóa gửi kèm khi xác nhận, giải phóng hoặc hoàn tiền cho phép Gateway thử lại. Các thao tác này chống lặp theo mã tài nguyên và trạng thái hiện tại.

### Cấu trúc lỗi

Order và Payment dùng `ApiAdvice` để trả mã lỗi, thông báo và `requestId`. Ví dụ khi nội dung JSON không hợp lệ

```json
{ "error": "bad_request", "message": "invalid JSON body", "requestId": "..." }
```

| HTTP | `error` | Ý nghĩa |
|---|---|---|
| 400 | `bad_request`, `idempotency_key_required` | Thiếu/sai dữ liệu |
| 402 | `payment_declined` | Thanh toán bị từ chối |
| 404 | `not_found`, `unknown_product` | Không có tài nguyên |
| 409 | `out_of_stock` | Không đủ hàng để giữ |
| 409 | `reservation_expired`, `reservation_released` | Giữ hàng không còn hiệu lực để xác nhận |
| 409 | `idempotency_in_progress` | Yêu cầu trùng đang được xử lý |
| 409 | `not_refundable` | Thanh toán không ở trạng thái hoàn tiền được |
| 409 | `payment_window_expired` | Khóa thanh toán mới đến sau hoặc đúng hạn giữ hàng |
| 413 | `bad_request` | JSON tạo đơn hoặc thu tiền vượt 1 MiB |
| 422 | `idempotency_key_mismatch` | Dùng lại khóa cho nội dung khác |
| 5xx | `internal_error`, (gateway) `no_available_instance`, `upstream_unavailable` | Lỗi tạm thời, có thể thử lại nếu có khóa |

## 2. Pricing — người 2 **[cần người 2 chốt]**

### `GET /pricing/prices/:sku` — GetPrice

```json
200 { "sku": "P1", "unitPrice": 150000, "currency": "VND" }
404 { "error": "unknown_product" }
```

Order chốt giá tại thời điểm tạo đơn và lưu vào đơn. Đổi giá sau đó không ảnh hưởng đơn đã tạo.

## 3. Inventory — người 2 **[cần người 2 chốt]**

### `GET /inventory/stock/:sku` — GetStock

```json
200 { "sku": "P1", "onHand": 10, "reserved": 2, "available": 8 }
```

### `POST /inventory/reservations` — ReserveStock (cần `Idempotency-Key`)

Giữ **toàn bộ** các dòng hàng của đơn theo kiểu được hết hoặc không giữ gì.

```json
Request  { "orderId": "ord_...", "items": [{ "sku": "P1", "quantity": 2 }], "ttlSeconds": 30 }
201      { "reservationId": "res_...", "orderId": "ord_...", "items": [...], "status": "ACTIVE",
           "expiresAt": "2026-11-14T08:30:30.000Z" }
409      { "error": "out_of_stock", "sku": "P1", "requested": 2, "available": 1 }
```

Bản tích hợp hỗ trợ API cả giỏ ở trên, trả `200` khi gửi lại cùng khóa và thêm header
`Idempotent-Replayed: true`. API một sản phẩm của người 2 vẫn có ở
`POST /inventory/reserve`; xem [tài liệu Inventory/Pricing](Nguoi2-Inventory-Pricing.md).

### `POST /inventory/reservations/:reservationId/confirm` — ConfirmReservation (Order gửi `Idempotency-Key` để Gateway có thể thử lại)

```json
200 { "reservationId": "res_...", "status": "CONFIRMED" }
409 { "error": "reservation_expired" }      // đã quá expiresAt (kể cả khi chưa bị dọn)
409 { "error": "reservation_released" }
```

Xác nhận lại một lượt giữ hàng đã `CONFIRMED` trả `200` và `replayed: true` trong JSON. Kho chỉ trừ hàng một lần.

### `POST /inventory/reservations/:reservationId/release` — ReleaseReservation

```json
200 { "reservationId": "res_...", "status": "RELEASED" }   // gọi lại vẫn 200
409 { "error": "reservation_confirmed" }                    // không giải phóng hàng đã bán
```

Nếu đã giải phóng hoặc hết hạn, lệnh giải phóng trả `200` với trạng thái `RELEASED` hoặc `EXPIRED`. API giỏ hàng hiển thị `ACTIVE → CONFIRMED | RELEASED | EXPIRED`.

## 4. Payment — người 3

### `POST /payments` — ChargePayment (**bắt buộc** `Idempotency-Key`)

```json
Request { "orderId": "ord_...", "amount": 300000, "currency": "VND",
          "method": { "type": "card", "token": "tok_ok" } }
201     { "paymentId": "pay_...", "orderId": "ord_...", "amount": 300000, "currency": "VND",
          "status": "SUCCEEDED", "failureCode": null, "createdAt": "...", "updatedAt": "..." }
402     { "error": "payment_declined", "payment": { ..., "status": "FAILED", "failureCode": "card_declined" } }
```

- Thiếu khóa hoặc khóa chỉ có khoảng trắng trả `400 idempotency_key_required`.
- Gửi lại cùng khóa và nội dung sau khi đã xử lý xong trả cùng mã HTTP và kết quả thu tiền, kèm `Idempotent-Replayed: true`. Với lỗi `402`, `requestId` thuộc lần gọi hiện tại nên có thể khác lần đầu.
- Sau khi hoàn tiền, gửi lại lệnh charge với khóa cũ vẫn trả kết quả charge ban đầu;
  dùng `GET /payments/:paymentId` để lấy trạng thái hiện tại (`REFUNDED`).
- `chargeBefore` là hạn ISO-8601 tùy chọn để nhận thanh toán mới. Ví dụ trên bỏ trường này để có thể chạy lại. Khi đặt hàng, Order luôn truyền `chargeBefore` bằng hạn
  giữ hàng `reservation.expiresAt`. Kho kiểm tra thời hạn khi nhận khóa mới. Nếu `now >= chargeBefore`, Payment trả
  `409 payment_window_expired`, không tạo payment/sổ cái. Khóa đã tồn tại vẫn tiếp tục
  xử lý hoặc trả kết quả cũ, kể cả sau hạn. Trường này không nằm trong dấu vân tay
  tài chính (orderId, amount, currency, method), nên vẫn thử lại được các khóa cũ.
  Sai định dạng hạn → `400 bad_request`.
- Các token giả lập (không có cổng thanh toán thật):
  - `tok_ok`: thành công.
  - `tok_declined` mô phỏng thẻ bị từ chối (`card_declined`).
  - `tok_insufficient` mô phỏng thiếu số dư (`insufficient_funds`).
  - `tok_lost_response`: thành công nhưng lần đầu **cố ý mất phản hồi** (chỉ khi `ENABLE_FAULTS=1`), dùng để demo.

Trạng thái payment: `PROCESSING → SUCCEEDED | FAILED`, `SUCCEEDED → REFUNDED`.

### `GET /payments/:paymentId`, `GET /payments?orderId=...`

Tra theo `paymentId` trả trạng thái hiện tại. Tra theo `orderId` trả danh sách `payments`. Thiếu `orderId` khi gọi `GET /payments` trả `400 bad_request`.

### `POST /payments/:paymentId/refund` — RefundPayment

Order gửi khóa `<orderId>:refund` để Gateway có thể thử lại. [PaymentController.refund()](../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java) chỉ nhận `paymentId`. Endpoint này không bắt buộc `Idempotency-Key` và không trả `Idempotent-Replayed`. Kho chỉ hoàn tiền khi chuyển từ `SUCCEEDED` sang `REFUNDED`. Gọi lại cùng `paymentId` vẫn trả `200` và không tạo thêm dòng `refund`.

```json
200 { "paymentId": "pay_...", "status": "REFUNDED", ... }    // gọi lại vẫn 200, chỉ hoàn 1 lần
404 { "error": "not_found" }
409 { "error": "not_refundable" }    // PROCESSING hoặc FAILED
```

### `GET /payments/_ledger?orderId=...` (phục vụ minh chứng)

Sổ cái các lần tính tiền/hoàn tiền thực sự đã ghi nhận:

```json
{ "orderId": "ord_...", "entries": [{ "paymentId": "pay_...", "kind": "charge", "amount": 300000 }], "charges": 1, "refunds": 0 }
```

## 5. Order — người 3

### `POST /orders` — CreateOrder (**bắt buộc** `Idempotency-Key` từ client)

Client sinh một khóa duy nhất cho mỗi lần đặt hàng, ví dụ UUID, trước khi gửi lần đầu.
Nếu mất phản hồi, gửi lại cùng khóa và cùng nội dung. Khóa mới sẽ tạo đơn mới dù giỏ hàng giống nhau.

```json
Request { "customerId": "c1", "items": [{ "sku": "P1", "quantity": 2 }],
          "payment": { "type": "card", "token": "tok_ok" } }
```

| HTTP | Khi nào |
|---|---|
| 201 | Đơn mới, đã chạy đến trạng thái kết thúc (`COMPLETED`, `FAILED`, `REFUNDED`) |
| 202 | Đơn còn dở (kể cả gửi lại khóa cũ), bộ đối soát sẽ xử lý tiếp |
| 200 | Gửi lại cùng `Idempotency-Key`, cùng nội dung và đơn đã kết thúc → trả đơn đã có |
| 400 | `idempotency_key_required` khi thiếu khóa, khóa rỗng hoặc chỉ có khoảng trắng. Chưa tạo đơn, giữ hàng hay tính tiền. |
| 422 | Khóa tạo đơn đã dùng với khách hàng, giỏ hàng hoặc phương thức thanh toán khác |

Số lượng và tổng tiền phải là số nguyên dương, tối đa `9007199254740991`, để các dịch vụ Java/Node.js cùng xử lý chính xác.
Tổng vượt giới hạn → đơn `FAILED` với `failureReason: invalid_total_amount` trước khi giữ hàng.

```json
{ "orderId": "ord_...", "state": "COMPLETED", "failureReason": null,
  "items": [{ "sku": "P1", "quantity": 2, "unitPrice": 150000 }],
  "totalAmount": 300000, "currency": "VND",
  "reservation": { "reservationId": "res_...", "expiresAt": "..." },
  "payment": { "paymentId": "pay_...", "status": "SUCCEEDED" },
  "history": [{ "at": "...", "state": "CREATED" }, ...] }
```

### `GET /orders/:orderId` — GetOrder

Trả `200` kèm trạng thái và lịch sử đơn hiện tại, hoặc `404 not_found` nếu không có đơn. Phản hồi loại bỏ token thanh toán, khóa chống lặp và thông tin lease.

### Trạng thái đơn hàng

```
CREATED ──giá──► PRICED ──giữ hàng──► RESERVED ──► PAYMENT_PENDING ──► PAID ──xác nhận──► COMPLETED
   │               │                     │                │               │
   ▼               ▼                     ▼                ▼               ▼
 FAILED          FAILED                FAILED           FAILED       REFUND_PENDING ──► REFUNDED
(unknown_       (out_of_              (reservation_    (payment_     (reservation_expired /
 product)        stock)                expired)         declined,     reservation_released)
                                                        release hàng)
```

| `failureReason` | Nhánh lỗi trong đề tài |
|---|---|
| `out_of_stock` | Hết hàng |
| `payment_declined` | Thanh toán thất bại → giải phóng giữ hàng |
| `reservation_expired` | Giữ hàng hết hạn trước khi thanh toán (không tính tiền) |
| `reservation_expired` / `reservation_released` + state `REFUNDED` | Đã thanh toán nhưng chưa xác nhận được hàng → hoàn tiền |
| *(đơn nằm ở `PAYMENT_PENDING`/`PAID`/`REFUND_PENDING`)* | Mất phản hồi → bộ đối soát thử lại **cùng khóa** cho đến khi rõ kết quả |

## 6. Kho dữ liệu dùng chung **[cần cả nhóm chốt]**

Các bản sao Payment, Order (và Inventory của người 2) phải dùng chung trạng thái thì mới chống lặp hoặc chống bán vượt được.

Hiện trạng tích hợp: các bản sao Order/Payment dùng chung **PostgreSQL**, mỗi dịch vụ
dùng bảng riêng và không đọc bảng của dịch vụ khác. Các bản sao Inventory/Pricing
dùng **FileStore trên volume `shared-data`**, có khóa liên tiến trình và ghi file nguyên tử.
Volume này dùng trong Compose trên một máy; nếu triển khai nhiều máy cần kho chia sẻ
với cơ chế đồng bộ tương ứng. Nhóm cần chốt lựa chọn lưu trữ này trước khi nộp.
