# E-Commerce Storefront & Live System Step Visualizer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tạo 2 giao diện web chạy song song cho buổi demo Hệ thống Phân tán — **Web 1 (`:4200`)** là sàn thương mại điện tử thực tế tích hợp đầy đủ các chức năng của Người 2 (Pricing & Inventory) cùng luồng đặt hàng trọn gói, và **Web 2 (`:4201`)** hiển thị trực quan theo thời gian thực từng bước thao tác bên Web 1 đang đi qua tầng nào, bản sao nào và kho dữ liệu nào trong hệ thống.

**Architecture:** Một dịch vụ Node.js độc lập `services/ecommerce-demo` mở hai cổng HTTP cùng tiến trình: cổng `4200` phục vụ **Web 1 (PT-Mall Storefront)** và proxy mọi thao tác nghiệp vụ qua `API Gateway (:8080)`; cổng `4201` phục vụ **Web 2 (System Step Visualizer)** và luồng SSE `/api/stream`. Cả hai dùng chung `FlowHub` trong bộ nhớ, kết hợp dữ liệu phản hồi từ Gateway (`X-Request-Id`, `X-Served-By`, `X-Gateway-Attempts`, `Idempotent-Replayed`) với luồng sự kiện nội bộ từ các microservice (qua bridge SSE từ `demo-console:4100/api/events` hoặc nhận trực tiếp tại `/internal/events`), giữ nguyên 100% các service hiện có của nhóm.

**Tech Stack:** Node.js `>=18` (chỉ dùng thư viện chuẩn `node:http`, `node:fs`, `node:crypto`, `fetch`), Vanilla HTML5 / CSS3 / ES Modules trên trình duyệt, kiểm thử tự động bằng `node:test` và `node:assert/strict`, đóng gói Docker Compose.

**Spec:** Yêu cầu trực tiếp của người dùng trên nhánh `feature/ecommerce-live-demo` dựa trên hợp đồng `docs/HopDongAPI.md` và kiến trúc 5 tầng tại `docs/Nguoi2-Inventory-Pricing.md`.

## Global Constraints

- Không cài thêm bất kỳ dependency bên ngoài nào (`package.json` không có `dependencies`).
- Giữ nguyên không phá vỡ `services/demo-console` (`:4100`) và toàn bộ 115+ bài test hiện có của nhóm.
- Tuyệt đối không phát tán `Idempotency-Key` thô, token thanh toán (`tok_*`) hoặc body nhạy cảm qua luồng SSE sang trình duyệt.
- Mọi thao tác nghiệp vụ từ Web 1 đều phải đi qua `API Gateway (:8080)` để kích hoạt định tuyến và cân bằng tải Round-Robin thật giữa các bản sao.
- Web 1 phải bao phủ trọn vẹn chức năng của **Người 2 (Pricing & Inventory)**: xem danh mục giá + tồn kho, báo giá giỏ hàng (`POST /pricing/quote`), giữ hàng Soft-State có đếm ngược TTL (`POST /inventory/reservations` & `POST /inventory/reserve`), gửi lại cùng khóa lũy đẳng (`Idempotent-Replayed`), xác nhận giữ hàng (`confirm`), hủy giữ hàng (`release`), tranh mua đồng thời sản phẩm cuối cùng (`P_LAST`), cập nhật giá (`PUT /pricing/prices/:sku`), điều chỉnh tồn kho (`PUT /inventory/stock/:sku`), đồng thời hỗ trợ đặt đơn hàng trọn gói (`POST /orders`).

## Review Focus

- Gửi `POST /api/orders` hoặc `POST /api/inventory/reservations` thiếu `Idempotency-Key` phải trả `400 idempotency_key_required` ngay và vẫn ghi nhận bước lỗi rõ ràng trên Web 2.
- Gửi sự kiện giả mạo có header `Origin` từ trình duyệt vào `POST /internal/events` phải bị chặn `403 internal_only`.
- Token thanh toán hoặc `Idempotency-Key` truyền qua Web 1 không bao giờ xuất hiện trong payload SSE phát tới Web 2.
- Khi 2 request tranh mua sản phẩm cuối (`POST /api/demo/race` với `totalStock = 1`) chạy song song qua Gateway, đúng 1 bên nhận `201` và 1 bên nhận `409`, cả 2 nhánh đều xuất hiện đầy đủ trên Web 2 với bản sao (`X-Served-By`) thực tế.
- Khi `demo-console` hoặc `order-service` chưa chạy (chế độ chỉ chạy Node.js cục bộ cho Người 1 + Người 2), Web 1 và Web 2 vẫn hoạt động mượt cho mọi chức năng Pricing & Inventory và báo lỗi thân thiện khi gọi Order.

