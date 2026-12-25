# Người 3 — Order Orchestrator và Payment lũy đẳng

Hiện thực khối màu tím trong [sơ đồ hệ thống](chu%20de/SoDoHeThong.md). Hợp đồng API chung (đang chờ nhóm duyệt): [HopDongAPI.md](HopDongAPI.md).

## Đọc nhanh theo đề bài

[Phần của sinh viên 3](chu%20de/DeTai.md#sinh-vien-3) có hai ý chính. **Order điều phối đặt hàng** và **Payment xử lý yêu cầu gửi lại mà chỉ thu tiền một lần**. Hãy đọc bốn hàm dưới đây trước khi xem cấu hình Spring.

[OrderController](../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java) nhận `POST /orders` để tạo đơn và `GET /orders/{orderId}` để xem trạng thái. Khi cần thu tiền, Order gọi `POST /payments` qua Gateway để đến [PaymentController](../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java).

| Thứ tự | Mở hàm | Câu hỏi cần trả lời |
|---|---|---|
| 1 | [OrderWorkflow.nextStep()](../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java) | Đơn đang ở bước nào? Đọc `switch` theo luồng lấy giá → giữ hàng → kiểm tra hạn → thanh toán → xác nhận kho. |
| 2 | [OrderOrchestrator.drive()](../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java) | Nếu Order dừng giữa chừng thì sao? Sau mỗi bước, `store.save()` lưu trạng thái để lần sau tiếp tục. |
| 3 | [PaymentService.charge()](../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java) | Ai được thu tiền? Chỉ bên nhận được `acquired = true` gọi `processor.charge()`. Nếu không giành được quyền xử lý một giao dịch đã có, Payment gọi `replayOrReject()`. |
| 4 | [PostgresPaymentStore.claimPayment()](../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java) | Nếu hai bản sao cùng nhận yêu cầu thì sao? Xem `INSERT_PAYMENT` trong [PaymentQueries](../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java). Ràng buộc khóa duy nhất ở PostgreSQL chỉ cho một bên tạo giao dịch. |

**Ví dụ mất phản hồi** — Payment đã thu tiền cho đơn `ord_42` nhưng Order chưa nhận được phản hồi. [GatewayOrderClients.charge()](../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java) vẫn gửi khóa `ord_42:pay` khi thử lại. Bản sao Payment khác đọc kết quả đã lưu và trả lại cùng mã giao dịch. [Bài kiểm thử mất phản hồi](../tests/order-payment.test.js#L331) kiểm tra đơn `COMPLETED` và sổ cái có đúng một dòng `charge`.

### Các nhánh lỗi trong `OrderWorkflow`

- Kho báo hết hàng → `FAILED` trước khi gọi Payment.
- Giữ hàng hết hạn trước khi Payment nhận giao dịch mới → `FAILED`, không thu tiền.
- Thẻ bị từ chối → trả hàng đã giữ → `FAILED`.
- Chưa rõ kết quả thu tiền sau các lần thử → giữ `PAYMENT_PENDING` → [OrderReconciler](../services/order/src/main/java/vn/ptecommerce/order/application/OrderReconciler.java) thử lại cùng khóa.
- Đã thu tiền nhưng kho báo giữ hàng hết hạn → `REFUND_PENDING` → hoàn tiền thành công → `REFUNDED`.

Xem thêm hai bài kiểm thử [10 yêu cầu trùng trên hai bản sao](../tests/order-payment.test.js#L136) và [gửi lại sau khi mất phản hồi](../tests/order-payment.test.js#L149). Cả hai cùng đếm số lần thu tiền trong sổ cái.

### Đọc kèm mã nguồn

[Bản HTML ngoại tuyến](../artifacts/nguoi-3/doc-code.html) đặt lời giải thích cạnh từng đoạn mã. [Bản Markdown](../artifacts/nguoi-3/huong-dan.md) dẫn tới file gốc. Để ôn phần người 3, đọc bài 1, 6–12 và 15 trước.

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `services/payment/` | Payment Service dùng Spring Boot, Java 21 và Maven |
| `services/order/` | Order Service dùng Spring Boot, Java 21 và Maven |
| `services/inventory/`, `services/pricing/` | Service thật của người 2; mỗi dịch vụ chạy 2 bản sao dùng chung FileStore trên volume |
| `packages/service-kit/` | Tiện ích HTTP/JSON dùng chung |
| `services/payment/src/test/` | JUnit: HTTP, chống lặp giữa các bản sao, lease, hoàn tiền và PostgreSQL |
| `tests/order-payment.test.js` | Hai bản sao **Java Order**, hai bản sao **Java Payment** và Inventory/Pricing thật qua Registry/Gateway; kiểm tra mất phản hồi, đối soát và hết hạn |
| `services/order/src/test/` | JUnit: nghiệp vụ, HTTP, Registry, Gateway client, lease, kho bộ nhớ/PostgreSQL và phục hồi đơn Node.js cũ |
| `docker-compose.yml` | Toàn hệ thống: postgres và các dịch vụ thật, mỗi backend nghiệp vụ có 2 bản sao |
| `scripts/demo-order.sh` | Kịch bản minh chứng đặt hàng và chống thanh toán lặp |

## Spring Boot quản lý những gì?

Mỗi dịch vụ đóng gói thành một JAR riêng. Khi chạy `java -jar`, hàm `main` gọi
`SpringApplication.run(...)`. Spring đọc `application.yml`, tìm các lớp có `@Service`, `@Component`, `@RestController` và các hàm `@Bean`, rồi truyền các đối tượng cần thiết vào constructor. Tomcat nhúng tiếp nhận yêu cầu HTTP.

| Việc cần tìm | Nơi đọc trong mỗi dịch vụ |
|---|---|
| Cổng HTTP, cấu hình Registry và thời hạn xử lý | [application.yml của Order](../services/order/src/main/resources/application.yml) và [application.yml của Payment](../services/payment/src/main/resources/application.yml) lấy giá trị từ các biến môi trường cũ |
| Tạo các đối tượng nghiệp vụ | Spring tự tạo `OrderOrchestrator` và `PaymentService` nhờ `@Service`. Các thành phần hỗ trợ nằm trong [OrderConfiguration](../services/order/src/main/java/vn/ptecommerce/order/config/OrderConfiguration.java) và [PaymentConfiguration](../services/payment/src/main/java/vn/ptecommerce/payment/config/PaymentConfiguration.java) |
| Đăng ký bản sao | `RegistryConfiguration` cấp mã bản sao. `RegistryClient` lấy cổng khi Tomcat sẵn sàng, dùng `@Scheduled` để đăng ký và gửi heartbeat qua `RestClient`, rồi hủy đăng ký bằng `@PreDestroy` khi tắt |
| Nhận HTTP và trả lỗi | `@RestController` định tuyến. `@Valid` kiểm tra dữ liệu đầu vào. `api/ApiAdvice` giới hạn nội dung JSON ở 1 MiB và trả mã lỗi kèm `requestId` |
| Chọn nơi lưu dữ liệu | `infrastructure/persistence/StorageConfiguration` tạo pool HikariCP khi có `DATABASE_URL`. Nếu thiếu biến này, mỗi tiến trình có một kho bộ nhớ riêng |

Khi chạy nhiều bản sao, cấu hình cùng PostgreSQL để các bản sao nhìn thấy cùng đơn
và giao dịch. Nếu đã đặt `DATABASE_URL` nhưng PostgreSQL chưa sẵn sàng, ứng dụng chờ
và thử lại. Các câu SQL, khóa hàng, khóa chống lặp và quy tắc chuyển trạng thái vẫn
do mã nghiệp vụ và kho dữ liệu thực hiện.

## Đọc code Order

Toàn bộ mã Java nằm trong `services/order/src/main/java/vn/ptecommerce/order/`.
Để tìm hiểu cách khởi động, mở [OrderApplication](../services/order/src/main/java/vn/ptecommerce/order/OrderApplication.java).
`@SpringBootApplication` cho phép Spring tìm các lớp cấu hình và controller bên dưới
package `order`. `@EnableScheduling` bật tác vụ đối soát định kỳ.

```text
services/order/
├── pom.xml, mvnw, mvnw.cmd, .mvn/    # Build độc lập với Payment
├── Dockerfile
├── src/main/java/vn/ptecommerce/order/
│   ├── OrderApplication.java         # Khởi động Spring Boot, bật lịch đối soát
│   ├── config/                       # Cấu hình Spring, Gateway và Registry
│   ├── api/                          # Nhận HTTP, kiểm tra JSON, dữ liệu công khai
│   ├── application/                  # Luồng nghiệp vụ, đối soát, lease và các port
│   ├── domain/                       # Đơn hàng, trạng thái, quy tắc tiền và chống lặp
│   └── infrastructure/
│       ├── http/                     # Gọi Gateway qua RestClient
│       ├── persistence/              # JdbcTemplate, SQL riêng, kho bộ nhớ
│       ├── discovery/                # Đăng ký, heartbeat và hủy đăng ký Registry
│       └── json/                     # Cấu hình Jackson
├── src/main/resources/               # application.yml, order-schema.sql
└── src/test/                         # JUnit và dữ liệu mẫu từ Node.js cũ
```

Để theo dõi một lần đặt hàng, đặt breakpoint trong
[OrderController.create](../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java),
rồi đi vào `OrderOrchestrator.create()`, `drive()` và `OrderWorkflow.nextStep()`.
Khi gặp một lời gọi ra ngoài, mở `GatewayOrderClients`. Khi cần biết đơn được lưu
lúc nào, quay lại `drive()` và tìm `store.save(...)`.

| Lớp | Trách nhiệm |
|---|---|
| `domain/OrderState` | Các trạng thái và chuyển tiếp hợp lệ |
| `domain/Order`, `OrderItem`, `Reservation`, `OrderPayment` | Snapshot đơn hàng và các dữ liệu có kiểu cụ thể |
| `application/OrderWorkflow` | Lần lượt lấy giá, giữ hàng, thanh toán, xác nhận và hoàn tiền |
| `application/OrderOrchestrator` | Tạo/lấy đơn và lưu kết quả sau từng bước |
| `application/OrderLease`, `OrderReconciler` | Lease được gia hạn trong lúc xử lý. Tác vụ `@Scheduled` quét các đơn còn dở theo `RECONCILE_INTERVAL_MS` |
| `application/OrderClients`, `ServiceResponse` | Giao diện có kiểu rõ ràng tới các dịch vụ khác |
| `api/OrderController`, `CreateOrderRequest`, `OrderResponse` | Nhận yêu cầu, kiểm tra số lượng chính xác và loại token khỏi dữ liệu trả về |
| `infrastructure/http/GatewayOrderClients` | Dùng `RestClient.exchange()` để đọc cả các mã 402, 409, 422 và phân loại lỗi cho workflow |
| `infrastructure/persistence/PostgresOrderStore`, `OrderQueries` | Dùng `JdbcTemplate` truyền tham số và đọc kết quả của SQL trong `OrderQueries` |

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
[PaymentApplication](../services/payment/src/main/java/vn/ptecommerce/payment/PaymentApplication.java)
khởi động Spring Boot. Để theo dõi một lần thu tiền, bắt đầu tại
[PaymentController.charge](../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java)
rồi đi vào `PaymentService.charge()`.

| Lớp | Trách nhiệm |
|---|---|
| `api/PaymentController`, `api/ApiAdvice` | Nhận yêu cầu thu tiền, hoàn tiền, truy vấn và ánh xạ lỗi nghiệp vụ sang mã HTTP |
| `api/LostResponseConfiguration` | Khi `ENABLE_FAULTS=1`, cho phép ngắt kết nối sau khi đã ghi giao dịch để kiểm thử `tok_lost_response` |
| `api/ChargeRequest`, `api/PaymentResponse` | Đọc JSON chính xác, chuyển request thành command; chỉ trả các trường công khai |
| `application/ChargeCommand` | Kiểm tra dữ liệu đầu vào nghiệp vụ, dùng được cả ngoài HTTP |
| `application/PaymentService` | Điều phối charge, refund, gửi lại và truy vấn qua interface |
| `application/PaymentException`, `application/PaymentFingerprint` | Mã lỗi nghiệp vụ và nhận diện request trùng; không phụ thuộc HTTP/Jackson |
| `domain/PaymentRecord`, `domain/PaymentStatus`, `domain/PaymentMethod` | Dữ liệu và trạng thái nghiệp vụ |
| `domain/PaymentStore`, `domain/PaymentProcessor` | Interface lưu trữ nguyên tử và xử lý thanh toán; không phụ thuộc JDBC |
| `infrastructure/persistence/` | `PaymentQueries` chứa SQL của `PostgresPaymentStore`. `TransactionTemplate` giữ thao tác khóa dòng, ghi sổ cái và cập nhật trạng thái trong cùng giao dịch |
| `infrastructure/processor/` | Bộ mô phỏng theo token demo |
| `infrastructure/discovery/`, `infrastructure/json/` | Registry client và cấu hình JSON |

Luồng thanh toán: `HTTP → ChargeRequest → ChargeCommand → PaymentService → claimPayment → processor → completeCharge`.
Nếu khóa đã có, Payment so sánh nội dung và trạng thái. Khi bản sao cũ mất quyền xử lý, yêu cầu cùng nội dung có thể tiếp quản giao dịch đang dở.

Khi hoàn tiền, Order gửi `<orderId>:refund` để Gateway có thể thử lại. `PaymentController.refund()` nhận `paymentId` ngay cả khi thiếu header. `PaymentService.refund()` gọi kho để chuyển `SUCCEEDED → REFUNDED` và ghi sổ trong cùng giao dịch. Những lần sau vẫn trả `200`, không thêm dòng hoàn tiền và không gắn `Idempotent-Replayed`.

Chiều phụ thuộc: `api → application → domain`; `infrastructure` triển khai interface trong
`domain`. `PaymentConfiguration` nối các cài đặt cụ thể. Test có cấu trúc tương ứng trong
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
PAYMENT_TEST_DATABASE_URL=postgres://user:password@localhost:5432/test_db ./mvnw test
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

Order và Payment dùng Spring MVC, Jackson và Spring JDBC. Tên đăng ký `order-service`
và `payment-service`, schema PostgreSQL và cách băm nội dung chống lặp giữ tương thích
với dữ liệu trước đây. Registry, Gateway, Inventory và Pricing dùng Node.js. Hai Dockerfile
build nhiều giai đoạn và chạy JRE 21 bằng tài khoản không có quyền root. Mặc định
Payment tắt giả lập lỗi. Script demo Order bật tính năng này khi khởi động hệ thống.

## Chống tính tiền hai lần (Mục 2.2.1, 10.6.2)

Client phải gửi `Idempotency-Key` khi gọi `POST /orders`. Order từ chối khóa thiếu hoặc trống
bằng `400 idempotency_key_required` trước khi tạo đơn. Nếu mất phản hồi, client gửi lại cùng khóa
và cùng nội dung để nhận lại đơn cũ, kể cả khi Gateway chuyển sang bản sao Order khác.

1. Order gửi `POST /payments` với `Idempotency-Key: <orderId>:pay`. Khóa này suy ra từ đơn hàng, nên mọi lần gửi lại đều giống nhau.
2. Payment `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING`. Chỉ **một** bản sao giành được khóa, vì ràng buộc UNIQUE nằm trong CSDL dùng chung, không nằm trong RAM của từng tiến trình.
3. Bản sao giành được khóa gọi bộ mô phỏng. Nếu thành công, `completeCharge()` ghi sổ cái `charge` và chuyển sang `SUCCEEDED` trong **cùng một giao dịch**. Nếu bị từ chối, Payment lưu `FAILED` và không ghi dòng `charge`. Sổ cái có `UNIQUE(payment_id, kind)`, nên dù hai bản sao cùng hoàn tất thì vẫn chỉ có một dòng `charge`.
4. Với khóa đã tồn tại, `replayOrReject()` kiểm tra nội dung trước khi trả kết quả.
   - Khác nội dung → `422 idempotency_key_mismatch`.
   - Cùng nội dung, còn đang xử lý → `409 idempotency_in_progress` và `Retry-After: 1`.
   - Đã xong → trả lại kết quả thu tiền với `Idempotent-Replayed: true`. Nếu thẻ bị từ chối, mã HTTP vẫn là `402`, còn `requestId` ứng với từng lần gọi.
5. Nếu bản sao dừng ở `PROCESSING` và lease đã hết, yêu cầu tiếp theo có cùng khóa và nội dung có thể tiếp quản **cùng `paymentId`**. Xem `TAKE_OVER` trong `PaymentQueries`.

## Điều phối đơn hàng (Mục 12.1.2)

Máy trạng thái `CREATED → PRICED → RESERVED → PAYMENT_PENDING → PAID → COMPLETED`, với các nhánh `FAILED`, `REFUND_PENDING → REFUNDED` (chi tiết ở [HopDongAPI.md §5](HopDongAPI.md#5-order--người-3)).

- Đơn được lưu sau mỗi bước với token lease còn hiệu lực; heartbeat duy trì quyền xử lý trong lúc chờ dịch vụ khác.
- Cùng khóa tạo đơn nhưng khác khách hàng, giỏ hàng hoặc phương thức thanh toán → `422 idempotency_key_mismatch`. Đơn và tổng tiền phải dùng số nguyên chính xác, dương, trong giới hạn JavaScript.
- Với lỗi mạng, HTTP `408`, `429`, `5xx` hoặc `409 idempotency_in_progress`, Order thử lại **cùng khóa** theo `DOWNSTREAM_ATTEMPTS`. Nếu vẫn lỗi, đơn dừng ở trạng thái hiện tại và trả `202`.
- **Bộ đối soát** chạy mỗi `RECONCILE_INTERVAL_MS` trên mọi bản sao Order, nhận từng đơn còn dở (kể cả đơn của bản sao đã chết) ngay trước khi chạy tiếp.
- Giữ hàng sắp hết hạn (thời gian còn lại ≤ `PAYMENT_SAFETY_MARGIN_MS`) → không thanh toán, giải phóng hàng.
- Khi chưa rõ kết quả thanh toán, thử lại cùng khóa kèm `chargeBefore = reservation.expiresAt`. Payment kiểm tra hạn ngay trong thao tác nhận khóa mới: quá hạn và chưa nhận thanh toán → `409 payment_window_expired`, không tạo charge. Giao dịch đã nhận trước hạn vẫn được tiếp tục/trả lại kết quả; nếu không xác nhận được hàng thì hoàn tiền. Không dựa vào một lần GET không thấy giao dịch để kết luận an toàn.
- HTTP thành công phải có đúng mã giao dịch, đơn hàng, số tiền, tiền tệ và trạng thái. Phản hồi charge/confirm/refund thiếu hoặc sai dữ liệu giữ đơn chờ đối soát.
- Đã thanh toán nhưng xác nhận hàng bị `409` (hết hạn hoặc đã giải phóng) → hoàn tiền (bước bù kiểu Saga). Nhóm chọn cách này thay cho 2PC vì các dịch vụ độc lập, giao tiếp qua HTTP và không có bộ điều phối giao dịch chung.
- Nếu lệnh giải phóng hàng thất bại, Order ghi cảnh báo. Inventory tự giải phóng khi hết TTL.

## Lưu trữ dữ liệu

Trong [cấu hình Compose](../docker-compose.yml), Order và Payment dùng chung một container
PostgreSQL. Các bản sao Order dùng bảng `orders` để nhận quyền xử lý đơn. Các bản sao
Payment dùng `payments` và `payment_ledger` để chống tính tiền lặp. Hai dịch vụ gọi nhau
qua Gateway và mỗi dịch vụ chỉ truy cập bảng của mình.

Inventory và Pricing dùng `FileStore` trên volume `shared-data` cho các bản sao chạy cùng máy.

## Biến môi trường

Xem [application.yml của Order](../services/order/src/main/resources/application.yml) và [application.yml của Payment](../services/payment/src/main/resources/application.yml). Các tên kết thúc bằng `_MS` dùng mili giây, còn `_SECONDS` dùng giây.

| Phạm vi | Biến và giá trị mặc định khi chạy JAR riêng |
|---|---|
| Cả hai | `PORT=3000`, `INSTANCE_ID` mặc định theo tên dịch vụ và tên máy. Khi chạy cả hai trên cùng máy, chọn hai cổng khác nhau. |
| Registry | `REGISTRY_URL` trống thì bỏ qua đăng ký. `ADVERTISE_HOST` trống thì tự tìm IPv4 khi đăng ký. `REGISTRY_TTL_SECONDS=10`, heartbeat chạy mỗi 1/3 TTL. |
| Dữ liệu và demo | `DATABASE_URL` trống thì mỗi tiến trình dùng bộ nhớ riêng. Khi chạy nhiều bản sao, dùng PostgreSQL chung. `DEMO_EVENTS_URL` trống thì không gửi sự kiện đến Demo Console. |
| Payment | `PAYMENT_PROCESSING_MS=0`, `PAYMENT_LEASE_MS=10000`, `ENABLE_FAULTS=0`. Chỉ đặt `ENABLE_FAULTS=1` để thử `tok_lost_response`. |
| Order gọi Gateway | `GATEWAY_URL=http://localhost:8080`, `DOWNSTREAM_TIMEOUT_MS=5000`, `DOWNSTREAM_ATTEMPTS=3` (kể cả lần đầu), `RETRY_DELAY_MS=200`. |
| Order giữ hàng | `RESERVATION_TTL_SECONDS=30`, `PAYMENT_SAFETY_MARGIN_MS=1000`. |
| Order phục hồi | `ORDER_LEASE_MS=15000`, `RECONCILE_INTERVAL_MS=5000`, `RECONCILE_MIN_AGE_MS=3000`. |

Trong [Docker Compose](../docker-compose.yml), Payment dùng `PAYMENT_PROCESSING_MS=300` để mô phỏng độ trễ. Giá trị `0` trong bảng áp dụng khi chạy JAR với cấu hình mặc định.

## Tiến độ và minh chứng

- [ ] Nhóm duyệt [HopDongAPI.md](HopDongAPI.md), nhất là phần Inventory/Pricing của người 2 và việc dùng chung PostgreSQL.
- [x] Tích hợp Inventory/Pricing của người 2, bổ sung giữ nguyên tử cả giỏ hàng và chuyển test tích hợp sang service thật.
- [ ] Chạy `scripts/demo-order.sh` trên môi trường trình diễn và lưu minh chứng.
- [x] Báo cáo đã trình bày các mục 2.2.1, 10.6.2, 12.1.2 và lý do dùng Saga thay cho 2PC.
- [x] Đã kiểm tra 115 bài tự động gồm 38 JUnit Order, 29 JUnit Payment và 48 bài Node.js cùng kiểm thử tích hợp. Có 14 bài PostgreSQL trong tổng số JUnit.
