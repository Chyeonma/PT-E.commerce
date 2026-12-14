# Order Service — Java 21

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

## Đọc code

Các lớp nằm trong `src/main/java/vn/ptecommerce/order/`. Đọc theo thứ tự:

1. `domain/OrderState.java`: các trạng thái và chuyển tiếp hợp lệ.
2. `application/OrderWorkflow.java`: từng bước lấy giá, giữ hàng, thanh toán, xác nhận và hoàn tiền.
3. `application/OrderOrchestrator.java`: tạo đơn và lưu kết quả sau mỗi bước.
4. `application/OrderLease.java`, `OrderReconciler.java`: gia hạn quyền xử lý và tiếp tục đơn còn dở.
5. `api/OrderHttpServer.java`: route HTTP, mã lỗi; `OrderResponse` chỉ chứa dữ liệu công khai.
6. `infrastructure/http/GatewayOrderClients.java`: gọi dịch vụ và đọc phản hồi chính xác.
7. `infrastructure/persistence/OrderQueries.java`, `PostgresOrderStore.java`: câu SQL và thao tác JDBC.
8. `OrderApplication.java`: đọc cấu hình, nối các thành phần, đăng ký Registry và đóng tài nguyên.

Đơn được lưu sau mỗi bước. Mỗi lượt xử lý có token lease riêng; heartbeat chạy trong
lúc chờ dịch vụ khác. Snapshot đọc từ Store là bản sao, giúp tác vụ cũ không tự sửa
dữ liệu đã lưu. Các lời gọi nghiệp vụ chạy tuần tự; HTTP và SQL nằm ngoài workflow.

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