---

### Task 1: Bộ ánh xạ bước kiến trúc (`step-mapper.js`) và Trung tâm đồng bộ luồng (`flow-hub.js`)

**Files:**
- Create: `services/ecommerce-demo/step-mapper.js`
- Create: `services/ecommerce-demo/flow-hub.js`
- Test: `tests/ecommerce-demo.test.js`

**Interfaces:**
- Produces:
  - `ACTION_CATALOG`: metadata tiêu đề tiếng Việt và nhóm chức năng cho từng `actionType` (`catalog_load`, `cart_quote`, `ttl_reserve`, `ttl_confirm`, `ttl_release`, `race_reserve`, `seller_update_price`, `seller_update_stock`, `order_checkout`, `order_lookup`).
  - `buildFlowSteps(flow)`: trả về mảng `steps` có thứ tự từ `client` → `gateway` (kèm `registry`) → `order` (nếu là luồng Saga) → `pricing` / `inventory` / `payment` → `layers` (5 tầng `api -> application -> domain -> infrastructure` cho Pricing/Inventory) → `storage` (`filestore` hoặc `postgres`), với trạng thái `active | done | error | replayed`.
  - `createFlowHub({ maxFlows = 80, maxEvents = 300 })`: quản lý `startFlow`, `completeFlow`, `ingestBackendEvent`, `listFlows`, `subscribeSse`, `connectUpstreamSse`.

- [ ] **Step 1: Viết unit test thất bại cho `step-mapper.js` và `flow-hub.js` trong `tests/ecommerce-demo.test.js`**
  Kiểm tra: ánh xạ đủ các bước 5 tầng + `FileStore` cho thao tác `ttl_reserve` (cả thành công `201`, replay `200`, và hết hàng `409`), ghép sự kiện `order.*` / `payment.*` / `gateway.*` cho `order_checkout`, lọc bỏ trường nhạy cảm khi nhận sự kiện nội bộ và phát SSE tới nhiều subscriber.
- [ ] **Step 2: Chạy test để xác nhận FAIL (RED)**
  Run: `node --test tests/ecommerce-demo.test.js`
  Expected: FAIL với `Cannot find module '../services/ecommerce-demo/step-mapper'`
- [ ] **Step 3: Cài đặt `services/ecommerce-demo/step-mapper.js` và `services/ecommerce-demo/flow-hub.js`**
- [ ] **Step 4: Chạy lại test để xác nhận PASS (GREEN)**
  Run: `node --test tests/ecommerce-demo.test.js`
  Expected: PASS

---

### Task 2: HTTP Servers cho Web 1 Storefront (`:4200`) và Web 2 System Visualizer (`:4201`)

**Files:**
- Create: `services/ecommerce-demo/server.js`
- Create: `services/ecommerce-demo/index.js`
- Modify: `tests/ecommerce-demo.test.js`

**Interfaces:**
- Consumes: `createFlowHub`, `buildFlowSteps` từ Task 1.
- Produces:
  - `createDemoServers({ gatewayUrl, registryUrl, storefrontPort, monitorPort, monitorPublicUrl, storefrontPublicUrl, hub })` trả về `{ storefrontServer, monitorServer, hub }`.
  - Web 1 routes (`:4200`):
    - Static UI: `/`, `/styles.css`, `/app.js`
    - `GET /api/stream`: SSE thông báo đổi giá/tồn kho/hết hạn TTL để Web 1 tự làm mới.
    - `GET /api/catalog`: ghép `GET /pricing/prices` + `GET /inventory/stock` qua Gateway (hỗ trợ `?silent=1` dùng `X-Console-Read: 1` khi làm mới nền, hoặc không `silent` khi người dùng bấm xem để hiện bước trên Web 2).
    - `POST /api/pricing/quote`, `PUT /api/pricing/prices/:sku`
    - `GET /api/inventory/reservations`, `PUT /api/inventory/stock/:sku`
    - `POST /api/inventory/reserve`, `POST /api/inventory/reservations`, `POST /api/inventory/reservations/:id/confirm`, `POST /api/inventory/reservations/:id/release`
    - `POST /api/demo/race`: bắn 2 request `POST /inventory/reserve` song song qua Gateway cho cùng `sku` (mặc định `P_LAST`) và ghi nhận song song 2 flow tranh khóa `FileStore`.
    - `POST /api/orders`, `GET /api/orders/:orderId`, `GET /api/payments/_ledger`
  - Web 2 routes (`:4201`):
    - Static UI: `/`, `/styles.css`, `/app.js`
    - `GET /api/stream`: SSE phát trực tiếp `snapshot`, `flow`, `event` tới trình duyệt Web 2.
    - `GET /api/topology`: đọc trạng thái thực từ `Registry (/services)`, `Gateway (/gateway/routes)`, `Pricing (/pricing/prices)`, `Inventory (/inventory/stock & /inventory/reservations)` với `X-Console-Read: 1` để không làm nhiễu luồng demo.
    - `GET /api/flows`: danh sách các luồng thao tác gần nhất kèm từng bước hệ thống.
    - `POST /internal/events`: nhận sự kiện trực tiếp từ các service khi chạy độc lập (chặn request có header `Origin`).

