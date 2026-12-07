# Đặc tả bộ điều khiển cục bộ (Local Controller)

Tài liệu này mô tả chi tiết thiết kế đề xuất cho **bộ điều khiển cục bộ** phục vụ
[giao diện demo](README.md). Trạng thái: bản nháp để thảo luận, mở rộng từ phần
“Phần cần bổ sung” trong [Tương tác với dịch vụ](TuongTacDichVu.md#phần-cần-bổ-sung).

## 1. Mục tiêu và nguyên tắc

- **Độc lập với Gateway:** API nghiệp vụ đi qua Gateway (`:8080`), nhưng bộ điều khiển
  phải đứng riêng (ví dụ `http://127.0.0.1:4100`) để khi Gateway bị tắt hoặc treo,
  giao diện vẫn quan sát được hệ thống và bật lại Gateway.
- **Không phá vỡ kiến trúc SOA hiện có:** Các bản sao dịch vụ tiếp tục tự đăng ký và
  gửi heartbeat trực tiếp đến Registry (`REGISTRY_URL`). Bộ điều khiển chỉ quản lý
  vòng đời tiến trình/container, kiểm tra `/health` nội mạng và tổng hợp trạng thái
  quan sát.
- **Quản lý đúng phạm vi dự án:** Chỉ điều khiển các container thuộc đúng Compose
  project của hệ thống này; tuyệt đối không nhận tên container tự do hay thực thi
  lệnh shell truyền từ trình duyệt.

## 2. Mô hình triển khai và kết nối mạng

Trong [docker-compose.yml](../../docker-compose.yml), bốn dịch vụ nghiệp vụ
(`order-service`, `pricing-service`, `inventory-service`, `payment-service`) không mở
cổng ra máy chủ mà chỉ nghe trên cổng nội bộ `3000`. Vì vậy bộ điều khiển cần giải
quyết hai việc: truy cập Docker/Podman API để điều khiển container và truy cập mạng
Compose để kiểm tra `/health` của từng bản sao.

Có hai phương án triển khai tương đương về API:

| Phương án | Cách hoạt động | Ưu / Nhược điểm |
|---|---|---|
| **Chạy trên host** (khuyên dùng khi phát triển) | Tiến trình Node.js chạy trên `127.0.0.1:4100`, gọi Docker/Podman CLI hoặc socket cục bộ; probe `/health` qua một helper/exec trong mạng Compose hoặc sidecar proxy nhỏ. | Phục vụ luôn file tĩnh `services/demo-console/`, dễ debug, hỗ trợ `CONTAINER_ENGINE=docker` hoặc `podman`. |
| **Chạy dạng sidecar container** | Một container trong cùng mạng Compose, gắn `/var/run/docker.sock` (hoặc Podman socket) và chỉ publish `127.0.0.1:4100:4100`. | Gọi thẳng `http://<container-ip>:3000/health` trong mạng nội bộ không cần `exec`; cần lưu ý quyền socket khi dùng rootless Podman. |

Bộ điều khiển luôn chỉ bind `127.0.0.1` vì có quyền tắt/bật container trên máy.

## 3. Phạm vi dịch vụ và quy tắc cho phép

| Thành phần Compose | Được Start / Stop / Kill | Được mở thêm bản sao | Ghi chú |
|---|---|---|---|
| `gateway` | Có | Không | Hiện triển khai 1 bản sao, không scale từ UI. |
| `registry` | Có | Không | Lưu danh bạ trong bộ nhớ; tắt đi sẽ mất danh bạ hiện tại. |
| `order-service` | Có | Có | Dùng chung PostgreSQL (`postgres-data`). |
| `inventory-service` | Có | Có | Dùng chung `shared-data` (`/data/inventory.json`). |
| `pricing-service` | Có | Có | Dùng chung `shared-data` (`/data/pricing.json`). |
| `payment-service` | Có | Có | Dùng chung PostgreSQL (`postgres-data`). |
| `postgres` | **Không** | **Không** | Hạ tầng lưu trữ dùng chung; không lộ nút điều khiển để tránh sập toàn bộ dữ liệu giữa buổi demo. |

- Giới hạn an toàn khi mở thêm bản sao: đặt trần (ví dụ `MAX_REPLICAS = 6` cho mỗi
  dịch vụ) để tránh tạo quá nhiều container làm cạn tài nguyên máy.
- Không cho phép thao tác lên container không có nhãn `com.docker.compose.project`
  trùng với dự án.
- Về `postgres`: hiện tại Compose dùng 1 container PostgreSQL cho Order và Payment
  (tách riêng bảng `orders` và `payments`/`payment_ledger`, chỉ giao tiếp qua Gateway),
  còn Inventory/Pricing dùng `FileStore` trên `shared-data`. Theo hướng tách CSDL riêng
  cho từng dịch vụ và hỗ trợ chạy đa máy, hệ thống sẽ cần **3 container PostgreSQL**
  (Order, Payment và khối Inventory/Pricing); khi đó bộ điều khiển cục bộ cũng không
  lộ nút Start/Stop/Kill/Scale cho các container DB hạ tầng này. Xem thêm tại
  [Order và Payment](../Nguoi3-Order-Payment.md#ghi-chú-về-tầng-dữ-liệu-postgresql-hiện-trạng-và-hướng-tách-3-container).

## 4. Ánh xạ Container ↔ Dịch vụ ↔ `instanceId`

### Cơ chế sinh `instanceId` hiện tại trong mã nguồn

- **Node.js** (`inventory-service`, `pricing-service` dùng [registry-client](../../packages/registry-client/index.js)):
  nếu không đặt `INSTANCE_ID`, mặc định là `<serviceName>-<hostname>-<pid>` (trong
  container `pid` thường là `1`, `hostname` là short ID 12 ký tự của container).
- **Java 21** (`order-service`, `payment-service`):
  nếu không đặt `INSTANCE_ID`, mặc định là `<serviceName>-<hostname>`.

### Vấn đề khi bản sao dừng hoặc đăng ký lỗi

Khi một bản sao bị `kill`, chưa khởi động xong, hoặc không kết nối được tới Registry,
`GET /services` của Registry sẽ **không có bản ghi** của bản sao đó. Nếu chỉ đọc từ
Registry, giao diện sẽ bị mất dấu bản sao đã dừng và không biết bật lại `instanceId` nào.

### Cách ánh xạ đề xuất

Bộ điều khiển dùng **`containerId`** làm khóa ổn định của container và suy ra
`instanceId` theo thứ tự ưu tiên:

1. Biến môi trường `INSTANCE_ID` của container (nếu có gán tường minh).
2. Kết quả `GET /health` nội mạng của bản sao đó (cả 4 dịch vụ nghiệp vụ đều trả
   trường `instanceId` trong JSON `/health`).
3. Phân tích dòng log khởi động từ container (`[<instanceId>] ... listening on`), giúp
   giữ đúng `instanceId` kể cả sau khi container đã dừng (`exited`) hoặc bị `kill`.
4. Suy diễn dự phòng từ `Config.Hostname` khi container vừa tạo và chưa có log/health.

### Quy ước giữa “Dừng/Kill” và “Mở thêm bản sao”

- **Tắt (`stop`)** và **Kill (`kill`)** chỉ dừng container, **không xóa container**. Nhờ
  vậy bản sao vẫn hiện trong danh sách với trạng thái `STOPPED`/`KILLED` cùng
  `instanceId` cũ để người dùng bấm **Bật (`start`)** lại đúng bản sao đó.
- **Mở thêm bản sao (`scale`)** tạo thêm container mới (ví dụ tăng `replicas` từ 2 lên 3
  hoặc tạo container có cùng cấu hình Compose); không xóa hay khởi tạo lại volume
  `shared-data` và `postgres-data`.
- **Xóa bản sao đã dừng (`remove`)** *(tùy chọn)*: chỉ áp dụng cho container đang ở
  trạng thái `STOPPED`/`KILLED` khi muốn thu gọn lại số bản sao sau khi demo scale.

## 5. Bốn lớp trạng thái của một bản sao

Để khớp với [Tương tác với dịch vụ](TuongTacDichVu.md#thông-tin-từng-bản-sao), bộ điều
khiển tách riêng 4 lớp trạng thái trong dữ liệu trả về, không gộp chung thành một
cờ `running`:

| Lớp | Trường dữ liệu | Giá trị | Nguồn quan sát |
|---|---|---|---|
| **Tiến trình** | `process.state` | `STARTING`, `RUNNING`, `STOPPING`, `STOPPED`, `KILLED`, `UNKNOWN` | Docker/Podman inspect (`State.Status`, `ExitCode`, `OOMKilled`) + trạng thái lệnh điều khiển gần nhất. |
| **Health** | `health.state` | `HEALTHY`, `UNHEALTHY`, `NOT_CHECKED`, `PROBE_UNAVAILABLE` | Probe `GET /health` nội mạng từ bộ điều khiển (`timeout` ngắn, vd `1000 ms`). |
| **Registry** | `registry.state` | `REGISTERED`, `REGISTERING`, `REGISTER_FAILED`, `NOT_REGISTERED`, `UNKNOWN` | Đối chiếu `GET http://registry:4000/services` + log lỗi đăng ký của container. Nếu Registry không truy cập được thì giữ `UNKNOWN`. |
| **Định tuyến** | `routing.state` | `ELIGIBLE`, `QUARANTINED`, `NOT_DISCOVERED`, `UNKNOWN` | Phán đoán/quan sát từ Registry, trạng thái Gateway và danh sách cache/cách ly (nếu Gateway cung cấp endpoint quan sát nội bộ). |

Nhờ tách 4 lớp này, giao diện thể hiện được các tình huống thực tế như:
- Container `RUNNING` và `HEALTHY`, nhưng `registry.state = REGISTER_FAILED` khi
  Registry đang tắt.
- Container vừa bị `KILLED` (`process.state = KILLED`), nhưng `registry.state` vẫn tạm
  là `REGISTERED` trong vài giây cho tới khi hết TTL (`10s`).

## 6. Hợp đồng HTTP đề xuất cho bộ điều khiển

Tiền tố `/control` tách biệt hoàn toàn với route nghiệp vụ của Gateway. Tất cả
response là JSON (`application/json; charset=utf-8`), timestamp theo ISO-8601 UTC.

### 6.1. Quan sát trạng thái và log

#### `GET /control/health`

Kiểm tra bản thân bộ điều khiển và kết nối tới Docker/Podman engine.

```json
200 {
  "status": "ok",
  "engine": "docker",
  "project": "pt-e-commerce",
  "observedAt": "2026-12-08T02:20:00.000Z"
}
```

#### `GET /control/status`

Trả toàn cảnh hệ thống để giao diện vẽ sơ đồ, cập nhật đèn trạng thái và bảng bản sao.

```json
200 {
  "observedAt": "2026-12-08T02:20:01.250Z",
  "observations": {
    "engine": "OK",
    "registry": "OK",
    "gateway": "OK"
  },
  "services": {
    "gateway": {
      "scalable": false,
      "instances": [
        {
          "id": "c_gw_01",
          "containerName": "pt-e-commerce-gateway-1",
          "instanceId": "gateway",
          "process": { "state": "RUNNING", "startedAt": "2026-12-08T02:00:00.000Z", "exitCode": null },
          "health": { "state": "HEALTHY", "httpStatus": 200, "latencyMs": 3, "checkedAt": "2026-12-08T02:20:01.200Z" },
          "registry": { "state": "NOT_APPLICABLE" },
          "activeCommand": null
        }
      ]
    },
    "inventory-service": {
      "scalable": true,
      "maxReplicas": 6,
      "instances": [
        {
          "id": "c_inv_01",
          "containerName": "pt-e-commerce-inventory-service-1",
          "instanceId": "inventory-service-7a8b9c0d1e2f-1",
          "endpoint": "http://172.18.0.5:3000",
          "process": { "state": "RUNNING", "startedAt": "2026-12-08T02:00:02.000Z", "exitCode": null },
          "health": { "state": "HEALTHY", "httpStatus": 200, "latencyMs": 4, "checkedAt": "2026-12-08T02:20:01.210Z" },
          "registry": {
            "state": "REGISTERED",
            "registeredAt": "2026-12-08T02:00:03.000Z",
            "lastHeartbeat": "2026-12-08T02:19:59.000Z",
            "expiresAt": "2026-12-08T02:20:09.000Z",
            "lastError": null
          },
          "activeCommand": null
        }
      ]
    }
  }
}
```

#### `GET /control/services/:service/instances/:id/logs?tail=100&since=...`

Đọc log của một bản sao (kể cả khi bản sao đã dừng/bị kill). Hỗ trợ `tail` (mặc định
`100`, tối đa `1000`) và `since` (ISO-8601). Có thể lọc bớt dòng hoặc trả kèm trường
đã phân tích (`parsedEvents`) nếu nhận diện được các mẫu log chuẩn của `registry-client`,
Gateway, Order, Inventory, Pricing, Payment.

#### `GET /control/events` (SSE — `text/event-stream`)

Đẩy sự kiện theo thời gian thực tới giao diện mà không phải poll dồn dập:
- `snapshot_updated` / `instance_state_changed`: thay đổi trạng thái tiến trình, health
  hoặc Registry của một bản sao.
- `command_updated`: tiến độ lệnh `SENT → IN_PROGRESS → SUCCEEDED / FAILED / UNKNOWN`.
- `registry_event`: sự kiện đăng ký/heartbeat thành công hoặc thất bại trích từ log bản
  sao và từ Registry.
- `service_log_event`: sự kiện nghiệp vụ/HTTP trích từ log có cấu trúc (liên kết với
  [Thông báo và theo dõi](ThongBaoVaTheoDoi.md)).

Khi mất kết nối SSE và kết nối lại (qua header `Last-Event-ID` hoặc tham số `after`),
bộ điều khiển trả bù các sự kiện còn giữ trong bộ đệm vòng (ring buffer).

### 6.2. Điều khiển bản sao

Mọi lệnh thay đổi trạng thái đều nhận tùy chọn header `Idempotency-Key` (hoặc khóa chống
gửi trùng), trả ngay **`202 Accepted`** kèm `commandId` để không làm nghẽn kết nối
HTTP trong lúc chờ container khởi động/dừng.

| Method & Path | Tác dụng | Cơ chế engine tương ứng |
|---|---|---|
| `POST /control/services/:service/instances/:id/start` | Bật lại bản sao đã dừng/kill | `docker start <id>` |
| `POST /control/services/:service/instances/:id/stop` | Tắt êm bản sao đang chạy | `docker stop -t <graceSeconds> <id>` (mặc định `10s`, gửi `SIGTERM` để app chạy shutdown hook và hủy đăng ký Registry) |
| `POST /control/services/:service/instances/:id/kill` | Dừng cưỡng bức bản sao | `docker kill -s SIGKILL <id>` (không hủy đăng ký Registry) |
| `POST /control/services/:service/scale` | Mở thêm bản sao | Body `{ "delta": 1 }` (hoặc `{ "replicas": N }`); chạy `compose up -d --no-recreate --scale <service>=<N>` hoặc tạo container mới từ cấu hình service |
| `DELETE /control/services/:service/instances/:id` | Xóa bản sao đã dừng *(tùy chọn)* | Chỉ cho phép khi `process.state` là `STOPPED`/`KILLED` và không phải bản sao cuối cùng nếu muốn giữ cấu hình |

Mẫu phản hồi `202 Accepted`:

```json
202 {
  "commandId": "cmd_01J...",
  "action": "kill",
  "service": "payment-service",
  "targetInstanceId": "payment-service-9f31a2b4c5d6",
  "status": "SENT",
  "createdAt": "2026-12-08T02:21:00.000Z"
}
```

#### `GET /control/commands/:commandId`

Tra cứu tiến độ một lệnh đã gửi:

```json
200 {
  "commandId": "cmd_01J...",
  "action": "scale",
  "service": "inventory-service",
  "status": "SUCCEEDED",
  "phaseDetail": "Container đã chạy; đang chờ kiểm tra health và đăng ký Registry",
  "createdInstance": {
    "id": "c_inv_03",
    "instanceId": "inventory-service-4d5e6f7a8b9c-1"
  },
  "startedAt": "2026-12-08T02:22:00.010Z",
  "finishedAt": "2026-12-08T02:22:01.420Z",
  "error": null
}
```

## 7. Vòng đời lệnh, khóa xung đột và hậu kiểm

### 7.1. Chống gửi trùng và xung đột trên cùng bản sao

- Bộ điều khiển giữ bản đồ `activeCommandByContainer` trong bộ nhớ.
- Khi một bản sao đang có lệnh `SENT` hoặc `IN_PROGRESS`:
  - Cùng `Idempotency-Key` → trả lại chính bản ghi `commandId` đó (`202` hoặc `200`).
  - Khác khóa hoặc gửi lệnh xung đột (ví dụ đang `stop` lại bấm `kill` hoặc `stop` lần
    nữa) → trả `409 Conflict` (`{ "error": "command_in_progress", "commandId": "..." }`).
- Lệnh dừng/kill trên bản sao vốn đã `STOPPED`/`KILLED`, hoặc lệnh `start` trên bản sao
  đang `RUNNING` → trả `409 invalid_state` kèm lý do rõ ràng để UI hiển thị.

### 7.2. Xử lý hết thời gian chờ (Timeout → `UNKNOWN`)

- Mỗi lệnh có ngưỡng timeout (ví dụ `15s` cho `stop`/`start`/`scale`, `5s` cho `kill`).
- Nếu quá ngưỡng mà engine chưa trả kết quả, lệnh chuyển sang `UNKNOWN` (trên UI hiện
  màu vàng “Chưa xác định”), giải phóng khóa cẩn trọng bằng một lượt đối chiếu lại
  `docker inspect` thực tế ngay sau đó rồi cập nhật trạng thái thật của bản sao.

### 7.3. Chuỗi hậu kiểm sau `start` và `scale`

Đúng theo yêu cầu trong [Tương tác với dịch vụ](TuongTacDichVu.md#ý-nghĩa-các-lệnh-điều-khiển),
lệnh `start`/`scale` **không báo bản sao đã sẵn sàng ngay khi container vừa tạo**. Bộ
điều khiển đẩy các mốc tiến độ theo trình tự:

1. **Tạo / khởi động container** (`process.state = STARTING` → `RUNNING`).
2. **Kiểm tra health nội mạng** (`GET /health` → `200`, `health.state = HEALTHY`).
3. **Xác nhận trên Registry** (xuất hiện trong `GET /services/<service>` → `registry.state = REGISTERED`).
4. **Sẵn sàng định tuyến qua Gateway** (qua ngưỡng `REGISTRY_CACHE_TTL_MS`, mặc định `2000 ms`, và không còn trong danh sách cách ly `QUARANTINE_MS`).

## 8. Mở rộng tùy chọn cho cấu hình mô phỏng và thu thập sự kiện

- **Bật/tắt `ENABLE_FAULTS` và `PAYMENT_PROCESSING_MS` cho Payment:** Các biến này hiện
  được `PaymentApplication` đọc một lần lúc khởi động JVM. Nếu giao diện muốn đổi từ xa,
  bộ điều khiển cần hỗ trợ tạo lại container Payment với env mới (giữ nguyên kết nối
  `DATABASE_URL` tới PostgreSQL) và cảnh báo rõ thao tác này làm khởi động lại bản sao.
- **Thu thập sự kiện có cấu trúc:** Ở giai đoạn đầu, bộ điều khiển có thể đọc luồng
  Docker log (`docker logs -f`) để phân tích sự kiện của `registry-client`, Gateway và
  các dịch vụ. Ở giai đoạn sau (khi muốn đủ 3 bước *Đã nhận → Đang xử lý → Đã có kết
  quả* như [ThongBaoVaTheoDoi.md](ThongBaoVaTheoDoi.md)), các dịch vụ nên xuất log dạng
  JSON một dòng (JSONL) có `eventId`, `orderId`, `requestId`, `step`, `phase`,
  `durationMs` để bộ điều khiển gom trực tiếp mà không cần parse chuỗi tự do.
- **Bảo mật dữ liệu log:** Trước khi trả log hoặc sự kiện ra API `/control/...`, bộ điều
  khiển che các trường nhạy cảm (như `paymentToken` hoặc header xác thực nếu có).
