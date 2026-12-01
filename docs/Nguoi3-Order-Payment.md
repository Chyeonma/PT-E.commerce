# Người 3 — Order Orchestrator và Payment lũy đẳng

Hiện thực khối màu tím trong [sơ đồ hệ thống](chu%20de/SoDoHeThong.md). Hợp đồng API chung (đang chờ nhóm duyệt): [HopDongAPI.md](HopDongAPI.md).

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `services/payment/` | Payment Service **Java 21/Maven**, chia thành `api`, `application`, `domain`, `infrastructure` |
| `services/order/` | Order Node.js, chia thành `api`, `application`, `domain`, `infrastructure`; `index.js` nối các thành phần |
| `services/inventory/`, `services/pricing/` | Service thật của người 2; mỗi dịch vụ chạy 2 bản sao dùng chung FileStore trên volume |
| `packages/service-kit/` | Tiện ích HTTP/JSON dùng chung |
| `services/payment/src/test/` | JUnit: HTTP, chống lặp giữa các bản sao, lease, hoàn tiền và PostgreSQL |
| `tests/order-payment.test.js` | Gọi Payment **Java thật** và 2 bản sao Inventory/Pricing thật qua Registry/Gateway; gồm mất phản hồi, phục hồi và hết hạn giữ hàng |
| `tests/order-orchestrator.test.js`, `tests/order-store.test.js` | Kiểm tra phản hồi không hợp lệ, tổng tiền, heartbeat, tiếp quản lease và hợp đồng kho bộ nhớ |
| `tests/pg-stores.test.js` | Test kho Order với PostgreSQL thật (bỏ qua nếu không có `DATABASE_URL`) |
| `docker-compose.yml` | Toàn hệ thống: postgres và các dịch vụ thật, mỗi backend nghiệp vụ có 2 bản sao |
| `scripts/demo-order.sh` | Kịch bản minh chứng đặt hàng và chống thanh toán lặp |

## Đọc code Order

```text
services/order/
├── index.js                         # Khởi tạo, đăng ký Registry, dừng dịch vụ
├── api/
│   └── order-server.js              # Route HTTP, mã lỗi, dữ liệu công khai
├── application/
│   ├── order-orchestrator.js        # Chạy từng bước của đơn hàng
│   ├── order-reconciler.js          # Tìm và tiếp tục các đơn còn dở
│   └── order-lease.js               # Gia hạn quyền xử lý, phát hiện mất quyền
├── domain/
│   ├── order.js                    # Đầu vào, dấu vân tay, tính tiền, chuyển trạng thái
│   └── order-states.js             # Các trạng thái và chuyển tiếp hợp lệ
└── infrastructure/
    ├── downstream-client.js        # HTTP tới Gateway, timeout, phân loại lỗi tạm thời
    └── persistence/
        ├── memory-order-store.js   # Phát triển/test một tiến trình
        └── postgres-order-store.js # Kho chia sẻ, lease nguyên tử, migration
```

Nên đọc `domain/order-states.js`, sau đó `application/order-orchestrator.js` để thấy
luồng nghiệp vụ. `api/order-server.js` chuyển HTTP thành lời gọi `create`/`get`;
`order-reconciler.js` gọi lại cùng luồng `drive` với đơn đang chờ. Application nhận
Store và Downstream qua constructor; không chứa SQL, route HTTP hay lịch đối soát.
Domain không phụ thuộc HTTP hoặc PostgreSQL. Cấu hình chạy và phụ thuộc npm vẫn ở
gốc `services/order/`.

Mỗi lần nhận đơn có một `lease_token` riêng, kể cả khi cùng `instanceId` nhận lại.
Store chỉ cho lưu/gia hạn khi token khớp và lease chưa hết hạn. `OrderLease` gia hạn
định kỳ trong lúc chờ HTTP; bộ đối soát nhận từng đơn ngay trước khi xử lý và mỗi đơn
chỉ được thử một lần trong một lượt quét. Không giữ lease cho cả hàng đợi.

PostgreSQL tự bổ sung `lease_token` khi khởi động. Đơn cũ chưa có `requestHash` vẫn
được kiểm tra khóa trùng bằng dữ liệu đầu vào đã lưu. Khi triển khai, cập nhật Payment
trước Order để hỗ trợ `chargeBefore`, và thay toàn bộ bản sao Order cũ trước khi chạy
bản mới; worker cũ chưa kiểm tra token.

## Đọc code Payment

Các lớp Java nằm trong `services/payment/src/main/java/vn/ptecommerce/payment/`.
`PaymentApplication.java` ở thư mục này khởi tạo các thành phần; các lớp còn lại được
chia theo trách nhiệm. Nên đọc theo thứ tự:

