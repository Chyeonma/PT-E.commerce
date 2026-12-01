# Nội dung bảng thông tin từng thành phần

Các phần dưới bổ sung vào [bảng thông tin chung](TuongTacDichVu.md). Tên tab và các
chức năng đề xuất có thể điều chỉnh trong quá trình thảo luận.

## Client

### Tạo request

Ưu tiên biểu mẫu tạo đơn: mã khách hàng, danh sách SKU và số lượng, tình huống thanh
toán mô phỏng, khóa chống tạo lặp (`Idempotency-Key`) và nút Gửi. Phần JSON tương ứng
có thể mở rộng để xem; thao tác cơ bản không bắt buộc người dùng tự viết JSON.

Có hai thao tác riêng: “Tạo request mới” sinh khóa mới; “Gửi lại request này” giữ nguyên
khóa và nội dung đã gửi. Chỉnh nội dung sau khi gửi phải tạo request mới hoặc hiển thị
rõ đây là phép thử lỗi dùng cùng khóa với dữ liệu khác. Gửi lại sau mất phản hồi không
tự sinh khóa mới.

Đề xuất thêm chế độ thử API: chọn mẫu request, phương thức, đường dẫn, header và body.
Request nghiệp vụ vẫn gửi qua Gateway. Các thao tác điều khiển container nằm ở bảng
dịch vụ, không trộn vào biểu mẫu tạo đơn.

### Kết quả và lịch sử

Mỗi lần gửi lưu thời điểm, thời lượng, HTTP status, nội dung trả về và thông tin định
tuyến nếu có: `X-Request-Id`, `X-Served-By`, `X-Gateway-Attempts`,
`Idempotent-Replayed`. Request lỗi trước khi có phản hồi có thể chưa biết bản sao nhận.

Kết quả tạo đơn có `orderId` thì có nút “Theo dõi đơn này”. HTTP `202` là đã tiếp nhận
nhưng còn xử lý; HTTP `201` vẫn cần đọc `state` vì Order có thể trả đơn kết thúc ở
`FAILED` hoặc `REFUNDED`. HTTP thành công không tự chứng minh đơn mua hàng thành công.

API đã có: `POST /orders`, `GET /orders/:orderId` và các endpoint nghiệp vụ bên dưới.
Lịch sử request trên Client cần được giao diện lưu trong phiên; nếu lưu lịch sử lâu
dài thì không lưu nguyên token thanh toán hoặc header nhạy cảm.

## Order

Hiển thị danh sách đơn đã hoặc đang được xử lý, có bộ lọc `orderId`, trạng thái, bản
sao và thời gian. Mỗi đơn có trạng thái hiện tại, bước đang thực hiện, lỗi gần nhất,
lần đối soát gần nhất nếu thu thập được, cùng nút mở màn hình theo dõi đơn.

Trong chi tiết đơn, hiển thị giỏ hàng và giá đã chốt, tổng tiền, reservation, payment,
lịch sử chuyển trạng thái và các bản sao đã tham gia từng lần xử lý. Một đơn có thể
được nhiều bản sao xử lý qua các lần thử lại; không gán cố định một bản sao cho cả đơn.

API đã có: `GET /orders/:orderId`. Backend chưa có endpoint liệt kê toàn bộ đơn hoặc
thống kê công việc từng bản sao; cần API đọc bổ sung và dữ liệu sự kiện. Lịch sử request
của Client chỉ phản ánh những request được tạo từ phiên đó.

Chưa đưa nút sửa trực tiếp trạng thái Order vào thiết kế. Việc tiếp tục xử lý đơn dở
đang do bộ đối soát của Order đảm nhiệm.

## Inventory

Bảng tồn kho có SKU, tên sản phẩm, lượng còn trong kho, đang giữ chỗ, có thể bán và
đã bán. Nhãn “Còn trong kho” tương ứng `onHand`/`totalStock`; số này giảm khi xác
nhận bán, không phải tổng số hàng từng nhập.

Chọn một sản phẩm để xem các reservation liên quan: đơn hàng, số lượng, trạng thái,
thời điểm tạo/hết hạn và bản sao xử lý nếu có sự kiện. Đồng hồ đếm ngược TTL chỉ hỗ trợ
quan sát; trạng thái hết hạn phải được xác nhận từ Inventory.

