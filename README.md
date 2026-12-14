# Nền tảng đơn hàng và tồn kho SOA

Backend gồm sáu dịch vụ, giao tiếp REST/JSON qua API Gateway. Registry giúp các dịch
vụ tự đăng ký và khám phá các bản sao; Order điều phối lấy giá, giữ hàng, thanh toán,
xác nhận hàng và hoàn tiền khi cần.

## Chạy toàn hệ thống

Cần Docker và Docker Compose. Chạy từ thư mục gốc:

```sh
docker compose up --build -d
curl http://localhost:4000/services
curl http://localhost:8080/gateway/routes
docker compose logs --tail=40 order-service payment-service
docker compose down
```

Khi hệ thống đang chạy, mở [Demo Console](http://127.0.0.1:4100) để tạo đơn, gửi lại
cùng khóa và kiểm tra sổ cái. Xem [hướng dẫn thử các tình huống lỗi](services/demo-console/README.md).

Gateway ở cổng **8080**, Registry ở **4000**. Inventory, Pricing, Order và Payment
mỗi dịch vụ có hai bản sao; cổng backend chỉ dùng trong mạng Compose.

Inventory/Pricing lưu JSON trên volume `shared-data`, đồng bộ bằng FileStore.
Order/Payment lưu trong PostgreSQL trên volume `postgres-data`. `docker compose down`
giữ lại các volume. FileStore hiện phù hợp với các bản sao trên cùng một máy chạy Compose.

## Cấu trúc

| Thư mục | Vai trò |
|---|---|
| `services/registry`, `services/gateway` | Danh bạ, heartbeat, định tuyến, round-robin và retry |
| `services/demo-console` | Giao diện cục bộ để quan sát dịch vụ, tạo và theo dõi đơn hàng |
| `services/inventory`, `services/pricing` | Tồn kho, giữ hàng có TTL, giá sản phẩm; Node.js |
| `services/order` | Order Java 21: API, điều phối, đối soát, PostgreSQL và Maven Wrapper riêng |
| `services/payment` | Payment Java 21: mã nguồn, test, `pom.xml`, `mvnw`, `mvnw.cmd` và `.mvn/` |
| `packages/registry-client` | Client đăng ký dịch vụ cho Node.js |
| `packages/file-store` | Kho JSON có khóa liên tiến trình và ghi nguyên tử |
| `packages/service-kit` | Tiện ích HTTP/JSON dùng chung cho Node.js |
| `tests` | Test Node.js và tích hợp các service thật qua Gateway |
| `services/order/src/test`, `services/payment/src/test` | JUnit cho nghiệp vụ, HTTP, kho dữ liệu, Registry và tương thích dữ liệu cũ |
| `scripts` | Demo và công cụ khởi động/kiểm thử |
| `docs` | Hợp đồng API, hướng dẫn từng mô-đun và tài liệu môn học |

Mã Payment chia thành `api` (HTTP), `application` (các thao tác nghiệp vụ), `domain`
(dữ liệu và interface) và `infrastructure` (PostgreSQL, bộ mô phỏng, Registry, JSON).
`PaymentApplication` khởi tạo và nối các thành phần. Xem [hướng dẫn đọc code Payment](docs/Nguoi3-Order-Payment.md#đọc-code-payment).

Order cũng chia theo `api`, `application`, `domain`, `infrastructure`. `OrderApplication` nối
các thành phần; điều phối, đối soát và gia hạn lease là ba phần riêng. Xem
[cấu trúc và hướng dẫn đọc code Order](docs/Nguoi3-Order-Payment.md#đọc-code-order).

## Kiểm thử và demo

Chạy test trên máy cần Node.js 18+, npm và JDK 21+. Maven Wrapper nằm trong
`services/payment` và `services/order`; mỗi dịch vụ là dự án Maven độc lập.
Các lệnh npm dưới đây chạy từ thư mục gốc; `npm test` build và chạy JUnit cả hai dịch vụ trước khi test tích hợp.

```sh
npm test                         # Build và test Java, rồi test Node.js/tích hợp
npm run test:payment             # Chỉ JUnit Payment
npm run test:order               # Chỉ JUnit Order
npm run demo:registry            # Thêm bản sao và kiểm tra round-robin
npm run demo:inventory           # Tranh mua sản phẩm cuối cùng, hết TTL
npm run demo:order               # Đặt hàng, mất phản hồi, chống thanh toán lặp
```

Các script demo cần `curl`, `jq` và Docker Compose. Script Order bật `ENABLE_FAULTS=1`
để mô phỏng mất phản hồi; cấu hình chạy mặc định tắt giả lập lỗi này. Demo có ghi dữ
liệu đơn hàng và tồn kho. `SKIP_UP=1` dùng lại hệ thống đã chạy; demo Order cần các bản
sao Payment được khởi động với `ENABLE_FAULTS=1`.

Test PostgreSQL được bật khi có DB kiểm thử riêng:

```sh
PAYMENT_TEST_DATABASE_URL=postgres://user:password@localhost:5432/test_db npm run test:payment
ORDER_TEST_DATABASE_URL=postgres://user:password@localhost:5432/test_db npm run test:order
# Hoặc tạo PostgreSQL tạm cho JUnit rồi tự dọn container:
CONTAINER_ENGINE=podman sh scripts/test-payment-postgres.sh
CONTAINER_ENGINE=podman sh scripts/test-order-postgres.sh
```

Không đặt biến DB thì các test PostgreSQL được bỏ qua. Các kho bộ nhớ vẫn được dùng
cho kiểm thử và chạy phát triển một tiến trình; cấu hình Compose luôn dùng kho chia sẻ.

## Tài liệu

- [Hợp đồng API](docs/HopDongAPI.md)
- [Registry và Gateway](docs/Nguoi1-Registry-Gateway.md)
- [Inventory và Pricing](docs/Nguoi2-Inventory-Pricing.md)
- [Order và Payment](docs/Nguoi3-Order-Payment.md)
- [Đề tài](docs/chu%20de/DeTai.md), [sơ đồ hệ thống](docs/chu%20de/SoDoHeThong.md)
