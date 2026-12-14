# Người 3 — Order Orchestrator và Payment lũy đẳng

Hiện thực khối màu tím trong [sơ đồ hệ thống](chu%20de/SoDoHeThong.md). Hợp đồng API chung (đang chờ nhóm duyệt): [HopDongAPI.md](HopDongAPI.md).

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `services/payment/` | Payment Service **Java 21/Maven**, chia thành `api`, `application`, `domain`, `infrastructure` |
| `services/order/` | Order **Java 21/Maven**, chia theo trách nhiệm; `OrderApplication` nối các thành phần |
| `services/inventory/`, `services/pricing/` | Service thật của người 2; mỗi dịch vụ chạy 2 bản sao dùng chung FileStore trên volume |
| `packages/service-kit/` | Tiện ích HTTP/JSON dùng chung |
| `services/payment/src/test/` | JUnit: HTTP, chống lặp giữa các bản sao, lease, hoàn tiền và PostgreSQL |
| `tests/order-payment.test.js` | Hai bản sao **Java Order**, hai bản sao **Java Payment** và Inventory/Pricing thật qua Registry/Gateway; kiểm tra mất phản hồi, đối soát và hết hạn |
| `services/order/src/test/` | JUnit: nghiệp vụ, HTTP, Registry, Gateway client, lease, kho bộ nhớ/PostgreSQL và phục hồi đơn Node.js cũ |
| `docker-compose.yml` | Toàn hệ thống: postgres và các dịch vụ thật, mỗi backend nghiệp vụ có 2 bản sao |
| `scripts/demo-order.sh` | Kịch bản minh chứng đặt hàng và chống thanh toán lặp |

## Đọc code Order

Toàn bộ mã Java nằm trong `services/order/src/main/java/vn/ptecommerce/order/`.
Order là dịch vụ Maven độc lập, chạy JDK 21, HTTP server của JDK, Jackson và JDBC.

```text
services/order/
├── pom.xml, mvnw, mvnw.cmd, .mvn/    # Build độc lập với Payment
├── Dockerfile
├── src/main/java/vn/ptecommerce/order/
│   ├── OrderApplication.java         # Cấu hình, nối thành phần, khởi động và tắt
│   ├── api/                          # Nhận HTTP, kiểm tra JSON, dữ liệu công khai
│   ├── application/                  # Luồng nghiệp vụ, đối soát, lease và các port
│   ├── domain/                       # Đơn hàng, trạng thái, quy tắc tiền và chống lặp
│   └── infrastructure/
│       ├── http/                     # Gọi Gateway bằng HTTP đồng bộ
│       ├── persistence/              # JDBC, SQL riêng, kho bộ nhớ
│       ├── discovery/                # Đăng ký, heartbeat và hủy đăng ký Registry
│       └── json/                     # Cấu hình Jackson
├── src/main/resources/order-schema.sql
└── src/test/                         # JUnit và dữ liệu mẫu từ Node.js cũ
```

Nên đọc theo thứ tự:

| Lớp | Trách nhiệm |
|---|---|
| `domain/OrderState` | Các trạng thái và chuyển tiếp hợp lệ |
| `domain/Order`, `OrderItem`, `Reservation`, `OrderPayment` | Snapshot đơn hàng và các dữ liệu có kiểu cụ thể |
| `application/OrderWorkflow` | Lần lượt lấy giá, giữ hàng, thanh toán, xác nhận và hoàn tiền |
| `application/OrderOrchestrator` | Tạo/lấy đơn và lưu kết quả sau từng bước |
| `application/OrderLease`, `OrderReconciler` | Giữ quyền xử lý, tiếp tục đơn còn dở |
| `application/OrderClients`, `ServiceResponse` | Giao diện có kiểu rõ ràng tới các dịch vụ khác |
| `api/OrderHttpServer`, `CreateOrderRequest`, `OrderResponse` | Route, đọc JSON chính xác và loại token khỏi dữ liệu trả về |
| `infrastructure/http/GatewayOrderClients` | HTTP, timeout, đọc dữ liệu phản hồi và phân loại lỗi |
| `infrastructure/persistence/PostgresOrderStore`, `OrderQueries` | Truyền tham số và đọc kết quả; câu SQL nằm riêng trong `OrderQueries` |

Các bước gọi dịch vụ là lời gọi tuần tự. Mỗi điều kiện có khối lệnh riêng, mỗi hàm
xử lý một bước và SQL không nằm trong luồng nghiệp vụ. Snapshot được sao chép khi
đọc/ghi Store; chỉ snapshot của driver đang giữ lease được lưu.

Mỗi lần nhận đơn có một `lease_token` riêng. Store chỉ cho lưu/gia hạn khi token khớp
và lease chưa hết hạn. Heartbeat gia hạn trong lúc chờ HTTP. Bộ đối soát nhận từng đơn
ngay trước khi xử lý và chỉ thử mỗi đơn một lần trong một lượt quét.

Java tiếp tục dùng bảng `orders` và dữ liệu JSON cũ. Dấu vân tay giữ đúng thứ tự trường
và quy tắc escape của `JSON.stringify`; đơn chưa có hash được tính lại từ dữ liệu gốc.
JUnit dùng fixture tạo từ Node.js để kiểm tra cả gửi lại khóa cũ và tiếp tục đơn
`PAYMENT_PENDING` đang lưu trong PostgreSQL. Khi thay phiên bản, dừng các bản sao Order
cũ rồi khởi động bản Java trên cùng CSDL; không cần xóa volume hay tạo lại đơn.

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
npm test                          # build + JUnit Order/Payment, rồi test tích hợp Node/Java
```

Chạy Order/Payment trên máy cần **JDK 21+**. Mỗi dịch vụ có Maven Wrapper và POM
riêng trong thư mục của mình, không phụ thuộc POM ở thư mục gốc. Wrapper tự tải Maven.
Xem [hướng dẫn chạy Order](../services/order/README.md).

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
CONTAINER_ENGINE=podman sh scripts/test-order-postgres.sh
```

