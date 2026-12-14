# Tương tác với dịch vụ

## Phân biệt dịch vụ và bản sao

Một khối Order, Inventory, Pricing hoặc Payment trên sơ đồ đại diện cho cả dịch vụ.
Bên trong có thể có nhiều bản sao, mỗi bản sao có `instanceId` riêng. Tồn kho, bảng giá
và dữ liệu nghiệp vụ được chia sẻ giữa các bản sao của cùng dịch vụ; log xử lý và trạng
thái tiến trình phải xác định được từng bản sao.

Gateway và Registry đứng liền nhau trên sơ đồ nhưng là hai tiến trình độc lập. Các lệnh
điều khiển áp dụng riêng cho từng nơi. Client là công cụ gửi request trong giao diện,
không phải dịch vụ đăng ký Registry.

## Chuột trái mở bảng lớn

Nhấn một lần vào khối dịch vụ để mở bảng thông tin dạng hộp thoại lớn trên màn hình.
Phần đầu luôn có tên dịch vụ, trạng thái tóm tắt, bộ chọn “Tất cả bản sao” hoặc một
`instanceId`, và nút đóng.

Đề xuất chia nội dung thành các tab:

| Tab | Nội dung |
|---|---|
| Tổng quan | Vai trò, endpoint, trạng thái hiện tại, số bản sao và thời điểm cập nhật. |
| Bản sao | Danh sách bản sao, tình trạng chạy, health, đăng ký Registry và nút điều khiển. |
| Đăng ký Registry | Các lần đăng ký, đăng ký lại, heartbeat lỗi, hủy đăng ký và hết TTL. |
| Xử lý đơn hàng | Những đơn đã hoặc đang đi qua dịch vụ, bước xử lý, bản sao và thời gian. |
| Nhật ký | Sự kiện xử lý và log kỹ thuật, có bộ lọc thời gian, bản sao, đơn hàng và mức lỗi. |
| Nội dung riêng | Tạo request, tồn kho, bảng giá hoặc giao dịch tùy thành phần. |

Chỉ hiển thị tab phù hợp: Client không có tab bản sao/đăng ký; Gateway và Registry
không có lịch sử tự đăng ký như các dịch vụ nghiệp vụ. Bảng Registry có lịch sử đăng ký
của các dịch vụ khác.

`Esc` hoặc nút đóng sẽ đóng bảng và trả tiêu điểm về khối vừa chọn. Nếu đang mở menu
hoặc một hộp thoại con, `Esc` đóng lớp đó trước. Các vùng dài cuộn bên trong bảng;
người dùng vẫn nhìn thấy tên dịch vụ và nút đóng.

Đóng bảng không hủy request hay lệnh điều khiển đã gửi. Khi mở lại, bảng lấy trạng thái
mới nhất. Nếu còn biểu mẫu chưa gửi, giữ bản nháp trong phiên làm việc.

## Thông tin từng bản sao

Mỗi dòng bản sao hiển thị riêng các nhóm thông tin sau, kèm thời điểm quan sát:

| Nhóm | Ví dụ |
|---|---|
| Tiến trình | Đang khởi động, đang chạy, đang dừng, đã dừng, đã bị kill, chưa xác định. |
| Health | Bình thường, kiểm tra thất bại, chưa kiểm tra hoặc mất kết nối quan sát. |
| Registry | Đã đăng ký, đang thử đăng ký, đăng ký lỗi, không có trong danh bạ, chưa xác định. |
| Hoạt động | Đang xử lý bao nhiêu request, thao tác gần nhất, thời gian xử lý. |

Bản sao đang chạy và health tốt vẫn có thể đăng ký thất bại. Khi đó cần thể hiện rõ
“Đang chạy · Chưa được Registry ghi nhận”, kèm lỗi và lần thử gần nhất. Bản sao chưa
có trong danh bạ sẽ không được Gateway khám phá như một đích mới.

Registry không truy cập được thì trạng thái đăng ký là “Chưa xác định”, không tự đổi
thành “Chưa đăng ký”. Gateway có thể còn dùng danh sách đã lưu đệm; trạng thái Registry
và khả năng định tuyến cần được quan sát riêng.

