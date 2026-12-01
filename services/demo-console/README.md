# Giao diện demo SOA

Trang HTML cục bộ dựa trên hình phác thảo `untitled.png` ở gốc dự án.
Phần giao diện được phát triển trên nhánh `feature/demo-console`; các chức năng
điều khiển dịch vụ và theo dõi request sẽ được bổ sung dần trên nhánh này.

Đặc tả chức năng đang thảo luận nằm trong
[tài liệu giao diện demo](../../docs/demo-console/README.md), gồm tương tác với dịch vụ,
nội dung từng thành phần và quy tắc thông báo/theo dõi đơn hàng.

Mở `index.html` trực tiếp bằng trình duyệt. Không cần cài thư viện hoặc build.
Cũng có thể chạy từ gốc repo:

```sh
python3 -m http.server 8090 --bind 127.0.0.1 --directory services/demo-console
```

Sau đó mở `http://localhost:8090`.

- Gateway và Registry đặt liền nhau trong một cụm khi cả hai có trạng thái chạy.
  Mỗi dịch vụ vẫn có trạng thái riêng, tương ứng hai tiến trình trong Compose.
- Đường liền thể hiện quan hệ điều phối; các lời gọi HTTP nghiệp vụ vẫn qua Gateway.
- Đường mảnh, nét đứt, độ mờ thấp thể hiện đăng ký/heartbeat tới Registry,
  bao gồm cả kết nối từ Order.
- Mỗi dịch vụ có khung thông báo riêng với dữ liệu mẫu tĩnh.
- Các đường điều phối từ Order đến Pricing, Inventory và Payment là đường thẳng.

Đây là bản dựng giao diện với dữ liệu minh họa. Trang chưa đọc trạng thái container,
gửi request đến backend hay thực hiện Start/Stop/Kill dịch vụ.

Các file:

```text
index.html   Bố cục, các khối dịch vụ và biểu tượng SVG
styles.css   Căn chỉnh, màu sắc, trạng thái và bố cục theo kích thước màn hình
app.js       Vẽ đường nối và điền các thông báo mẫu
```
