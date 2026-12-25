# Order Service — Spring Boot và Java 21

Điều phối lấy giá, giữ hàng, thanh toán, xác nhận và hoàn tiền qua Gateway.
Order có dự án Maven riêng, độc lập với Payment.

## Chạy

Từ thư mục `services/order`, cần JDK 21+:

```sh
./mvnw package
PORT=3003 GATEWAY_URL=http://localhost:8080 \
  REGISTRY_URL=http://localhost:4000 ADVERTISE_HOST=127.0.0.1 \
  DATABASE_URL=postgres://shop:shop@localhost:5432/shop \
  java -jar target/order-service.jar
```

Từ gốc repo: `npm run start:order`. Chạy toàn hệ thống: `docker compose up --build -d`.
Maven Wrapper và cấu hình Java đều nằm trong thư mục này. Không đặt `DATABASE_URL`
thì dùng kho bộ nhớ, chỉ dành cho một tiến trình.

Trong PowerShell, từ thư mục `services/order`, có thể chạy riêng Order để xem `/health`.
Cần Gateway và các dịch vụ liên quan để xử lý trọn vẹn một đơn.

```powershell
.\mvnw.cmd package
$env:PORT = "3003"
java -jar target/order-service.jar
# Mở cửa sổ PowerShell thứ hai
Invoke-RestMethod http://localhost:3003/health
```

## Đọc code

1. [OrderWorkflow.nextStep()](src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java) chọn bước tiếp theo theo trạng thái đơn. Bắt đầu từ `CREATED` và đọc lần lượt các nhánh `case`.
2. [OrderOrchestrator.drive()](src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java) gọi `nextStep()` và lưu đơn sau mỗi bước. `WAIT` cho biết cần thử lại sau.
3. [GatewayOrderClients.charge()](src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java) gửi khóa `<orderId>:pay` qua Gateway. Xem [cách Payment chống thu tiền lặp](../../docs/Nguoi3-Order-Payment.md#đọc-nhanh-theo-đề-bài).
4. [OrderReconciler.runOnce()](src/main/java/vn/ptecommerce/order/application/OrderReconciler.java) nhận đơn còn dở và gọi lại `drive()`. `OrderLease` gia hạn quyền xử lý để hai bản sao tránh ghi đè kết quả của nhau.

### Phần hỗ trợ

- `OrderApplication` khởi động Spring Boot. Spring tạo `OrderOrchestrator` qua `@Service` và `OrderReconciler` qua `@Component`. `OrderConfiguration` cấu hình client gọi Gateway và lịch chạy.
- `OrderController` nhận yêu cầu tạo và xem đơn. `ApiAdvice` xử lý lỗi. `OrderResponse` loại token khỏi phản hồi.
- `RegistryConfiguration` tạo mã bản sao. `RegistryClient` đăng ký cổng thực tế của Tomcat, gửi heartbeat định kỳ và hủy đăng ký khi tắt.
- `StorageConfiguration` chọn kho bộ nhớ hoặc PostgreSQL. `PostgresOrderStore` dùng `JdbcTemplate` chạy SQL trong `OrderQueries`.

## API và dữ liệu cũ

- `POST /orders` bắt buộc có `Idempotency-Key`. Dùng một khóa riêng cho mỗi lần đặt hàng và giữ nguyên khóa khi gửi lại. Thiếu khóa hoặc khóa trống sẽ trả về `400 idempotency_key_required`.
- `GET /orders/:orderId`: xem trạng thái đơn.
- `GET /health`: kiểm tra dịch vụ.

Xem [hợp đồng API](../../docs/HopDongAPI.md#5-order--người-3).
API, tên đăng ký `order-service`, khóa thao tác và bảng PostgreSQL giữ tương thích
với Order Node.js trước đây. Khi thay phiên bản, dừng bản sao cũ rồi khởi động Java
trên cùng CSDL. Không xóa volume; Java tiếp tục xử lý các đơn còn dở.

## Kiểm thử

```sh
./mvnw test
ORDER_TEST_DATABASE_URL=postgres://user:password@localhost:5432/test_db ./mvnw verify
```

Test PostgreSQL tạo schema riêng cho từng test và xóa đúng schema đó khi xong.
Chưa đặt biến DB thì các test PostgreSQL được bỏ qua. Từ gốc repo có thể chạy:

```sh
npm run test:order
CONTAINER_ENGINE=podman sh scripts/test-order-postgres.sh
npm test
```

`npm test` build và kiểm thử cả hai dịch vụ Java, sau đó chạy tích hợp qua Gateway.
Test tích hợp khởi động hai HTTP server Java Order dùng chung kho bộ nhớ, hai bản sao
Java Payment và các bản sao Inventory/Pricing thật. Test JUnit riêng kiểm tra tranh
chấp và phục hồi dữ liệu Node.js trên PostgreSQL thật.