| Lớp | Trách nhiệm |
|---|---|
| `api/PaymentHttpServer` | Ghép route với từng hàm xử lý và ánh xạ lỗi nghiệp vụ sang mã HTTP |
| `api/ChargeRequest`, `api/PaymentResponse` | Đọc JSON chính xác, chuyển request thành command; chỉ trả các trường công khai |
| `application/ChargeCommand` | Kiểm tra dữ liệu đầu vào nghiệp vụ, dùng được cả ngoài HTTP |
| `application/PaymentService` | Điều phối charge, refund, gửi lại và truy vấn qua interface |
| `application/PaymentException`, `application/PaymentFingerprint` | Mã lỗi nghiệp vụ và nhận diện request trùng; không phụ thuộc HTTP/Jackson |
| `domain/PaymentRecord`, `domain/PaymentStatus`, `domain/PaymentMethod` | Dữ liệu và trạng thái nghiệp vụ |
| `domain/PaymentStore`, `domain/PaymentProcessor` | Interface lưu trữ nguyên tử và xử lý thanh toán; không phụ thuộc JDBC |
| `infrastructure/persistence/` | Cài đặt Memory/PostgreSQL; đổi lỗi JDBC thành `PaymentStore.StorageException` |
| `infrastructure/processor/` | Bộ mô phỏng theo token demo |
| `infrastructure/discovery/`, `infrastructure/json/` | Registry client và cấu hình JSON |

Luồng thanh toán: `HTTP → ChargeRequest → ChargeCommand → PaymentService → claimPayment → processor → completeCharge`.
Khi khóa đã tồn tại, Service trả kết quả charge ban đầu hoặc lỗi đang xử lý/khác nội dung.
Hoàn tiền cũng đi qua `PaymentService`, rồi Store cập nhật trạng thái và sổ cái trong cùng transaction.

Chiều phụ thuộc: `api → application → domain`; `infrastructure` triển khai interface trong
`domain`. `PaymentApplication` nối các cài đặt cụ thể. Test có cấu trúc tương ứng trong
`src/test/java/vn/ptecommerce/payment/api`, `application`, `infrastructure/persistence`
và `infrastructure/discovery`; test application dùng processor thay thế, không mở HTTP.

PostgreSQL bổ sung cột `completed_at` khi khởi động và khôi phục giá trị cho dữ liệu cũ
từ dòng `charge` trong sổ cái. Vì vậy `POST /payments` gửi lại sau khi hoàn tiền vẫn trả
đúng trạng thái và thời điểm của charge ban đầu; `GET /payments/:id` trả trạng thái hiện tại.

## Chạy

```bash
docker compose up --build -d
sh scripts/demo-order.sh          # cần curl, jq; tự bật ENABLE_FAULTS=1 cho Payment
npm test                          # build + JUnit Payment, rồi test tích hợp Node/Java
```

Chạy Payment trên máy: cần **JDK 21+**. Toàn bộ cấu hình Java và Maven Wrapper nằm
trong `services/payment`, không phụ thuộc POM ở thư mục gốc. Wrapper tự tải Maven,
không cần cài Maven riêng.

```bash
cd services/payment
./mvnw package
PORT=3004 REGISTRY_URL=http://localhost:4000 ADVERTISE_HOST=127.0.0.1 \
  java -jar target/payment-service.jar

./mvnw test                       # JUnit không cần DB; bỏ qua test PostgreSQL
PAYMENT_TEST_DATABASE_URL=postgres://shop:shop@localhost:5432/shop ./mvnw test
```

Từ thư mục gốc, `npm run start:payment` build rồi chạy Java; `npm run test:payment`
chạy JUnit. Kiểm thử PostgreSQL tạm cũng chạy từ thư mục gốc:

```bash
# Hoặc tự tạo PostgreSQL tạm, chạy test rồi tự dọn container (cần image postgres:16-alpine):
CONTAINER_ENGINE=podman sh scripts/test-payment-postgres.sh
```

`PAYMENT_TEST_DATABASE_URL` phải trỏ tới CSDL kiểm thử riêng. Các test PostgreSQL tạo bảng nếu thiếu và ghi bản ghi có mã ngẫu nhiên; không xóa dữ liệu có sẵn. `DATABASE_URL` là biến của dịch vụ khi chạy, nhận cả `postgres://...` và `jdbc:postgresql://...`.

Payment dùng HTTP server của JDK, Jackson cho JSON và PostgreSQL JDBC. API, biến môi trường, tên đăng ký `payment-service`, schema PostgreSQL và cách băm nội dung chống lặp giữ tương thích với dữ liệu trước đây. Registry/Gateway, Order và Inventory/Pricing dùng Node.js. Dockerfile Payment build nhiều giai đoạn và chạy JRE 21 bằng user không có quyền root. Cấu hình mặc định tắt giả lập lỗi; script demo Order bật nó khi khởi động hệ thống.

## Chống tính tiền hai lần (Mục 2.2.1, 10.6.2)

