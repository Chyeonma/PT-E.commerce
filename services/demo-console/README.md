# SOA Demo

Chạy `docker compose up --build -d` từ thư mục gốc rồi mở [Demo Console](http://127.0.0.1:4100).
Với Podman, dùng `podman compose up --build -d`. Trang phục vụ trên cổng 4100 của máy cục bộ.
Các đơn đặt thành công làm giảm tồn kho trên volume đang dùng. Payment mô phỏng thanh toán.

## Demo có hướng dẫn

Mở [Kịch bản demo](http://127.0.0.1:4100/#demo). Mỗi kịch bản có một câu hỏi, đơn mẫu lấy từ giá và tồn kho hiện tại, cùng các điểm cần kiểm tra. Chọn **Xem trước đơn mẫu**, xem lại giỏ và bấm **Gửi đơn qua Gateway**. Chọn từng bước trong phần giải thích để xem dữ liệu của đơn vừa tạo.

| Kịch bản | Cách kiểm chứng |
|---|---|
| Đặt hàng bình thường | So sánh giá dự kiến với giá chốt. Xem bước giữ hàng và bước xác nhận bán. |
| Không đủ hàng | Đặt vượt số lượng khả dụng một món. Tìm bước Order dừng và kiểm tra số lần thu tiền. |
| Thẻ bị từ chối | Tìm phản hồi 402, kiểm tra sự kiện nhả hàng và sổ cái. |
| Client mất phản hồi | Sau lỗi 502 mô phỏng, bấm **Gửi lại cùng khóa**. So sánh số lượt gửi đơn với số lần thu tiền. |
| Payment mất phản hồi | Bật mô phỏng lỗi ở Payment theo hướng dẫn bên dưới. So sánh các lượt gọi Payment, bản sao trả kết quả cũ và dòng thu tiền. |

Thẻ hợp lệ chỉ mô phỏng việc chấp nhận thẻ nếu đơn tới bước thanh toán. Payment không kiểm tra số dư tài khoản. Giao diện đối chiếu trạng thái Order, các lượt gọi ghi nhận được và sổ cái. Nếu thiếu dữ liệu, bấm **Cập nhật** để đọc lại trạng thái hiện tại.

Trong cùng tab, **Xem lần chạy gần nhất** mở lại kết quả của kịch bản đã chọn. Để trình bày ở tab khác, mở `http://127.0.0.1:4100/?order=<mã đơn>` trên máy đang chạy Console. Liên kết này chỉ tra cứu đơn. Số lần bấm gửi và tồn kho trước khi đặt chỉ có ở tab tạo đơn.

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
- Console giữ 500 sự kiện gần nhất của toàn hệ thống trong bộ nhớ. Khi tải lại trang hoặc kết nối lại, trình duyệt nhận lịch sử này và đọc lại trạng thái hiện tại. Khung **Sự kiện dịch vụ** hiển thị 100 sự kiện mới nhất. Khởi động lại Console sẽ xóa lịch sử tạm. Đơn đã lưu vẫn tra cứu được bằng mã.
- Trạng thái kết nối chỉ phản ánh luồng SSE. Số bản sao và heartbeat lấy từ lần đọc Registry gần nhất. Bấm **Cập nhật** để kiểm tra nếu nghi ngờ một dịch vụ bị ngắt đột ngột.

## Theo dõi một lần thử lại

1. Bật mô phỏng lỗi Payment như bước 5, tạo đơn với **Mất phản hồi từ Payment**. Mở **Hành trình qua các dịch vụ**, chọn **Lỗi và thử lại**. Nếu Gateway chuyển sang bản sao khác, hai dòng Payment có cùng mã yêu cầu và số lần chuyển khác nhau. Kiểm tra số lần thu tiền ở đầu trang và đối chiếu với sổ cái.
2. Bung một dòng để xem bản sao, mã yêu cầu, kết quả hoặc lỗi. Bấm **Xem Payment** để đến đúng bản sao. Chọn **Tất cả bản sao** để so sánh các lần thử của đơn này. Từ sơ đồ, nhấn vào một dịch vụ rồi chọn **Hoạt động** để tìm theo mã đơn hoặc mã yêu cầu. Tab **Đăng ký** hiển thị các lần Registry ghi nhận đăng ký, hủy và hết hạn.
3. Chuyển sang **Lượt gọi qua Gateway** để xem thời điểm bắt đầu và thời lượng đến khi nhận header phản hồi hoặc lỗi mạng. Mỗi lần Order gọi lại tạo một yêu cầu mới. Các lượt chuyển của cùng một yêu cầu được ghép theo mã do Gateway cấp và số lần chuyển.

Sự kiện nghiệp vụ hiển thị thời điểm Console nhận được và có thể đến trễ. Trạng thái chính thức nằm ở **Lịch sử đơn hàng** của Order. Khi không có sự kiện tương ứng, Console không suy đoán bản sao hoặc thời lượng từ trạng thái đơn.

## Phát triển giao diện

Nếu backend đã chạy và cổng 4100 đang trống, dùng `npm run start:console` với Node.js 18 trở lên. Có thể chọn cổng khác bằng `PORT=4101 npm run start:console`. Mặc định `GATEWAY_URL=http://127.0.0.1:8080`, `REGISTRY_URL=http://127.0.0.1:4000`.

- `server.js` phục vụ trang và chuyển tiếp các API cho phép. Danh bạ đọc trực tiếp từ Registry. Các lệnh nghiệp vụ đi qua Gateway.
- `events.js` nhận thông báo qua `POST /internal/events` và chuyển các trường được phép tới các tab đang mở. Compose cấu hình `DEMO_EVENTS_URL=http://demo-console:4100/internal/events` cho sáu dịch vụ. Nếu chạy riêng, đặt biến này trên từng dịch vụ gửi sự kiện, trỏ tới địa chỉ Console mà dịch vụ truy cập được. Khi thiếu biến này, dịch vụ vẫn hoạt động và có thể dùng nút cập nhật để đọc dữ liệu.
- `app.js` quản lý kết nối và sơ đồ. Các dịch vụ gửi thông báo bất đồng bộ, có giới hạn chờ và có thể bỏ qua sự kiện nếu Console bị quá tải. Endpoint thu sự kiện chỉ dùng trong môi trường demo cục bộ tin cậy.
- `trace.js` ghép các lượt chuyển, lọc hoạt động và hiển thị hành trình. Order gửi `X-Order-Id` khi gọi qua Gateway và trả mã này trong header phản hồi tạo đơn. Gateway chỉ dùng mã này cho việc quan sát.
- `orders.js` quản lý giỏ hàng, khóa, lịch sử và đối soát đơn đang chọn. Các lần gửi ở đây là thao tác từ Console. Lịch sử trạng thái đến từ Order và số lần thu/hoàn lấy từ sổ cái Payment.
- `ui.js` chứa các hàm HTTP, định dạng và hiển thị dùng chung.

Các đề xuất về log chi tiết và điều khiển container nằm trong [đặc tả demo](../../docs/demo-console/README.md).
