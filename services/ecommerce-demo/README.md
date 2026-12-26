# Demo 2 Giao diện Web: Sàn E-Commerce & System Step Visualizer

Bộ đôi giao diện phục vụ trình diễn trực tiếp kiến trúc phân tán SOA (tập trung làm nổi bật phân hệ **Người 2: Pricing & Inventory** đồng thời tích hợp trọn vẹn với **Người 1: Registry/Gateway** và **Người 3: Order/Payment**):

1. **Web 1 — Sàn E-Commerce `PT-Mall`** (`http://127.0.0.1:4200`)
   - Giao diện sàn thương mại điện tử công nghệ trực quan: tìm kiếm, lọc sản phẩm, xem đơn giá & tồn kho thực (`Khả dụng / Đang giữ TTL / Đã bán`).
   - **Báo giá giỏ hàng chính thức** qua `POST /pricing/quote` (hiển thị bản sao `pricing-service` xử lý).
   - **Giữ hàng tạm thời Soft-State TTL** (`POST /inventory/reserve` & `POST /inventory/reservations` kèm `Idempotency-Key`), thanh đếm ngược thời gian thực, nút **Gửi lại cùng khóa** kiểm chứng `Idempotent-Replayed: true`, **Xác nhận mua (`confirm`)** và **Nhả hàng (`release`)**.
   - **Flash Sale — Tranh mua sản phẩm cuối cùng (`P_LAST`)**: một nút đặt tồn khả dụng `= 1` và một nút bắn 2 request đồng thời qua API Gateway để chứng minh khóa nguyên tử `FileStore` chỉ cho 1 khách giữ thành công (`201`) và từ chối khách còn lại (`409`).
   - **Đặt hàng & Thanh toán trọn gói (`POST /orders`)**: điều phối Saga qua Order & Payment kèm thử nghiệm rớt mạng gửi lại cùng khóa.
   - **Kênh Người Bán (Seller Center)**: đổi giá trực tiếp (`PUT /pricing/prices/:sku`), điều chỉnh kho (`PUT /inventory/stock/:sku`), thêm sản phẩm mới và tra cứu toàn bộ phiên giữ hàng (`GET /inventory/reservations`).

2. **Web 2 — `System Step Visualizer`** (`http://127.0.0.1:4201`)
   - Mở song song bên cạnh Web 1 để khán giả nhìn thấy **từng bước thao tác bên Web 1 đang nằm ở tầng nào, bản sao nào trong hệ thống**.
   - Sơ đồ kiến trúc 4 tầng: **Client (`PT-Mall`) → Hạ tầng truy cập (API Gateway & Service Registry) → Pricing & Inventory Replicas + Kiến trúc 5 tầng (`config → api → application → domain → infrastructure`) + Shared `FileStore` (`.lock`) → Order/Payment Saga + PostgreSQL**.
   - Có công tắc **Chạy từng bước (550ms)** để làm chậm hiệu ứng chuyển tầng khi thuyết trình, nút điều hướng *Bước trước / Bước tiếp / Phát lại*, bộ chuyển so sánh 2 nhánh *Khách A vs Khách B* khi tranh mua, và đồng hồ theo dõi TTL giữ hàng trực tiếp.

## Cách khởi chạy

### Cách 1: Chạy toàn bộ hệ thống với Docker Compose (Khuyên dùng khi demo đầy đủ cả PostgreSQL)

```bash
docker compose up --build -d
```

Sau đó mở 2 cửa sổ trình duyệt đặt cạnh nhau:
- **Web 1 (Sàn E-Commerce PT-Mall):** http://127.0.0.1:4200
- **Web 2 (System Step Visualizer):** http://127.0.0.1:4201
- *(Demo Console gốc của nhóm vẫn giữ nguyên tại http://127.0.0.1:4100)*

### Cách 2: Chạy nhanh trực tiếp bằng Node.js trên máy (không cần Docker)

```bash
npm run demo:web
```

Lệnh này tự kiểm tra: nếu hệ thống Docker Compose đang chạy ở cổng `8080`/`4000` thì kết nối trực tiếp vào đó; nếu chưa chạy thì tự khởi động ngay trên máy gồm `Registry (:4000)`, `Gateway (:8080)`, **2 bản sao `Pricing`**, **2 bản sao `Inventory`** dùng chung `FileStore`, cùng `Order` & `Payment` (nếu đã build JAR Java), rồi mở sẵn Web 1 (`:4200`) và Web 2 (`:4201`).

## Nhật ký đơn hàng

Mở [Sơ đồ xử lý](http://127.0.0.1:4201/) cạnh cửa hàng. Mỗi thao tác trên PT-Mall tô cam dòng tương ứng. Bấm vào một dòng để xem lần thực hiện gần nhất. Nếu chưa có dữ liệu, trang ghi rõ đây là hướng dẫn.

- Chọn biểu tượng lịch sử ở đầu giỏ hàng để [xem các đơn đã đặt](http://127.0.0.1:4201/?orders=1#history). Tìm theo mã đơn, mã phiên hoặc SKU, lọc giá trị tối thiểu và sắp xếp theo số tiền. Mỗi mã đơn xuất hiện một lần trong bộ lọc này. Chọn **Tất cả thao tác** để xem từng lần gửi lại.
- Chọn một thẻ để đọc giải thích. **Phát lại** chỉ di chuyển qua các bước đã ghi. **Theo dõi trực tiếp** quay về thao tác mới nhất. Mở [màn hình hệ thống](http://127.0.0.1:4201/system) để xem các bản sao, thời hạn giữ hàng và FileStore.
- **Tải nhật ký JSON** xuất thao tác đã chọn, trạng thái đơn, các sự kiện nhận được và phần giải thích. Sơ đồ diễn giải luồng xử lý theo phản hồi API. Nhật ký ghi thời gian từ lịch sử Order và thời điểm hệ thống nhận sự kiện. Các dịch vụ gửi sự kiện bất đồng bộ nên sự kiện có thể đến muộn hoặc thiếu khi mất kết nối.

Khi chạy bằng Node, lịch sử nằm trong `data/pt-mall-history.jsonl`. Biến `DEMO_HISTORY_FILE` cho phép đổi đường dẫn. Docker Compose dùng volume `demo-history`. Mỗi lần cập nhật bổ sung một bản ghi cùng mã luồng. Giao diện đọc phiên bản mới nhất. Tệp này phục vụ demo cục bộ và chưa tự xoay vòng. Khởi động lại bản demo độc lập vẫn giữ nhật ký, nhưng tạo lại kho và dữ liệu giao dịch tạm.