1. Order gửi `POST /payments` với `Idempotency-Key: <orderId>:pay`. Khóa này suy ra từ đơn hàng, nên mọi lần gửi lại đều giống nhau.
2. Payment `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING`. Chỉ **một** bản sao giành được khóa, vì ràng buộc UNIQUE nằm trong CSDL dùng chung, không nằm trong RAM của từng tiến trình.
3. Bản sao giành được khóa gọi cổng thanh toán (giả lập), rồi trong **một transaction** ghi sổ cái `charge` và đổi trạng thái `SUCCEEDED`/`FAILED`. Sổ cái có `UNIQUE(payment_id, kind)`, nên dù hai bản sao cùng hoàn tất thì vẫn chỉ có một dòng `charge`.
4. Yêu cầu trùng xử lý như sau:
   - đã xong → trả lại kết quả cũ (`Idempotent-Replayed: true`);
   - đang xử lý → `409` + `Retry-After`;
   - khác nội dung → `422`.
5. Bản sao chết khi đang `PROCESSING` → hết lease (`PAYMENT_LEASE_MS`) → bản sao khác tiếp quản **cùng `paymentId`**.

## Điều phối đơn hàng (Mục 12.1.2)

Máy trạng thái `CREATED → PRICED → RESERVED → PAYMENT_PENDING → PAID → COMPLETED`, với các nhánh `FAILED`, `REFUND_PENDING → REFUNDED` (chi tiết ở [HopDongAPI.md §5](HopDongAPI.md#5-order--người-3)).

- Đơn được lưu sau mỗi bước với token lease còn hiệu lực; heartbeat duy trì quyền xử lý trong lúc chờ dịch vụ khác.
- Cùng khóa tạo đơn nhưng khác khách hàng, giỏ hàng hoặc phương thức thanh toán → `422 idempotency_key_mismatch`. Đơn và tổng tiền phải dùng số nguyên chính xác, dương, trong giới hạn JavaScript.
- Lỗi tạm thời (mạng, 5xx, `409 in_progress`): thử lại ngay vài lần **cùng khóa**. Nếu vẫn lỗi, đơn dừng ở trạng thái hiện tại và trả `202`.
- **Bộ đối soát** chạy mỗi `RECONCILE_INTERVAL_MS` trên mọi bản sao Order, nhận từng đơn còn dở (kể cả đơn của bản sao đã chết) ngay trước khi chạy tiếp.
- Giữ hàng sắp hết hạn (< `PAYMENT_SAFETY_MARGIN_MS`) → không thanh toán, giải phóng hàng.
- Khi chưa rõ kết quả thanh toán, thử lại cùng khóa kèm `chargeBefore = reservation.expiresAt`. Payment kiểm tra hạn ngay trong thao tác nhận khóa mới: quá hạn và chưa nhận thanh toán → `409 payment_window_expired`, không tạo charge. Giao dịch đã nhận trước hạn vẫn được tiếp tục/trả lại kết quả; nếu không xác nhận được hàng thì hoàn tiền. Không dựa vào một lần GET không thấy giao dịch để kết luận an toàn.
- HTTP thành công phải có đúng mã giao dịch, đơn hàng, số tiền, tiền tệ và trạng thái. Phản hồi charge/confirm/refund thiếu hoặc sai dữ liệu giữ đơn chờ đối soát.
- Đã thanh toán nhưng xác nhận hàng bị `409` (hết hạn hoặc đã giải phóng) → hoàn tiền (bước bù kiểu Saga). Nhóm chọn cách này thay cho 2PC vì các dịch vụ độc lập, giao tiếp qua HTTP và không có bộ điều phối giao dịch chung.
- Không giải phóng được giữ hàng cũng không sao, vì giữ hàng là soft-state và tự hết hạn theo TTL.

## Biến môi trường

| Dịch vụ | Biến |
|---|---|
| Payment | `PORT`, `REGISTRY_URL`, `DATABASE_URL`, `PAYMENT_PROCESSING_MS` (0), `PAYMENT_LEASE_MS` (10000), `ENABLE_FAULTS` |
| Order | `PORT`, `REGISTRY_URL`, `GATEWAY_URL`, `DATABASE_URL`, `RESERVATION_TTL_SECONDS` (30), `PAYMENT_SAFETY_MARGIN_MS` (1000), `DOWNSTREAM_TIMEOUT_MS` (5000), `ORDER_LEASE_MS` (15000), `RECONCILE_INTERVAL_MS` (5000), `RECONCILE_MIN_AGE_MS` (3000) |

Không đặt `DATABASE_URL` → dùng kho trong bộ nhớ. Chỉ an toàn khi chạy **một** bản sao.

## Việc còn lại

- [ ] Nhóm duyệt [HopDongAPI.md](HopDongAPI.md), nhất là phần Inventory/Pricing của người 2 và việc dùng chung PostgreSQL.
- [x] Tích hợp Inventory/Pricing của người 2, bổ sung giữ nguyên tử cả giỏ hàng và chuyển test tích hợp sang service thật.
- [ ] Chạy `scripts/demo-order.sh` trên môi trường trình diễn và lưu minh chứng.
- [ ] Viết báo cáo: liên hệ Mục 2.2.1, 10.6.2, 12.1.2, và giải thích vì sao dùng Saga thay cho 2PC.