Chức năng nhập/bớt hàng gồm số lượng thay đổi, lý do và kết quả trước/sau. Đề xuất
không cho bớt phần hàng đang được giữ chỗ. Thao tác bổ sung kho không sửa lịch sử bán.

API đã có:

- `GET /inventory/stock`, `GET /inventory/stock/:productId`.
- `GET /inventory/reservations`, `GET /inventory/reservations/:reservationId`.
- `PUT /inventory/stock/:productId` đặt giá trị tồn kho tuyệt đối bằng `totalStock`.

**Cần bổ sung để nhập/bớt hàng an toàn:** API cộng/trừ nguyên tử, kiểm tra lượng có
thể bớt và chống thực hiện lặp. Không tính số mới bằng GET rồi PUT vì đơn hàng khác
có thể thay đổi tồn kho ở giữa. PUT hiện tại cũng chưa chặn việc đặt tồn thấp hơn
lượng đang giữ; kiểm tra chỉ ở giao diện không đủ khi nhiều request chạy đồng thời.

## Pricing

Hiển thị bảng SKU, tên sản phẩm, đơn giá, tiền tệ và thời điểm cập nhật. Chọn một dòng
để sửa giá; trước khi gửi hiển thị giá cũ và giá mới. Có biểu mẫu thử báo giá theo SKU
và số lượng, hoặc cả giỏ hàng.

Để tương thích luồng tạo đơn hiện có, biểu mẫu dùng đơn giá nguyên dương theo đơn vị
nhỏ nhất của tiền tệ, tối đa `9007199254740991`; ví dụ VND dùng đồng. Pricing hiện
chấp nhận cả giá 0 và giá thập phân, còn luồng Order có kiểm tra chặt hơn.

Đổi giá ảnh hưởng các lần lấy giá sau; không cập nhật giá đã lưu trong đơn cũ. Thay
đổi giá chỉ làm tại Pricing; thêm một SKU vào bảng giá không tự tạo tồn kho tại Inventory.

API đã có: `GET /pricing/prices`, `GET /pricing/prices/:productId`,
`PUT /pricing/prices/:productId`, `POST /pricing/quote`.
Lịch sử thay đổi giá và phát hiện chỉnh sửa đồng thời cần bổ sung nếu muốn hiển thị.

## Payment

Payment hiện dùng bộ xử lý thanh toán mô phỏng. Đề xuất bảng riêng gồm ba phần chính:

### Giao dịch

Tra cứu theo `orderId` hoặc `paymentId`. Mỗi dòng có mã giao dịch, đơn hàng, số tiền,
tiền tệ, trạng thái, thời điểm tạo/cập nhật và lý do từ chối nếu có. Trạng thái nghiệp
vụ gồm `PROCESSING`, `SUCCEEDED`, `FAILED`, `REFUNDED`.

Chọn giao dịch để xem từng lần nhận request, bản sao xử lý, kết quả ban đầu và trạng
thái hiện tại. “Mất phản hồi” là tình trạng của lần gọi, không phải một trạng thái
payment mới: tiền có thể đã được ghi nhận dù phía gọi chưa nhận kết quả.

API đã có: `GET /payments?orderId=...`, `GET /payments/:paymentId`.
API danh sách yêu cầu `orderId`; danh sách giao dịch toàn dịch vụ và lịch sử theo bản
sao cần API hoặc dữ liệu sự kiện bổ sung.

### Sổ cái và đối soát

Hiển thị các bút toán thu tiền (`charge`) và hoàn tiền (`refund`), gồm mã giao dịch,
số tiền, thời điểm, số lần thực sự thu và hoàn. Tổng hợp tiền theo từng loại tiền tệ.
Các lần gửi lại request xuất hiện trong nhật ký nhưng không được tính thành một lần
thu tiền mới nếu chỉ trả lại kết quả cũ.

API đã có: `GET /payments/_ledger?orderId=...`. Đây là phần phù hợp để minh chứng rằng
mất phản hồi hoặc gửi lại cùng khóa không làm thu tiền hai lần.