- [ ] **Step 1: Bổ sung integration test thất bại vào `tests/ecommerce-demo.test.js`**
  Khởi tạo `Registry` thật + `Gateway` thật + 2 bản sao `Pricing` + 2 bản sao `Inventory` chung `FileStore` tạm; kiểm chứng gọi qua Web 1 (`quote`, `reservations` + replay `Idempotency-Key`, `confirm`, `demo/race` trên `P_LAST`, `PUT price/stock`, thiếu khóa trả `400`, chặn `Origin` trên `/internal/events`) đều cập nhật đúng các bước và bản sao `X-Served-By` sang SSE của Web 2.
- [ ] **Step 2: Chạy test để xác nhận FAIL (RED)**
  Run: `node --test tests/ecommerce-demo.test.js`
  Expected: FAIL với `Cannot find module '../services/ecommerce-demo/server'`
- [ ] **Step 3: Cài đặt `services/ecommerce-demo/server.js` và `services/ecommerce-demo/index.js`**
- [ ] **Step 4: Chạy test để xác nhận PASS (GREEN)**
  Run: `node --test tests/ecommerce-demo.test.js`
  Expected: PASS

---

### Task 3: Giao diện Web 1 — Sàn E-Commerce `PT-Mall` (`services/ecommerce-demo/storefront/`)

**Files:**
- Create: `services/ecommerce-demo/storefront/index.html`
- Create: `services/ecommerce-demo/storefront/styles.css`
- Create: `services/ecommerce-demo/storefront/app.js`

**Interfaces:**
- Consumes: Các endpoint `/api/*` trên cổng `4200` từ Task 2.
- Produces: Giao diện sàn thương mại điện tử hiện đại gồm:
  - Header thương hiệu `PT-Mall`, ô tìm kiếm/lọc danh mục, nút chuyển chế độ **Mua sắm (Storefront)** ↔ **Kênh Người Bán (Quản lý Giá & Kho - Người 2)**, nút mở nhanh **Web 2: Xem luồng Hệ thống (`:4201`)**, và nút Giỏ hàng.
  - Khu vực **Flash Sale 1 Sản Phẩm Cuối (`P_LAST`)**: nút chuẩn bị nhanh tồn kho `= 1` và nút **"Mô phỏng 2 khách tranh mua cùng lúc"** hiển thị trực quan kết quả Khách A vs Khách B.
  - Lưới thẻ sản phẩm thương mại điện tử (hình minh họa SVG riêng từng thiết bị công nghệ, giá VND, badge tồn kho thực `Khả dụng / Đang giữ chỗ / Đã bán`, nút *Thêm vào giỏ* và *Giữ chỗ nhanh TTL*).
  - Ngăn kéo **Giỏ hàng & Báo giá trực tiếp (`POST /pricing/quote`)** với 2 lựa chọn:
    1. **Giữ chỗ Soft-State (TTL 10s / 30s / 60s — Chức năng Người 2)** kèm bảng **Phiếu giữ hàng đang hoạt động** có thanh đếm ngược giây trực tiếp, nút *Gửi lại cùng khóa (Test Idempotency)*, *Xác nhận mua (Confirm)*, *Hủy giữ (Release)*.
    2. **Đặt hàng & Thanh toán trọn gói (`POST /orders`)** kèm chọn tình huống thẻ (`tok_ok`, `tok_declined`, `tok_lost_response`) và tra cứu biên lai/sổ cái.
  - Tab **Kênh Người Bán (Seller Center)**: bảng chỉnh giá trực tiếp (`PUT /pricing/prices/:sku`), nhập/chỉnh tồn kho (`PUT /inventory/stock/:sku`) và bảng danh sách tất cả bản ghi giữ hàng (`GET /inventory/reservations`).