`PAYMENT_TEST_DATABASE_URL` và `ORDER_TEST_DATABASE_URL` phải trỏ tới CSDL kiểm thử riêng.
Test Order tạo schema riêng theo từng test rồi chỉ xóa schema đó; test Payment ghi mã
ngẫu nhiên và không xóa dữ liệu có sẵn. `DATABASE_URL` dùng khi chạy dịch vụ, nhận cả
`postgres://...` và `jdbc:postgresql://...`.

Payment dùng HTTP server của JDK, Jackson cho JSON và PostgreSQL JDBC. API, biến môi trường, tên đăng ký `payment-service`, schema PostgreSQL và cách băm nội dung chống lặp giữ tương thích với dữ liệu trước đây. Order cũng dùng Java 21; Registry/Gateway và Inventory/Pricing dùng Node.js. Dockerfile Payment build nhiều giai đoạn và chạy JRE 21 bằng user không có quyền root. Cấu hình mặc định tắt giả lập lỗi; script demo Order bật nó khi khởi động hệ thống.

## Chống tính tiền hai lần (Mục 2.2.1, 10.6.2)

Client phải gửi `Idempotency-Key` khi gọi `POST /orders`. Order từ chối khóa thiếu hoặc trống
bằng `400 idempotency_key_required` trước khi tạo đơn. Nếu mất phản hồi, client gửi lại cùng khóa
và cùng nội dung để nhận lại đơn cũ, kể cả khi Gateway chuyển sang bản sao Order khác.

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

## Ghi chú về tầng dữ liệu PostgreSQL (hiện trạng và hướng tách 3 container)

Theo [đề tài](chu%20de/DeTai.md) và [kiến thức nền tảng](chu%20de/KienThucNenTang.md#kien-truc-ba-tang), hệ thống tách tầng xử lý nghiệp vụ stateless (nhân bản nhiều tiến trình) khỏi tầng dữ liệu để các bản sao của cùng một dịch vụ luôn thấy trạng thái nhất quán (lease đơn hàng trên `orders`, chống tính tiền lặp trên `payments` và `payment_ledger`), đồng thời không yêu cầu dựng cơ chế nhân bản CSDL phức tạp.

- **Hiện trạng trong `docker-compose.yml`:** Đang dùng **1 container `postgres`** chung cho Order và Payment để gọn nhẹ khi chạy toàn bộ hệ thống trên một máy. Về quyền sở hữu dữ liệu, Order chỉ truy cập bảng `orders` còn Payment chỉ truy cập `payments` và `payment_ledger`, không đọc/ghi chéo bảng của nhau và vẫn giao tiếp qua Gateway để giữ liên kết lỏng. Inventory và Pricing hiện dùng `FileStore` JSON trên volume `shared-data` (chỉ phù hợp khi các bản sao chạy trên cùng một máy).
- **Ghi chú kiến trúc (3 PostgreSQL container):** Nếu áp dụng triệt để nguyên tắc **mỗi dịch vụ có CSDL riêng (Database-per-Service)** và bỏ giới hạn phụ thuộc volume cục bộ của `FileStore` khi chạy đa máy, hệ thống **cần dùng 3 container PostgreSQL độc lập**:
  1. **PostgreSQL cho `order-service`**: tách hẳn khỏi Payment để lỗi/bảo trì DB không ảnh hưởng chéo giữa điều phối đơn và thanh toán.
  2. **PostgreSQL cho `payment-service`**: cô lập hoàn toàn dữ liệu giao dịch và sổ cái (`payments`, `payment_ledger`).
  3. **PostgreSQL cho khối `inventory-service` / `pricing-service`**: thay thế `FileStore` JSON trên `shared-data`, giúp các bản sao Inventory/Pricing chạy trên nhiều máy khác nhau vẫn đảm bảo giao dịch nguyên tử (giữ hàng theo TTL, cập nhật tồn kho và bảng giá).

## Biến môi trường

| Dịch vụ | Biến |
|---|---|
| Payment | `PORT`, `REGISTRY_URL`, `DATABASE_URL`, `PAYMENT_PROCESSING_MS` (0), `PAYMENT_LEASE_MS` (10000), `ENABLE_FAULTS` |
| Order | `PORT`, `REGISTRY_URL`, `GATEWAY_URL`, `DATABASE_URL`, `RESERVATION_TTL_SECONDS` (30), `PAYMENT_SAFETY_MARGIN_MS` (1000), `DOWNSTREAM_TIMEOUT_MS` (5000), `DOWNSTREAM_ATTEMPTS` (3), `RETRY_DELAY_MS` (200), `ORDER_LEASE_MS` (15000), `RECONCILE_INTERVAL_MS` (5000), `RECONCILE_MIN_AGE_MS` (3000) |

Không đặt `DATABASE_URL` → dùng kho trong bộ nhớ. Chỉ an toàn khi chạy **một** bản sao.

## Việc còn lại

- [ ] Nhóm duyệt [HopDongAPI.md](HopDongAPI.md), nhất là phần Inventory/Pricing của người 2 và việc dùng chung PostgreSQL.
- [x] Tích hợp Inventory/Pricing của người 2, bổ sung giữ nguyên tử cả giỏ hàng và chuyển test tích hợp sang service thật.
- [ ] Chạy `scripts/demo-order.sh` trên môi trường trình diễn và lưu minh chứng.
- [ ] Viết báo cáo: liên hệ Mục 2.2.1, 10.6.2, 12.1.2, và giải thích vì sao dùng Saga thay cho 2PC.
