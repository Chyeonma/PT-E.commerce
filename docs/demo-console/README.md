# Đặc tả chức năng giao diện demo

Trạng thái: bản nháp để thảo luận. Nhánh phát triển: `feature/demo-console`.

Giao diện phục vụ demo hệ thống đặt hàng trên máy tính: quan sát các dịch vụ,
gửi request, theo dõi đơn hàng và điều khiển từng bản sao. Các chức năng dưới đây
là mục tiêu thiết kế; [trang HTML hiện tại](../../services/demo-console/index.html)
vẫn sử dụng dữ liệu minh họa.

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

“API đã có” nghĩa là backend có endpoint tương ứng; giao diện chưa tích hợp endpoint đó.
“Cần bổ sung” nghĩa là phải thêm khả năng ở backend hoặc phần thu thập dữ liệu trước khi
giao diện có thể cung cấp chức năng đầy đủ.

API nghiệp vụ đi qua Gateway. Việc bật, tắt, kill và thêm bản sao cần một bộ điều khiển
cục bộ riêng, vẫn hoạt động khi Gateway bị tắt. Việc đăng ký và heartbeat tiếp tục đi
trực tiếp đến Registry theo kiến trúc hiện có.

Tham khảo backend: [Hợp đồng API](../HopDongAPI.md),
[Inventory và Pricing](../Nguoi2-Inventory-Pricing.md),
[Order và Payment](../Nguoi3-Order-Payment.md).