- [ ] **Step 1: Viết kiểm thử phục vụ tài sản tĩnh Web 1 (`/` trả HTML tiếng Việt, `/styles.css`, `/app.js`) trong `tests/ecommerce-demo.test.js` và xác nhận FAIL**
- [ ] **Step 2: Xây dựng `index.html`, `styles.css`, `app.js` cho `storefront/`**
- [ ] **Step 3: Chạy `node --test tests/ecommerce-demo.test.js` xác nhận PASS**

---

### Task 4: Giao diện Web 2 — Trực quan hóa Bước Hệ thống `System Step Visualizer` (`services/ecommerce-demo/monitor/`)

**Files:**
- Create: `services/ecommerce-demo/monitor/index.html`
- Create: `services/ecommerce-demo/monitor/styles.css`
- Create: `services/ecommerce-demo/monitor/app.js`

**Interfaces:**
- Consumes: `/api/stream`, `/api/topology`, `/api/flows` trên cổng `4201` từ Task 2.
- Produces: Giao diện giám sát kiến trúc thời gian thực gồm:
  - Thanh trạng thái kết nối SSE trực tiếp + công tắc **Tốc độ hiển thị** (*Chậm từng bước 550ms để thuyết trình* / *Thời gian thực*) + nút điều hướng *Bước trước / Bước tiếp / Phát lại*.
  - Khung **Đang ở đâu trong hệ thống (Live Step Spotlight)**: tên thao tác vừa bấm ở Web 1, badge bước hiện tại, thời gian thực thi (ms), bản sao phục vụ (`X-Served-By`), cờ `Idempotent-Replayed`, và thanh tiến trình các bước `1 → N`.
  - **Sơ đồ Kiến trúc Hệ thống Phân tán 4 Tầng**:
    1. *Client Tier*: Web 1 (`PT-Mall :4200`)
    2. *Access Tier (Người 1)*: `API Gateway (:8080)` (Round-Robin & Retry) + `Service Registry (:4000)` (Heartbeat & TTL)
    3. *Orchestration Tier (Người 3)*: các bản sao `order-service`, `payment-service` + `PostgreSQL`
    4. *Pricing & Inventory Tier (Người 2 — Chi tiết sâu)*: từng bản sao `pricing-service` và `inventory-service` đang sống trong Registry, sơ đồ **5 tầng nội bộ (`API → Application → Domain → Infrastructure`)**, và kho dùng chung **`FileStore` (`pricing.json`, `inventory.json` + khóa nguyên tử `.lock`)** — tự động phát sáng (glow/pulse) đúng nút và đúng bản sao ở bước đang chạy!
  - Bảng **Giữ hàng Soft-State TTL trực tiếp** (đếm ngược thời gian hết hạn của từng `reservationId`) + Cột **Lịch sử các thao tác từ Web 1** (bấm vào bất kỳ thao tác nào để xem lại hành trình từng bước).

- [ ] **Step 1: Viết kiểm thử tài sản tĩnh Web 2 trong `tests/ecommerce-demo.test.js` và xác nhận FAIL**
- [ ] **Step 2: Xây dựng `index.html`, `styles.css`, `app.js` cho `monitor/`**
- [ ] **Step 3: Chạy `node --test tests/ecommerce-demo.test.js` xác nhận PASS**

---

### Task 5: Tích hợp Docker Compose, Chế độ chạy nhanh Node.js và Kiểm chứng toàn diện

**Files:**
- Create: `services/ecommerce-demo/Dockerfile`
- Create: `services/ecommerce-demo/README.md`
- Create: `scripts/start-demo-web.js`
- Modify: `docker-compose.yml`
- Modify: `package.json`
- Modify: `README.md`

- [ ] **Step 1: Tạo `Dockerfile`, cập nhật `docker-compose.yml`, `package.json`, `scripts/start-demo-web.js` và tài liệu hướng dẫn**
- [ ] **Step 2: Chạy toàn bộ bộ kiểm thử của dự án (`npm test`) để đảm bảo cả Java JUnit (Order, Payment) và toàn bộ test Node.js cũ + mới đều PASS 100%**
- [ ] **Step 3: Khởi chạy thực tế hệ thống, kiểm tra trực tiếp cả 2 giao diện Web 1 (`:4200`) và Web 2 (`:4201`) và commit sạch sẽ trên nhánh `feature/ecommerce-live-demo`**