Khi gửi lại lệnh thanh toán sau hoàn tiền, API vẫn có thể trả kết quả thu tiền ban
đầu để giữ tính nhất quán của khóa. Bảng phải lấy trạng thái hiện tại bằng GET và
phân biệt rõ với phản hồi cũ, tránh đổi nhãn giao dịch đã hoàn tiền thành “Đã thu tiền”.

### Thử thanh toán và hoàn tiền

Biểu mẫu thử API nằm trong vùng nâng cao, có `orderId`, số tiền, tiền tệ, tình huống
mô phỏng và khóa chống lặp. Luồng mua hàng thông thường tạo thanh toán qua Order;
thử trực tiếp Payment chỉ kiểm tra riêng dịch vụ này.

| Tình huống | Cách backend hiện tại hỗ trợ |
|---|---|
| Thành công | `tok_ok`. |
| Bị từ chối | `tok_declined`. |
| Không đủ tiền | `tok_insufficient`. |
| Đã thu nhưng mất phản hồi đầu tiên | `tok_lost_response`, cần `ENABLE_FAULTS=1`. |
| Xử lý chậm để quan sát hoặc kill giữa chừng | `PAYMENT_PROCESSING_MS`. |

`ENABLE_FAULTS` và độ trễ được đọc khi tiến trình khởi động. Muốn đổi từ giao diện
cần cơ chế cập nhật cấu hình và khởi tạo lại bản sao; backend chưa có API đổi trực tiếp.
Biểu mẫu dùng lựa chọn tình huống mô phỏng, không cần nhập số thẻ thật.

API đã có: `POST /payments` bắt buộc `Idempotency-Key`;
`POST /payments/:paymentId/refund` hoàn toàn bộ và gọi lại không hoàn thêm lần nữa.
Đề xuất bật nút hoàn tiền khi giao dịch ở `SUCCEEDED`; giao dịch đã `REFUNDED` chỉ
hiển thị kết quả hoàn, còn `PROCESSING` hoặc `FAILED` chưa đủ điều kiện hoàn.

**Phân biệt hai thao tác hoàn tiền:** hoàn trực tiếp Payment chỉ cập nhật payment và
sổ cái, không tự cập nhật Order hay trả hàng về kho. Nếu đưa nút này vào vùng thử API,
phải ghi rõ phạm vi và chỉ cho giao dịch phù hợp. Chức năng “Hoàn đơn hàng” cần lệnh
nghiệp vụ tại Order cùng quy tắc xử lý tồn kho; backend hiện chưa có lệnh đó. Không
dùng nút hoàn trực tiếp Payment để biểu diễn việc hoàn toàn bộ đơn đã `COMPLETED`.

Đề xuất làm trước phần xem giao dịch và sổ cái; thêm biểu mẫu thử tình huống sau.
Payment chưa có hoàn tiền một phần hoặc kết nối ngân hàng thật.

## Gateway

Hiển thị các route, dịch vụ đích, bản sao Gateway quan sát được; lịch sử chuyển tiếp
request có mã request, bản sao đích, số lần thử, HTTP status và thời gian nếu đã thu thập.

API đã có: `GET /gateway/routes`, `GET /health`. Danh sách route có thể dùng dữ liệu
lưu đệm và chưa thể hiện đầy đủ bản sao bị tạm tránh sau lỗi. Chỉ endpoint này chưa
đủ cung cấp lịch sử định tuyến hay khẳng định mọi bản sao trong danh sách đều nhận được request.

## Registry

Hiển thị danh bạ theo dịch vụ và bản sao, endpoint, thời điểm đăng ký, heartbeat gần
nhất, TTL và thời điểm hết hạn. Lịch sử gồm đăng ký thành công/thất bại, đăng ký lại,
hủy đăng ký và hết TTL; lọc được theo dịch vụ, bản sao và thời gian.

API đã có: `GET /services`, `GET /services/:serviceName` cho danh bạ hiện tại.
Registry lưu trong bộ nhớ, không có API lịch sử đầy đủ. Đăng ký thất bại trước khi
đến Registry chỉ có thể được ghi nhận từ phía bản sao hoặc bộ thu thập log của nó.