## Chuột phải mở menu nhỏ

Nhấn chuột phải vào khối mở menu tại vị trí con trỏ, tự dịch vào trong màn hình nếu
gần mép. Việc mở menu chưa thực hiện lệnh. Nhấn ra ngoài hoặc `Esc` để đóng menu.
Menu chuột phải mặc định của trình duyệt vẫn hoạt động ngoài các khối dịch vụ.

Đề xuất các mục:

| Lệnh | Phạm vi và điều kiện |
|---|---|
| Xem chi tiết | Mở bảng lớn. |
| Bật bản sao | Chọn bản sao đã dừng để khởi động lại. |
| Tắt bản sao | Chọn bản sao đang chạy để dừng theo quy trình thông thường. |
| Kill bản sao | Chọn bản sao đang chạy để dừng cưỡng bức; hiện rõ đích trước khi thực hiện. |
| Mở thêm bản sao | Thêm một bản sao của Order, Inventory, Pricing hoặc Payment. |
| Mở nhật ký | Mở bảng lớn tại tab Nhật ký. |

Khi có nhiều bản sao, Tắt/Kill mở danh sách chọn bản sao; không mặc định tác động tất
cả. Cùng một lệnh ở menu và bảng lớn phải có cùng điều kiện, phạm vi và kết quả.
Lệnh chưa dùng được hiển thị lý do. Có thể mở menu bằng bàn phím với `Shift+F10`.

Client có menu riêng: Tạo request, Xem kết quả gần nhất, Mở lịch sử request. Gateway và
Registry chỉ có điều khiển tiến trình hiện tại; chưa đề xuất nhân bản hai thành phần này
vì cấu hình triển khai đang dùng một bản cho mỗi thành phần.

## Ý nghĩa các lệnh điều khiển

- **Bật** khởi động lại bản sao đã dừng. **Mở thêm bản sao** tạo bản sao mới với danh
  tính riêng; không xóa hay tạo lại dữ liệu nghiệp vụ dùng chung.
- **Tắt** gửi tín hiệu dừng thông thường để ứng dụng có cơ hội đóng tài nguyên và hủy
  đăng ký. Không cam kết mọi request đang chạy sẽ hoàn tất trước khi tiến trình dừng.
- **Kill** dừng cưỡng bức, có thể không hủy đăng ký. Registry chỉ loại bản sao khi TTL
  hết hoặc có thao tác quản lý; Gateway có thể phát hiện lỗi và chuyển sang bản sao khác.

Lệnh đi qua các trạng thái “Đã gửi → Đang thực hiện → Thành công/Thất bại”. Hết thời
gian chờ phản hồi được ghi “Chưa xác định”, sau đó kiểm tra lại trạng thái thực tế.
Nút không gửi thêm lệnh trùng trong khi cùng thao tác đang diễn ra trên cùng bản sao.

Sau khi thêm bản sao, bảng lần lượt hiển thị việc khởi động, kiểm tra health, đăng ký
Registry và quan sát khả năng định tuyến. Không báo sẵn sàng chỉ vì đã tạo container.
Kill một bản sao không đồng nghĩa mọi đơn nó từng nhận đều thất bại; các đơn chưa rõ
kết quả vẫn cần Order đối soát.

## Phần cần bổ sung

Backend hiện chưa có API điều khiển container dành cho giao diện. Cần bộ điều khiển
cục bộ quản lý đúng các dịch vụ của dự án, ánh xạ container với `instanceId`, trả tiến
độ lệnh và quan sát trạng thái sau thao tác. Các kiểm tra health của từng bản sao cũng
cần được thực hiện từ bên trong mạng dịch vụ vì cổng backend không mở ra máy chủ.
Xem đề xuất chi tiết tại [Bộ điều khiển cục bộ](BoDieuKhienCucBo.md).

Lịch sử đăng ký và xử lý đầy đủ cần được thu thập thêm như mô tả trong
[Thông báo và theo dõi](ThongBaoVaTheoDoi.md). Xóa bản ghi Registry không phải cách
tắt bản sao: tiến trình còn sống có thể tự đăng ký lại khi heartbeat nhận `404`.
