# Thông báo xử lý và theo dõi đơn hàng

## Hai phạm vi quan sát

Khung bên cạnh mỗi dịch vụ trên sơ đồ hiển thị hoạt động của dịch vụ đó trên nhiều
đơn hàng. Mở bảng lớn để lọc, xem lịch sử và đọc chi tiết. Màn hình theo dõi đơn hàng
riêng chỉ tập trung một `orderId`, ghép quá trình qua Gateway, Order và các dịch vụ
nghiệp vụ. Chọn đơn không tự lọc toàn bộ thông báo của màn hình tổng quan.

## Nội dung mỗi bước xử lý

Mỗi lần xử lý phải phân biệt ba giai đoạn: **Đã nhận → Đang xử lý → Đã có kết quả**.
Thông tin đầu vào và đầu ra có thể mở rộng trong cùng một nhóm, để khung thông báo
không bị lặp quá nhiều. Lịch sử sự kiện gốc được giữ lại.

| Thông tin | Nội dung |
|---|---|
| Nhận diện | Đơn hàng nếu có, thao tác, dịch vụ, `instanceId`, mã request và lần thử. |
| Đầu vào | Thời điểm nhận, dữ liệu nghiệp vụ liên quan và trạng thái đơn đã biết tại thời điểm đó. |
| Đang xử lý | Thao tác hiện tại, thời điểm bắt đầu, thời gian đã chạy và việc chờ/thử lại nếu có. |
| Đầu ra | HTTP status nếu là lời gọi HTTP, kết quả nghiệp vụ, mã tài nguyên, lỗi, thời điểm kết thúc và thời lượng. |
| Gửi lại | Khóa chống lặp hoặc định danh rút gọn; đánh dấu trả lại kết quả cũ nếu backend xác nhận. |

Không phải request nào cũng có `orderId`, ví dụ sửa bảng giá hoặc request tạo đơn
chưa được cấp mã. Khi đó nhóm theo mã request/thao tác và liên kết với đơn sau nếu có.
Không hiển thị token thanh toán, thông tin xác thực hoặc toàn bộ payload nhạy cảm
trong log và dữ liệu lịch sử.

Trạng thái đơn chính thức do Order cung cấp. Inventory thông báo `reservation=ACTIVE`
không tự chứng minh Order đã lưu `state=RESERVED`. Nếu dịch vụ chưa biết trạng thái
Order tại lúc nhận request, ghi “Chưa có thông tin”; không suy đoán từ bước đang chạy.
Khi xem lại sự kiện cũ, giữ trạng thái đã biết tại thời điểm phát sinh, không thay bằng
trạng thái hiện tại của đơn.

## Màu sắc và nhãn

Giai đoạn xử lý và kết quả nghiệp vụ là hai thông tin riêng. Luôn có chữ/biểu tượng
kèm màu để phân biệt cả khi không nhìn rõ màu.

| Hiển thị | Ý nghĩa |
|---|---|
| Trung tính · Đã nhận | Request đã đến nơi ghi nhận sự kiện. |
| Xanh dương · Đang xử lý | Thao tác đang chạy. |
| Xanh lá · Thành công | Thao tác có kết quả thành công đã xác nhận. |
| Vàng · Đang chờ hoặc Chưa rõ kết quả | Chờ phản hồi, đối soát hoặc mất phản hồi. |
| Đỏ · Bị từ chối hoặc Lỗi | Có kết quả từ chối/lỗi đã xác nhận cho thao tác tương ứng. |

Một lần gọi HTTP lỗi không tự chuyển đơn sang `FAILED`. Một dịch vụ có request bị
từ chối cũng không tự chuyển trạng thái tiến trình thành “Đã dừng”. Màu trạng thái
dịch vụ, giai đoạn request và trạng thái đơn cần có nhãn riêng.

## Ví dụ thông báo Inventory

