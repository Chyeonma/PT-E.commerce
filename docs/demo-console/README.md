# Đặc tả chức năng giao diện demo

Trạng thái: bản nháp để thảo luận. Nhánh phát triển: `feature/demo-console`.

[Demo Console](../../services/demo-console/README.md) đã kết nối với Gateway và Registry.
Trang tổng quan hiển thị các bản sao đăng ký, tuyến, giá và tồn kho. Client tạo đơn,
gửi lại cùng khóa và xem lịch sử xử lý, các lần gửi và sổ cái của đơn đã chọn.
Console nhận sự kiện trực tiếp qua SSE, có nút **Cập nhật** và tự đọc lại dữ liệu
khi kết nối lại. Từ **Sự kiện dịch vụ**, bấm mã đơn để mở trang theo dõi.
Trang theo dõi ghép các lượt gọi qua Gateway với sự kiện của từng đơn. Bảng dịch vụ
lọc theo bản sao, mã đơn, mã yêu cầu và các lần lỗi hoặc thử lại. Console giữ tạm
500 sự kiện gần nhất, bao gồm các thay đổi đăng ký Registry đã nhận được.
Mục **Kịch bản demo** hướng dẫn năm tình huống từ đặt hàng bình thường đến mất
phản hồi tại Client hoặc Payment. Phần giải thích từng bước lấy dữ liệu của đơn
vừa chạy, các lượt gọi Gateway và sổ cái Payment.
Điều khiển tiến trình, chỉnh sửa dữ liệu và lưu nhật ký lâu dài vẫn là đề xuất.

## Các tài liệu

| Tài liệu | Nội dung |
|---|---|
| [Tương tác với dịch vụ](TuongTacDichVu.md) | Nhấn chuột trái, menu chuột phải, bảng thông tin và điều khiển bản sao. |
| [Nội dung từng thành phần](NoiDungDichVu.md) | Client, Order, Inventory, Pricing, Payment, Gateway và Registry; API hiện có và phần cần bổ sung. |
| [Thông báo và theo dõi](ThongBaoVaTheoDoi.md) | Thông tin mỗi bước xử lý, trạng thái trực quan và màn hình theo dõi một đơn hàng. |
| [Bộ điều khiển cục bộ](BoDieuKhienCucBo.md) | Kiến trúc, ánh xạ `instanceId`, API `/control/*`, vòng đời lệnh và thu thập log. |

## Yêu cầu đã nêu

- Màn hình tổng quan giữ sơ đồ dịch vụ và khung thông báo riêng bên cạnh mỗi dịch vụ.
- Nhấn chuột trái mở bảng lớn, có thể xem thông tin và thao tác với dịch vụ; `Esc` đóng bảng.
- Nhấn chuột phải mở menu nhỏ với các lệnh thao tác nhanh.
- Bảng lớn có thông tin bản sao, lịch sử đăng ký Registry thành công/thất bại kèm thời điểm,
  request và đơn hàng đã hoặc đang xử lý, cùng các nút điều khiển dịch vụ.
- Client có nơi tạo request và xem kết quả. Inventory có bảng tồn kho và nhập/bớt hàng.
  Pricing có bảng giá và thao tác thay đổi giá.
- Có màn hình riêng để chọn và theo dõi toàn bộ quá trình của một đơn hàng.

## Các đề xuất để thảo luận tiếp

Nội dung Payment, tên các tab, cách chọn bản sao và chi tiết menu trong các tài liệu
liên quan là đề xuất. Phần Payment tập trung vào giao dịch, kết quả thu tiền, sổ cái,
hoàn tiền và các tình huống lỗi mô phỏng.

## Quy ước về hiện trạng

“API đã có” nghĩa là backend có endpoint tương ứng. Xem hướng dẫn Demo Console để biết
chức năng nào đã có trên giao diện.
“Cần bổ sung” nghĩa là phải thêm khả năng ở backend hoặc phần thu thập dữ liệu trước khi
giao diện có thể cung cấp chức năng đầy đủ.

API nghiệp vụ đi qua Gateway. Việc bật, tắt, kill và thêm bản sao cần một bộ điều khiển
cục bộ riêng, vẫn hoạt động khi Gateway bị tắt. Việc đăng ký và heartbeat tiếp tục đi
trực tiếp đến Registry theo kiến trúc hiện có.

Tham khảo backend: [Hợp đồng API](../HopDongAPI.md),
[Inventory và Pricing](../Nguoi2-Inventory-Pricing.md),
[Order và Payment](../Nguoi3-Order-Payment.md).
