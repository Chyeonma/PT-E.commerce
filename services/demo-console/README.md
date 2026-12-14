# SOA Demo

Chạy `docker compose up --build -d` từ thư mục gốc rồi mở [Demo Console](http://127.0.0.1:4100).
Với Podman, dùng `podman compose up --build -d`. Trang phục vụ trên cổng 4100 của máy cục bộ.
Các đơn đặt thành công làm giảm tồn kho trên volume đang dùng. Payment mô phỏng thanh toán.

## Thử trong trình duyệt

1. Tại **Tổng quan**, chọn Gateway để xem các tuyến hoặc Registry để xem bản sao, heartbeat và TTL. Nhấn vào từng dịch vụ để xem chi tiết. Dùng Esc để đóng.
2. Chọn **Tạo đơn hàng**, chọn P1, số lượng 2 và **Mất phản hồi tạo đơn tại Client**. Sau khi Order trả kết quả thành công, Console bỏ kết quả và trả lỗi 502 mô phỏng cho lần gửi đầu.
3. Khi thấy **Chưa rõ kết quả**, bấm **Gửi lại cùng khóa**. Kiểm tra dòng “Trả đơn cũ”, số lần thu tiền và tồn kho. Mỗi lần gửi lại dùng đúng khách hàng, giỏ hàng, tình huống thanh toán và khóa ban đầu. **Tạo đơn hàng** tạo khóa khác cho lần mua mới.
4. Thử **Thẻ bị từ chối** hoặc đặt số lượng vượt tồn khả dụng. Xem trạng thái đơn và sổ cái kể cả khi HTTP trả 201.
5. Muốn thử lỗi ở Payment, khởi động hệ thống với `ENABLE_FAULTS=1 docker compose up -d --build` rồi chọn **Mất phản hồi từ Payment**. Gateway hoặc Order có thể tự thử lại trước khi trình duyệt nhận kết quả.

**Theo dõi đơn** lưu danh sách trong phiên tab bằng `sessionStorage`. Tải lại trang vẫn gửi lại được nếu trình duyệt cho phép lưu phiên. Khi tra cứu mã đơn từ phiên khác, Console chỉ có dữ liệu đọc được từ backend. Tồn trước và sau là số liệu quan sát toàn kho, có thể chịu ảnh hưởng của các đơn khác. Dấu “—” nghĩa là chưa có số liệu.

## Xem sự kiện trực tiếp

Mở hai tab, bung **Sự kiện dịch vụ** ở tab thứ nhất rồi tạo đơn ở tab thứ hai. Bấm mã đơn trong một sự kiện để tra cứu lịch sử và sổ cái. Tab quan sát không có khóa gửi lại của tab tạo đơn.

- Khi hiện **Trực tiếp**, trình duyệt đang nhận sự kiện qua SSE tại `GET /api/events`. Console tải dữ liệu khi kết nối, khi kết nối lại và khi bấm **Cập nhật**. Trong lúc chờ, trình duyệt không gọi API theo chu kỳ.
- Khi nhận sự kiện, Console chỉ đọc lại dữ liệu liên quan như tồn kho, giá hoặc đơn đang chọn. Gateway dùng vòng round-robin riêng cho các lượt đọc có `X-Console-Read: 1` và không phát sự kiện định tuyến cho chúng.
- Mỗi tab hiển thị tối đa 100 sự kiện kể từ khi mở trang. Thời gian là lúc Console nhận sự kiện. Khi mất kết nối, sự kiện có thể bị bỏ lỡ. Kết nối lại sẽ đọc trạng thái hiện tại, không phát lại nhật ký. Có thể bấm **Cập nhật** bất cứ lúc nào để kiểm tra lại.
- Trạng thái kết nối chỉ phản ánh luồng SSE. Số bản sao và heartbeat lấy từ lần đọc Registry gần nhất. Bấm **Cập nhật** để kiểm tra nếu nghi ngờ một dịch vụ bị ngắt đột ngột.

## Phát triển giao diện

Nếu backend đã chạy và cổng 4100 đang trống, dùng `npm run start:console` với Node.js 18 trở lên. Có thể chọn cổng khác bằng `PORT=4101 npm run start:console`. Mặc định `GATEWAY_URL=http://127.0.0.1:8080`, `REGISTRY_URL=http://127.0.0.1:4000`.

- `server.js` phục vụ trang và chuyển tiếp các API cho phép. Danh bạ đọc trực tiếp từ Registry. Các lệnh nghiệp vụ đi qua Gateway.
- `events.js` nhận thông báo qua `POST /internal/events` và chuyển các trường được phép tới các tab đang mở. Compose cấu hình `DEMO_EVENTS_URL=http://demo-console:4100/internal/events` cho sáu dịch vụ. Nếu chạy riêng, đặt biến này trên từng dịch vụ gửi sự kiện, trỏ tới địa chỉ Console mà dịch vụ truy cập được. Khi thiếu biến này, dịch vụ vẫn hoạt động và có thể dùng nút cập nhật để đọc dữ liệu.
- `app.js` quản lý kết nối và sơ đồ. Các dịch vụ gửi thông báo bất đồng bộ, có giới hạn chờ và có thể bỏ qua sự kiện nếu Console bị quá tải. Endpoint thu sự kiện chỉ dùng trong môi trường demo cục bộ tin cậy.
- `orders.js` quản lý giỏ hàng, khóa, lịch sử và đối soát đơn đang chọn. Các lần gửi ở đây là thao tác từ Console. Lịch sử trạng thái đến từ Order và số lần thu/hoàn lấy từ sổ cái Payment.
- `ui.js` chứa các hàm HTTP, định dạng và hiển thị dùng chung.

Các đề xuất về log chi tiết và điều khiển container nằm trong [đặc tả demo](../../docs/demo-console/README.md).