```text
10:15:23.105 · ĐÃ NHẬN · Đơn #123 · Giữ hàng · Lần thử 1
Bản sao: inventory-service-2 · Request: req-a
Trạng thái Order đã biết: PRICED, từ sự kiện Order lúc 10:15:23.090
Đầu vào: P1 × 2 · TTL 30 giây

10:15:23.110 · ĐANG XỬ LÝ · Kiểm tra và giữ 2 sản phẩm P1

10:15:23.128 · THÀNH CÔNG · HTTP 201 · Thời lượng 23 ms
Đầu ra: res_abc · ACTIVE · Hết hạn lúc 10:15:53.128

10:15:23.134 · ORDER XÁC NHẬN · PRICED → RESERVED
```

Dòng cuối là sự kiện của Order, có thể liên kết khi xem chi tiết; không được giả làm
kết quả do Inventory tự cập nhật. Giá trị trong ví dụ chỉ minh họa định dạng, không
khẳng định backend đã phát đủ các sự kiện này.

## Lịch sử đăng ký Registry

Mỗi sự kiện có thời điểm, dịch vụ, bản sao, endpoint Registry, loại thao tác, kết quả
và HTTP status hoặc lỗi kết nối nếu có. Cần giữ các lần thất bại trước khi đăng ký
thành công, kể cả khi Registry không nhận được request đó.

Heartbeat thành công có thể gộp để giảm nhiễu, nhưng phải xem được heartbeat gần nhất.
Heartbeat lỗi, đăng ký lại và hết TTL cần hiện riêng. Tách “bản sao báo đăng ký thành
công” với “Registry hiện còn bản ghi” để đọc đúng lịch sử và trạng thái hiện tại.

## Màn hình theo dõi một đơn

Chọn hoặc nhập `orderId` để xem giỏ hàng, giá đã chốt, trạng thái chính thức, reservation,
payment và dòng thời gian các bước. Mỗi bước mở được đầu vào, đầu ra, bản sao tham
gia, thời gian, lỗi và các lần thử lại. Có liên kết quay về bảng thông tin dịch vụ.

Ghép sự kiện theo đơn, thao tác và từng lần thực hiện; không ghi đè lần thất bại bằng
lần thử lại thành công. Phân biệt lần Gateway đổi bản sao với lần Order chạy lại một
bước. Sự kiện đến muộn vẫn được chèn vào lịch sử; timestamp giữa các tiến trình chỉ
hỗ trợ đọc, quan hệ gọi và lịch sử Order mới xác định trình tự nghiệp vụ.

## Nguồn dữ liệu và phần cần bổ sung

API hiện có cung cấp trạng thái đơn, reservation, payment, sổ cái, danh bạ Registry
và thông tin định tuyến ở một số phản hồi. Chưa có luồng sự kiện thống nhất ghi đủ
nhận/xử lý/kết quả, lịch sử đăng ký lỗi và mọi bản sao tham gia từng bước.

Cần bổ sung thu thập sự kiện có cấu trúc từ các dịch vụ, lưu lịch sử và API truy vấn/
cập nhật cho giao diện. Mỗi sự kiện cần mã riêng để chống hiển thị trùng, thời điểm
phát sinh và thu nhận, nguồn dịch vụ/bản sao, mã liên kết request và thao tác; các
trường trạng thái Order phải ghi rõ nguồn và thời điểm biết trạng thái đó.

Thời gian lưu dùng UTC; giao diện hiển thị giờ địa phương kèm ngày và độ chính xác
mili giây khi xem chi tiết. Thời lượng xử lý do nơi thực hiện đo; dữ liệu chưa có
thì hiển thị chưa có, không dựng thêm các bước trung gian từ việc lấy trạng thái định kỳ.

Khi mất kết nối quan sát, giữ dữ liệu gần nhất cùng thời điểm cập nhật và báo mất
kết nối. Khi kết nối lại, lấy bù sự kiện trong phạm vi còn lưu; nếu có khoảng trống
thì hiển thị rõ. Bản sao đã bị kill vẫn xuất hiện trong lịch sử với danh tính cũ.
Danh sách dài cần bộ lọc và phân trang; phạm vi thời gian đang hiển thị phải rõ ràng.
