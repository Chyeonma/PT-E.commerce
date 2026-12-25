# Đọc code người 3 · Order và Payment

Bản đọc theo mã nguồn `Spring Boot 4.2.1` trong thư mục dự án, cập nhật ngày 25/12/2026. [Mở bản có mã nguồn bên cạnh lời giải thích](./doc-code.html). Trong bản Markdown, các liên kết dẫn tới tệp gốc trong dự án. Nếu trình xem không nhảy tới dòng, dùng số dòng ghi trên liên kết.

## Cách học

**Ôn theo đề bài** — Bắt đầu từ bài 1. Đọc bài 6–7 để theo luồng đặt hàng, bài 8–12 để hiểu chống thu trùng và hoàn tiền, rồi xem các tình huống lỗi ở bài 15. Các chương còn lại giúp tra cứu khi cần.

- **Lượt 1** — Đọc bài 1–6 để theo một đơn từ HTTP tới vòng lặp xử lý. Vẽ lại luồng thành công bằng tay.
- **Lượt 2** — Bài 7–12 đi qua giá, giữ hàng, chống lặp, thanh toán và hoàn tiền. Theo dõi đồng thời trạng thái đơn và trạng thái giao dịch.
- **Lượt 3** — Bài 13–16 giải thích các thời hạn, SQL, phục hồi và đăng ký bản sao. Thử đặt câu hỏi điều gì xảy ra nếu một tiến trình dừng sau mỗi bước.
- **Thực hành** — Bài 17–21 hướng dẫn đọc JUnit, test tích hợp, build và đặt breakpoint. Hãy dự đoán kết quả trước khi mở đáp án.

Phạm vi chính gồm 35 tệp Java Order, 26 tệp Java Payment, 22 tệp Java phục vụ kiểm thử và hai schema SQL. Phạm vi được xác định theo phân công mô-đun. Mã của dịch vụ khác chỉ dùng để đối chiếu điểm tích hợp.

## Mục lục

1. [Theo một đơn hàng từ đầu đến cuối](#bai-1)
2. [Spring Boot khởi động hai dịch vụ như thế nào?](#bai-2)
3. [Từ POST /orders đến lệnh tạo đơn](#bai-3)
4. [Dữ liệu đơn hàng thay đổi thế nào?](#bai-4)
5. [Một khóa tạo đơn chỉ dẫn tới một đơn](#bai-5)
6. [Vòng lặp điều phối và dữ liệu qua Gateway](#bai-6)
7. [Lấy giá và giữ trọn giỏ hàng](#bai-7)
8. [Lần theo POST /payments](#bai-8)
9. [Một khóa, nhiều yêu cầu đồng thời](#bai-9)
10. [Ghi sổ, mất phản hồi và phát lại](#bai-10)
11. [Hoàn tiền và hai cách nhìn kết quả](#bai-11)
12. [Nhận kết quả Payment và xử lý bù](#bai-12)
13. [Ba loại thời hạn và quyền xử lý đơn](#bai-13)
14. [SQL của Order và bộ đối soát](#bai-14)
15. [Đọc đúng phản hồi và lần theo sự cố](#bai-15)
16. [Khởi động, đăng ký và theo dõi](#bai-16)
17. [Đọc JUnit của Order](#bai-17)
18. [Xử lý đồng thời, kho dữ liệu và Payment](#bai-18)
19. [Nối Java và Node.js qua Gateway](#bai-19)
20. [Build, chạy và chọn đúng bài kiểm tra](#bai-20)
21. [Tự gỡ lỗi một đơn từ đầu đến cuối](#bai-21)

---

<a id="bai-1"></a>

## 1. Theo một đơn hàng từ đầu đến cuối

Khách c1 mua 2 sản phẩm P1, mỗi sản phẩm 150.000 đ. Hãy theo dõi ba việc riêng biệt. Ai quyết định bước kế tiếp? Kho đã bán hàng chưa? Sổ cái đã ghi mấy lần thu tiền?

### 1.1 · Đọc kết quả trước

[Kiểm thử tích hợp · order-payment.test.js · dòng 254–268](../../tests/order-payment.test.js#L254-L268)

Trong `tests/order-payment.test.js`, đọc từ `post()` đến từng `assert`. Đơn mới có HTTP 201, tổng 300.000 đ và sáu mốc trạng thái. Tồn kho P1 giảm từ 10 xuống 8. Câu kiểm tra `charges(...)` đếm đúng một dòng thu tiền. Đây là điều mà các lớp Java bên dưới phải cùng thực hiện.

### 1.2 · Tìm nơi ra quyết định

[Order · Main · OrderWorkflow.java · dòng 35–46](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L35-L46)

Đọc `switch (order.state)`. Mỗi nhánh nhận trạng thái hiện tại và chạy đúng một bước. `CREATED` gọi lấy giá. `PRICED` gọi giữ hàng. `RESERVED` kiểm tra thời gian. `PAYMENT_PENDING` gọi thu tiền. `PAID` xác nhận kho. Nhánh `REFUND_PENDING` dùng khi cần hoàn tiền.

### 1.3 · Tìm nơi lặp và lưu

[Order · Main · OrderOrchestrator.java · dòng 66–94](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java#L66-L94)

`drive()` gọi `nextStep()` trong vòng `while`. Sau mỗi bước, nó lưu đơn. `CONTINUE` cho phép chạy tiếp, `WAIT` dừng lượt này để thử lại sau. Lưu sau từng bước giúp một tiến trình khác biết phải bắt đầu lại ở đâu.

### 1.4 · Tìm nơi xử lý tiền

[Payment · Main · PaymentService.java · dòng 40–64](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java#L40-L64)

`charge()` nhận khóa, kiểm tra nội dung và xin quyền xử lý. Nếu đã có kết quả, nó có thể trả ngay. Chỉ nhánh giành được quyền mới đi tới `processor.charge()` và `store.completeCharge()`. Hãy nhớ thứ tự hai lời gọi cuối.

### 1.5 · Đối chiếu phần được giao

[Tài liệu · DeTai.md · dòng 60–73](../../docs/chu%20de/DeTai.md#L60-L73)

Hai dịch vụ Java của người 3 là Order và Payment. Người 1 cung cấp Registry và Gateway. Người 2 cung cấp Pricing và Inventory. Những file của nhóm được đưa vào ở điểm kết nối để bạn thấy dữ liệu đi qua ranh giới giữa các dịch vụ.

**Tự kiểm tra** — Tại sao đơn đã PAID vẫn chưa thể giao hàng?

<details>
<summary>Xem đáp án</summary>

PAID mới cho biết Payment đã trả kết quả thu tiền hợp lệ. Order còn phải yêu cầu Inventory xác nhận giữ hàng. Nếu giữ hàng đã hết hạn, đơn có thể chuyển sang hoàn tiền.

</details>

---

<a id="bai-2"></a>

## 2. Spring Boot khởi động hai dịch vụ như thế nào?

Đọc `main()` để biết cách chạy ứng dụng, rồi chuyển sang controller và luồng nghiệp vụ. Cả hai dự án dùng Java 21, Spring Boot 4.2.1 và Tomcat nhúng. Các gói `api`, `application`, `domain`, `infrastructure` và `config` chia công việc theo trách nhiệm.

### 2.1 · Điểm bắt đầu của Order

[Order · Main · OrderApplication.java · dòng 1–15](../../services/order/src/main/java/vn/ptecommerce/order/OrderApplication.java#L1-L15)

`SpringApplication.run` đọc cấu hình, tạo các thành phần và khởi động Tomcat. `@SpringBootApplication` cho phép tìm controller, service và cấu hình trong các package con. `@EnableScheduling` bật lịch đối soát đơn cùng heartbeat đăng ký. `StorageConfiguration` tự chọn kho theo `DATABASE_URL`.

### 2.2 · interface là danh sách thao tác cần dùng

[Order · Main · OrderClients.java · dòng 6–21](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderClients.java#L6-L21)

`OrderClients` mô tả sáu lời gọi. Ví dụ, `ServiceResponse<Price>` nghĩa là phản hồi có phần thân kiểu `Price`. Kiểu nằm giữa dấu ngoặc nhọn thay đổi theo từng dịch vụ. `GatewayOrderClients` thực hiện HTTP. `FakeOrderClients` cung cấp kết quả do bài test chỉ định.

### 2.3 · record gom các trường dữ liệu

[Order · Main · OrderItem.java · dòng 1–7](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderItem.java#L1-L7)

`OrderItem(String sku, long quantity, Long unitPrice)` sinh sẵn các hàm `sku()`, `quantity()`, `unitPrice()`. Kiểu `Long` có thể nhận `null` khi chưa biết giá. Hàm khởi tạo hai đối số dùng `this(...)` để gọi hàm có đủ ba đối số.

### 2.4 · Đọc lambda như một lời gọi để dành

[Order · Main · OrderWorkflow.java · dòng 48–66](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L48-L66)

`() -> clients.getPrice(...)` truyền cho `retry` cách thực hiện lời gọi. Mỗi lần `retry` chạy `action.execute()`, hệ thống gửi một yêu cầu mới. `return` trong các nhánh lỗi kết thúc bước hiện tại.

### 2.5 · Một ứng dụng Spring Boot độc lập

[Payment · Main · PaymentApplication.java · dòng 1–15](../../services/payment/src/main/java/vn/ptecommerce/payment/PaymentApplication.java#L1-L15)

Payment có hàm `main` và JAR riêng. Order gọi Payment qua Gateway. Hai ứng dụng có thể cùng dùng tên lớp `ApiAdvice` vì mỗi ứng dụng có package và tiến trình riêng. Ở Payment, `@EnableScheduling` phục vụ heartbeat của Registry.

### 2.6 · Ai tạo bộ điều phối?

[Order · Main · OrderOrchestrator.java · dòng 15–40](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java#L15-L40)

`@Service` cho Spring biết cần tạo bộ điều phối. Spring gọi constructor có `@Autowired` và truyền kho, client, cấu hình, mã bản sao, đồng hồ và hàm phát sự kiện. Constructor ngắn giúp bài kiểm thử bỏ qua việc phát sự kiện. Trong cả hai trường hợp, bộ điều phối tự tạo `OrderWorkflow`.

### 2.7 · Đối tượng hỗ trợ từ cấu hình

[Order · Main · OrderConfiguration.java · dòng 16–42](../../services/order/src/main/java/vn/ptecommerce/order/config/OrderConfiguration.java#L16-L42)

Mỗi hàm `@Bean` cung cấp một đối tượng để Spring truyền cho lớp cần dùng. Đọc `gatewayOrderClients` trước. Bộ lập lịch có hai luồng để một lượt phục hồi đơn chậm vẫn cho phép gửi heartbeat.

**Tự kiểm tra** — Muốn kiểm thử quy tắc tính tiền mà không bật HTTP thì thay cái gì?

<details>
<summary>Xem đáp án</summary>

Khởi tạo lớp nghiệp vụ với các interface giả lập hoặc kho bộ nhớ. Xem cách OrderOrchestratorTest thay OrderClients và PaymentServiceTest truyền một PaymentProcessor bằng lambda.

</details>

---

<a id="bai-3"></a>

## 3. Từ POST /orders đến lệnh tạo đơn

Dùng khóa ví dụ mua-001. Nội dung yêu cầu gồm customerId, items và payment. Client gửi số lượng, còn Order lấy giá từ Pricing.

### 3.1 · Đọc mẫu yêu cầu và phản hồi

[Tài liệu · HopDongAPI.md · dòng 182–212](../../docs/HopDongAPI.md#L182-L212)

Ví dụ trong hợp đồng dùng `P1 × 2` và `tok_ok`. Client tạo `Idempotency-Key` trước lần gửi đầu tiên. Mỗi lần mua mới có khóa riêng. Nếu mất phản hồi phải dùng lại cùng khóa và nội dung. Đây là tài liệu dự thảo, nên khi cần xác định hành vi hãy đối chiếu mã chạy.

### 3.2 · Định tuyến bằng Spring MVC

[Order · Main · OrderController.java · dòng 15–33](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java#L15-L33)

`@RestController` cho phép Spring chuyển kết quả thành JSON. `GET /health` trả mã bản sao. Với `GET /orders/{orderId}`, Spring lấy mã đơn từ đường dẫn và chuyển cho `orchestrator.get()`.

### 3.3 · Từ HTTP tới lệnh tạo đơn

[Order · Main · OrderController.java · dòng 35–49](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java#L35-L49)

`@PostMapping` chọn tuyến. `@RequestHeader` lấy khóa chống lặp. `@Valid @RequestBody` yêu cầu Spring đọc và kiểm tra JSON trước khi vào hàm. Sau khi kiểm tra khóa trống, controller chuyển `body.toCommand()` và khóa cho `create()`.

### 3.4 · Giới hạn nội dung yêu cầu

[Order · Main · ApiAdvice.java · dòng 31–63](../../services/order/src/main/java/vn/ptecommerce/order/api/ApiAdvice.java#L31-L63)

`@RestControllerAdvice` áp dụng chung cho các controller. `identify` ghi `X-Instance-Id`. Khi đọc yêu cầu tạo đơn, `beforeBodyRead` đọc tối đa 1 MiB cộng một byte để nhận biết trường hợp vượt giới hạn.

### 3.5 · Phân biệt lỗi đầu vào và lỗi nghiệp vụ

[Order · Main · ApiAdvice.java · dòng 65–115](../../services/order/src/main/java/vn/ptecommerce/order/api/ApiAdvice.java#L65-L115)

Đọc từng `@ExceptionHandler`. Thiếu khóa hoặc JSON sai trả 400. Nội dung quá lớn trả 413. Khóa cũ kèm dữ liệu khác trả 422. Hàm `error` thêm mã lỗi, thông báo, `requestId` và mã bản sao.

### 3.6 · Chuyển dữ liệu đã kiểm tra sang lệnh

[Order · Main · CreateOrderRequest.java · dòng 14–33](../../services/order/src/main/java/vn/ptecommerce/order/api/CreateOrderRequest.java#L14-L33)

Danh sách có từ 1 đến 50 dòng. Mỗi dòng phải có SKU và số lượng. `BigDecimal.longValueExact()` từ chối số có phần lẻ hoặc vượt phạm vi long thay vì làm tròn. `toCommand()` tạo lệnh để lớp nghiệp vụ kiểm tra tiếp.

### 3.7 · Kiểm tra quy tắc nghiệp vụ

[Order · Main · CreateOrderCommand.java · dòng 12–38](../../services/order/src/main/java/vn/ptecommerce/order/application/CreateOrderCommand.java#L12-L38)

Yêu cầu khách hàng, 1–50 dòng, SKU khác rỗng và không trùng, số lượng dương trong miền an toàn, token khác null. `HashSet.add` trả false nếu SKU đã xuất hiện. `List.copyOf` chụp danh sách đầu vào. Token rỗng và token null là hai trường hợp khác nhau trong code này.

### 3.8 · Chuẩn hóa kiểu thanh toán

[Order · Main · PaymentMethod.java · dòng 1–9](../../services/order/src/main/java/vn/ptecommerce/order/domain/PaymentMethod.java#L1-L9)

Nếu `type` thiếu hoặc rỗng, constructor của record gán `card`. Giá trị này đi vào dấu vân tay của đơn. Bản thân token được giữ trong dữ liệu nội bộ để có thể thử lại.

### 3.9 · Vì sao chuỗi “2” không phải số lượng 2?

[Order · Main · Json.java · dòng 12–35](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/json/Json.java#L12-L35)

Spring MVC dùng `JsonMapper` do `@Bean` cung cấp. Cấu hình chặn tự đổi kiểu và từ chối phần JSON thừa. Khi số đã đúng kiểu, `CreateOrderRequest` và `CreateOrderCommand` kiểm tra tiếp giá trị.

**Tự kiểm tra** — Gửi lại khóa mua-001 cùng giỏ hàng sau khi đơn hoàn tất sẽ nhận gì?

<details>
<summary>Xem đáp án</summary>

Order trả HTTP 200, mã đơn cũ và header Idempotent-Replayed bằng true. Nếu đơn còn dở, Order trả 202 và trạng thái hiện tại.

</details>

---

<a id="bai-4"></a>

## 4. Dữ liệu đơn hàng thay đổi thế nào?

Hãy tưởng tượng tạm dừng trình gỡ lỗi sau mỗi bước. Cùng một orderId sẽ có thêm giá, mã giữ hàng, mã giao dịch và các mốc lịch sử.

### 4.1 · CREATED · tạo một bản ghi mới

[Order · Main · Order.java · dòng 9–41](../../services/order/src/main/java/vn/ptecommerce/order/domain/Order.java#L9-L41)

`Order.create()` sinh `ord_` kèm 16 ký tự hex, lưu khách hàng, khóa, dấu vân tay và giỏ. `payment` đã chứa phương thức, còn `paymentId` và `status` là null. Đơn ghi mục lịch sử đầu tiên và hai mốc thời gian ban đầu bằng nhau.

### 4.2 · Giới hạn chuyển trạng thái

[Order · Main · OrderState.java · dòng 3–21](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderState.java#L3-L21)

Đọc `canMoveTo()` theo chiều từ trạng thái cũ sang trạng thái mới. `FAILED` có thể xuất hiện trước khi thu thành công. Từ `PAID` chỉ được sang `COMPLETED` hoặc `REFUND_PENDING`. Ba trạng thái kết thúc là `COMPLETED`, `FAILED` và `REFUNDED`.

### 4.3 · Tách bản sao, chuyển bước hoặc chờ

[Order · Main · Order.java · dòng 43–89](../../services/order/src/main/java/vn/ptecommerce/order/domain/Order.java#L43-L89)

`copy()` sao danh sách items và history để sửa trên bản làm việc. Các phần tử record được dùng lại. `moveTo()` kiểm tra chuyển tiếp, xóa lastError và nối lịch sử. `waitForRetry()` chỉ cập nhật lastError và thời gian. `assertSameRequest()` so nội dung khi gửi lại.

### 4.4 · Mỗi dòng lịch sử ghi gì?

[Order · Main · OrderHistory.java · dòng 1–3](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderHistory.java#L1-L3)

`at` là thời điểm, `state` là trạng thái mới và `note` là ghi chú tùy chọn. Một lần thử lại chưa đổi trạng thái có thể chỉ hiện ở `lastError`. Không thể đếm số lần gọi HTTP bằng số dòng history.

### 4.5 · RESERVED · lưu bằng chứng giữ hàng

[Order · Main · Reservation.java · dòng 1–3](../../services/order/src/main/java/vn/ptecommerce/order/domain/Reservation.java#L1-L3)

Order chỉ giữ `reservationId` và `expiresAt`. Chi tiết tồn và quyền xác nhận thuộc Inventory. `expiresAt` còn được dùng làm hạn nhận thanh toán mới.

### 4.6 · PAID · lưu liên kết thanh toán

[Order · Main · OrderPayment.java · dòng 1–3](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderPayment.java#L1-L3)

`OrderPayment` gói phương thức, mã payment và trạng thái phía Payment. Order có thể ở `PAID` trong khi Payment có `SUCCEEDED`. Cùng lúc đó kho có thể chưa xác nhận.

### 4.7 · Lọc dữ liệu trước khi trả về

[Order · Main · OrderResponse.java · dòng 10–24](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderResponse.java#L10-L24)

`from()` tạo `PublicPayment` chỉ có loại, mã và trạng thái. Token, clientKey và requestHash không xuất hiện trong JSON công khai. Bản lưu nội bộ của Order vẫn chứa phương thức và token demo.

**Tự kiểm tra** — Khi mạng lỗi ba lần liên tiếp, history có tăng thêm ba dòng không?

<details>
<summary>Xem đáp án</summary>

Không. History tăng khi moveTo đổi trạng thái. Nếu chưa rõ kết quả, waitForRetry ghi lastError và giữ nguyên bước.

</details>

---

<a id="bai-5"></a>

## 5. Một khóa tạo đơn chỉ dẫn tới một đơn

Với cùng giỏ P1 × 2, gửi hai lần mua-001 phải nhận cùng orderId. Nếu lần thứ hai đổi số lượng sang 3 thì hệ thống trả lỗi 422.

### 5.1 · Đọc kỹ nhánh trả về sớm

[Order · Main · OrderOrchestrator.java · dòng 42–64](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java#L42-L64)

`create()` tính hash rồi dựng một đơn ứng viên. `store.create` quyết định đơn có thực sự mới không. Khi `created.created()` là false, phương thức trả đơn đã lưu và `replayed=true`. Nó không gọi `drive()` lần nữa. `get()` chỉ tra cứu, thiếu đơn thì báo lỗi.

### 5.2 · Nhận diện nội dung tạo đơn

[Order · Main · OrderFingerprint.java · dòng 13–37](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderFingerprint.java#L13-L37)

Chuẩn hóa customerId, từng cặp sku và quantity theo thứ tự giỏ, loại thanh toán và token rồi băm SHA-256. Giá, mã đơn và thời gian do server tạo không tham gia. Đổi thứ tự dòng có thể làm hash thay đổi dù tổng tiền bằng nhau.

### 5.3 · Vì sao có hẳn hàm quote?

[Order · Main · OrderFingerprint.java · dòng 40–66](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderFingerprint.java#L40-L66)

Dữ liệu cũ do Node.js sinh bằng JSON.stringify. Các ký tự như dấu nháy, xuống dòng hoặc cặp surrogate phải được biểu diễn nhất quán để cùng dữ liệu cũ vẫn cho cùng hash. Nếu đơn cũ thiếu hash, `Order.assertSameRequest` tính lại từ dữ liệu đã lưu.

### 5.4 · Đọc hợp đồng của kho đơn

[Order · Main · OrderStore.java · dòng 5–24](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderStore.java#L5-L24)

`CreatedOrder` gồm đơn, cờ tạo mới và token xử lý. `ClaimedOrder` dùng khi tiếp quản. `save`, `renewLease` và `release` đều cần token. `claimNext` còn nhận tuổi tối thiểu và tập ID đã xét trong lượt quét.

### 5.5 · Theo dõi bằng HashMap trước

[Order · Main · MemoryOrderStore.java · dòng 35–63](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStore.java#L35-L63)

`clientKeys` ánh xạ khóa sang mã đơn. `orders` ánh xạ mã sang dữ liệu. Các hàm `synchronized` tuần tự hóa thao tác trên cùng đối tượng kho. Trả về bản sao bảo vệ dữ liệu gốc. Hai tiến trình Java riêng không chia sẻ hai Map này.

### 5.6 · Chống trùng giữa các tiến trình

[Order · Main · OrderQueries.java · dòng 6–14](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/OrderQueries.java#L6-L14)

Trong PostgreSQL, `INSERT ... ON CONFLICT (client_key) DO NOTHING RETURNING data` chỉ trả hàng khi vừa chèn. Nếu không có hàng trả về, code đọc lại theo client_key và so nội dung. Ràng buộc UNIQUE nằm trong bảng dùng chung.

### 5.7 · Phân loại lý do từ chối

[Order · Main · OrderException.java · dòng 3–18](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderException.java#L3-L18)

Lớp này giữ mã lỗi và thông điệp. API đổi `IDEMPOTENCY_KEY_MISMATCH` thành 422 và `NOT_FOUND` thành 404. `INVALID_TOTAL_AMOUNT` được bước tính giá bắt và chuyển thành lý do đơn thất bại.

**Tự kiểm tra** — Hai lần gửi với cùng nội dung nhưng khác khóa thì sao?

<details>
<summary>Xem đáp án</summary>

Tạo hai đơn riêng. Dấu vân tay dùng để xác nhận yêu cầu đi kèm một khóa. Nó không tự gộp mọi giỏ hàng giống nhau.

</details>

---

<a id="bai-6"></a>

## 6. Vòng lặp điều phối và dữ liệu qua Gateway

Khi đọc vòng lặp, hãy ghi lại bộ ba state trước bước, kết quả CONTINUE hoặc WAIT, state sau bước. Đây là cách tìm đúng vị trí của một lỗi.

### 6.1 · Mỗi lượt điều phối làm gì?

[Order · Main · OrderOrchestrator.java · dòng 66–94](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java#L66-L94)

`drive` sao chép đơn, duy trì quyền xử lý rồi gọi `workflow.nextStep()`. Sau mỗi bước, `store.save()` chỉ chấp nhận token còn hiệu lực. `WAIT` dừng vòng lặp. Khi mất quyền, phương thức đọc lại đơn đã lưu. Khối `try` tự đóng `OrderLease` và `finally` giải phóng quyền theo token.

### 6.2 · Bốn hàm phụ cần nhớ

[Order · Main · OrderWorkflow.java · dòng 242–272](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L242-L272)

`move` đổi trạng thái và trả CONTINUE. `fail` gán failureReason rồi chuyển FAILED. `pause` giữ nguyên trạng thái và trả WAIT. `retry` kiểm tra lease mỗi lần gọi, tối đa mặc định 3 lần với khoảng nghỉ 200 rồi 400 ms nếu lỗi tạm thời.

### 6.3 · Bốn trường của một phản hồi

[Order · Main · ServiceResponse.java · dòng 3–17](../../services/order/src/main/java/vn/ptecommerce/order/application/ServiceResponse.java#L3-L17)

`statusCode` và `errorCode` mô tả kết quả HTTP, `body` là dữ liệu đã đọc, `retryable` là cờ cho phép thử lại. `isSuccessful` chỉ nhận 200 hoặc 201. Mã 0 biểu diễn lỗi mạng trong adapter.

### 6.4 · Đọc sáu lời gọi bên ngoài

[Order · Main · GatewayOrderClients.java · dòng 40–82](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java#L40-L82)

Lấy giá dùng GET. Năm thao tác ghi dùng khóa ghép từ orderId với `:reserve`, `:confirm`, `:release`, `:pay` hoặc `:refund`. Giỏ gửi sang Inventory gồm SKU và số lượng. Charge mang tổng tiền, tiền tệ, phương thức và hạn giữ hàng.

### 6.5 · Gọi HTTP qua RestClient

[Order · Main · GatewayOrderClients.java · dòng 84–103](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java#L84-L103)

`request()` đặt `X-Order-Id` để theo dõi và thêm `Idempotency-Key` cho thao tác cần thử lại. `exchange()` cho phép đọc cả phản hồi lỗi như 402, 409 và 422. Nếu mất kết nối, kết quả có mã nội bộ 0 và cờ cho phép thử lại.

### 6.6 · Đọc kết quả một cách thận trọng

[Order · Main · GatewayOrderClients.java · dòng 106–159](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java#L106-L159)

Với 402, thông tin thanh toán nằm trong trường con `payment`. Lỗi 5xx, 408, 429 và 409 kèm `idempotency_in_progress` được đánh dấu thử lại. `readResult` kiểm tra số tiền và đơn giá chính xác. Thành công HTTP với dữ liệu hỏng có thể tạo `body=null`.

### 6.7 · Phân biệt hai nơi thử lại

[Dịch vụ liên quan · gateway.js · dòng 226–276](../../services/gateway/gateway.js#L226-L276)

Gateway của người 1 có thể chuyển POST có khóa sang bản sao khác khi lỗi kết nối. Sau khi nhận kết quả từ Gateway, `OrderWorkflow.retry` vẫn có thể gọi lại. Mọi lượt của cùng thao tác dùng chung khóa, kể cả khi sang bản sao khác.

**Tự kiểm tra** — Hết ba lần thử mà Payment vẫn trả 503 thì đơn đi đâu?

<details>
<summary>Xem đáp án</summary>

pay gọi pause, drive lưu PAYMENT_PENDING và kết thúc lượt hiện tại. Order trả 202. Bộ đối soát có thể nhận đơn trong lượt sau.

</details>

---

<a id="bai-7"></a>

## 7. Lấy giá và giữ trọn giỏ hàng

Hãy tính thử với P1 × 2 và P2 × 3. Giá kiểm thử là 150.000 đ và 50.000 đ. Tổng kỳ vọng là 450.000 đ. Cả giỏ cần được giữ trong cùng một thao tác.

### 7.1 · CREATED → PRICED

[Order · Main · OrderWorkflow.java · dòng 48–82](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L48-L82)

`price()` gọi Pricing tuần tự cho từng SKU. Lỗi tạm thời khiến đơn chờ ở CREATED. Không tìm thấy SKU dẫn tới `unknown_product`. Giá phải dương, mã tiền gồm ba chữ in hoa và cả giỏ cùng loại tiền. Chỉ sau khi tính được tổng hợp lệ, danh sách mới thay danh sách cũ.

### 7.2 · Phòng sai số và tràn số

[Order · Main · OrderAmounts.java · dòng 5–41](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderAmounts.java#L5-L41)

Mỗi dòng dùng `Math.multiplyExact`, cả giỏ dùng `Math.addExact`. Dù Java long còn chứa được, tổng vượt 9.007.199.254.740.991 vẫn bị loại để tương thích miền số nguyên an toàn của JavaScript. Khi lỗi, đơn dừng trước lúc giữ hàng.

### 7.3 · Điểm nối với Pricing

[Dịch vụ liên quan · pricing.js · dòng 145–156](../../services/pricing/pricing.js#L145-L156)

Đây là dịch vụ của người 2. URL chứa SKU đã mã hóa. Order lấy `unitPrice` và `currency` của từng dòng rồi tự tính tổng. Người dùng không thể tự gửi đơn giá vào lệnh tạo đơn để thay giá chốt.

### 7.4 · PRICED → RESERVED

[Order · Main · OrderWorkflow.java · dòng 84–111](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L84-L111)

`reserve` gửi cả giỏ. Hết hàng trả `409 out_of_stock` và Order thất bại. Với phản hồi thành công, Order cần reservationId, đúng orderId, expiresAt đọc được. Thiếu những dữ liệu đó thì tạm dừng để thử lại. Bước này không kiểm tra trực tiếp trường status của reservation.

### 7.5 · Ai bảo đảm không giữ một phần?

[Dịch vụ liên quan · inventory.js · dòng 275–323](../../services/inventory/inventory.js#L275-L323)

`InventoryStore.reserveItems` ở dịch vụ của người 2 kiểm tra từng mặt hàng trước khi ghi bản giữ cả giỏ. Hãy tìm đoạn kiểm tra khóa cũ và nhánh thiếu hàng. Order chỉ chuyển sang RESERVED khi nhận được bản giữ hợp lệ.

### 7.6 · RESERVED → PAYMENT_PENDING

[Order · Main · OrderWorkflow.java · dòng 113–123](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L113-L123)

So sánh expiresAt với thời điểm hiện tại cộng biên an toàn. Nếu không còn đủ thời gian, Order nhả hàng và ghi `reservation_expired`. Nếu còn đủ thì lưu PAYMENT_PENDING trước khi gửi charge. Trạng thái này có thể xuất hiện ngay cả khi Payment chưa nhận request.

### 7.7 · Kiểm chứng giỏ nhiều SKU

[Kiểm thử tích hợp · order-payment.test.js · dòng 287–305](../../tests/order-payment.test.js#L287-L305)

Bài đầu kiểm tra cả số lượng P1, P2 còn lại và đúng một charge. Bài sau cố mua vượt kho P3. P1 vẫn đủ 10, không có reservation và không có charge. Đọc hai test cùng nhau để hiểu tính toàn vẹn của giỏ.

**Tự kiểm tra** — Nếu Pricing trả lỗi tạm thời ở SKU thứ hai, giá SKU đầu có được lưu riêng không?

<details>
<summary>Xem đáp án</summary>

Không. pricedItems chỉ là biến cục bộ đến khi tất cả dòng hợp lệ. Lần kế tiếp ở CREATED, phương thức sẽ lấy lại giá từ đầu.

</details>

---

<a id="bai-8"></a>

## 8. Lần theo POST /payments

Chẳng hạn orderId là ord_A. Order gửi khóa ord_A:pay, amount bằng 300000, currency là VND và chargeBefore bằng thời hạn giữ hàng. Khóa này khác khóa mua-001 của khách.

### 8.1 · Điểm rời Order

[Order · Main · GatewayOrderClients.java · dòng 70–76](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java#L70-L76)

`charge` lấy amount từ tổng đã chốt và method từ đơn. `refund` dùng paymentId trong đường dẫn. Hai lệnh dùng hai khóa riêng. Đến đây, hãy đổi sang package `vn.ptecommerce.payment`.

### 8.2 · Điểm vào Payment

[Payment · Main · PaymentController.java · dòng 34–53](../../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java#L34-L53)

`POST /payments` nhận khóa trong header và dữ liệu thanh toán trong body. `service.charge()` quyết định kết quả. Controller trả 201 nếu thành công, 402 nếu thẻ bị từ chối và thêm `Idempotent-Replayed` khi phát lại. Nhánh `dropResponse` dùng cho bài thử mất phản hồi.

### 8.3 · Từ JSON sang ChargeCommand

[Payment · Main · ChargeRequest.java · dòng 12–24](../../services/payment/src/main/java/vn/ptecommerce/payment/api/ChargeRequest.java#L12-L24)

`@NotEmpty` và `@NotNull` kiểm tra trường bắt buộc. `longValueExact()` giữ nguyên giá trị tiền nguyên. `Instant.parse` đọc hạn `chargeBefore` nếu có. Thời hạn sai hoặc số tiền lẻ dẫn tới HTTP 400.

### 8.4 · Kiểm tra dữ liệu tài chính

[Payment · Main · ChargeCommand.java · dòng 7–29](../../services/payment/src/main/java/vn/ptecommerce/payment/application/ChargeCommand.java#L7-L29)

orderId không được thiếu hoặc rỗng, amount phải là số nguyên dương an toàn, currency gồm ba chữ in hoa, method và token phải khác null. Constructor bốn tham số giữ tương thích với lời gọi không truyền hạn. Order hiện truyền hạn.

### 8.5 · Hai lớp PaymentMethod độc lập

[Payment · Main · PaymentMethod.java · dòng 1–9](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentMethod.java#L1-L9)

Payment tự mặc định loại thẻ thành `card`. Order có record cùng tên ở package khác. Hai dịch vụ thống nhất tên trường trong JSON và không cần chia sẻ cùng một file Java.

### 8.6 · Chia sẻ quy tắc đọc JSON trong Payment

[Payment · Main · Json.java · dòng 12–35](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/json/Json.java#L12-L35)

Spring lấy `JsonMapper` từ bean của Payment. Chuỗi “300000” bị từ chối vì trường amount cần một số. `Json.write` cũng dùng mapper này khi mã Java cần tạo JSON.

### 8.7 · Cùng khóa phải cùng nội dung

[Payment · Main · PaymentFingerprint.java · dòng 12–26](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentFingerprint.java#L12-L26)

Hash dùng amount, currency, token, loại phương thức và orderId. `chargeBefore` điều khiển việc nhận khóa mới, được loại khỏi hash để có thể xử lý lại giao dịch cũ. Hàm `quote` bên dưới duy trì cách biểu diễn JSON của phiên bản Node.js.

**Tự kiểm tra** — Nếu gửi lại ord_A:pay nhưng đổi số tiền từ 300.000 đ xuống 1 đ thì sao?

<details>
<summary>Xem đáp án</summary>

Khi khóa đã tồn tại, Payment so hash với dữ liệu gốc. Nó từ chối bằng 422 idempotency_key_mismatch và không thu thêm tiền.

</details>

---

<a id="bai-9"></a>

## 9. Một khóa, nhiều yêu cầu đồng thời

Hãy đặt hai bản sao A và B vào cùng một thời điểm. Cả hai nhận cùng khóa. Xem ai được gọi bộ xử lý và ai phải trả kết quả đã lưu.

### 9.1 · Ba kết quả khi xin quyền

[Payment · Main · PaymentService.java · dòng 40–64](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java#L40-L64)

`claim.payment()==null` nghĩa là không nhận giao dịch mới do hết hạn. Nếu `acquired` là false, service đi vào `replayOrReject`. Nếu true, nó gọi processor, ghi kết quả và phát sự kiện. `ChargeResult` tách ba thông tin payment, replayed và dropResponse.

### 9.2 · Tên gọi có kiểu cụ thể

[Payment · Main · PaymentStore.java · dòng 7–47](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStore.java#L7-L47)

`NewPayment` chứa khóa, hash, mã ứng viên, thông tin số tiền, owner, thời hạn xử lý và hạn tiếp nhận. `ClaimResult` ghép bản ghi với cờ được xử lý. `RefundResult.changed` cho biết có thực sự chuyển trạng thái hoàn tiền hay chỉ đọc lại.

### 9.3 · Đọc bản dễ hình dung trước

[Payment · Main · MemoryPaymentStore.java · dòng 20–47](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStore.java#L20-L47)

Trong một đối tượng kho, `synchronized` chỉ cho từng luồng vào đoạn quyết định. Chưa thấy khóa thì kiểm tra hạn và tạo PROCESSING. Nếu đã có giao dịch dở dang, chỉ cùng hash và lease hết hạn mới được tiếp quản. `byKey` và `byId` trỏ tới cùng bản ghi mới nhất.

### 9.4 · Cùng khóa thì replica nào xử lý?

[Payment · Main · PostgresPaymentStore.java · dòng 42–59](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L42-L59)

`claimPayment` thử tạo giao dịch mới, sau đó thử tiếp quản giao dịch dang dở. Nếu cả hai không thành công, kho đọc theo khóa. Bản ghi có sẵn dùng để trả lại kết quả hoặc báo lỗi. Nếu không có bản ghi vì quá hạn thì Payment trả 409 payment_window_expired.

### 9.5 · Đọc hai lệnh bảo vệ khóa

[Payment · Main · PaymentQueries.java · dòng 6–25](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java#L6-L25)

`INSERT_PAYMENT` chỉ tạo giao dịch trước hạn và dùng `ON CONFLICT` để chỉ một bản sao thắng. `TAKE_OVER` yêu cầu cùng khóa, cùng hash, trạng thái PROCESSING và lease đã hết. Vì vậy một lần thử lại không tự sinh paymentId mới.

### 9.6 · Ba nhánh của replayOrReject

[Payment · Main · PaymentService.java · dòng 93–103](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java#L93-L103)

Khác nội dung → 422. Đang xử lý → 409 kèm paymentId. Đã xong → trả kết quả ban đầu với `replayed=true`. Mỗi request có thể sinh paymentId ứng viên mới, nhưng `completeCharge` dùng mã do kho trả về, nên tiếp quản vẫn dùng mã cũ.

### 9.7 · Lỗi nghiệp vụ chứa ngữ cảnh

[Payment · Main · PaymentException.java · dòng 5–39](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentException.java#L5-L39)

`inProgress` mang mã giao dịch cho bên gọi. `notRefundable` mang cả bản ghi để biết lý do không thể hoàn. Lớp nghiệp vụ chỉ định loại lỗi. `ApiAdvice.paymentError()` chọn mã HTTP và thêm header khi cần.

### 9.8 · Từ PaymentException sang HTTP

[Payment · Main · ApiAdvice.java · dòng 65–96](../../services/payment/src/main/java/vn/ptecommerce/payment/api/ApiAdvice.java#L65-L96)

Cùng khóa nhưng khác nội dung trả 422. Giao dịch đang xử lý trả 409 kèm `Retry-After: 1`. Quá hạn nhận thanh toán mới cũng trả 409 nhưng mã là `payment_window_expired`. Khi thẻ bị từ chối, `PaymentController` trực tiếp trả 402.

### 9.9 · Đọc bằng chứng cạnh tranh

[Kiểm thử tích hợp · order-payment.test.js · dòng 124–147](../../tests/order-payment.test.js#L124-L147)

Hai yêu cầu tuần tự đi qua hai bản sao trả cùng paymentId. Bài kế tiếp gửi 10 yêu cầu cùng lúc với độ trễ 200 ms. Trong bài test này có một 201 ban đầu và các 409 khi đang bận. Gửi muộn hơn có thể nhận 201 phát lại. Đếm charge mới xác định có thu trùng hay không.

**Tự kiểm tra** — UNIQUE có đặt trên order_id không?

<details>
<summary>Xem đáp án</summary>

Không. Nó đặt trên idempotency_key. Nếu tự gọi API Payment với hai khóa khác nhau cho cùng orderId thì có thể phát sinh hai giao dịch. Order tránh điều đó bằng cách luôn dùng orderId:pay.

</details>

---

<a id="bai-10"></a>

## 10. Ghi sổ, mất phản hồi và phát lại

Tách ba thời điểm. Bộ mô phỏng trả kết quả, kho ghi kết quả, cuối cùng HTTP mới gửi phản hồi. Đứt mạng ở thời điểm cuối vẫn có thể đồng nghĩa tiền đã được ghi nhận.

### 10.1 · Hợp đồng của bộ xử lý

[Payment · Main · PaymentProcessor.java · dòng 3–9](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentProcessor.java#L3-L9)

Interface có một hàm `charge(PaymentMethod)`. Kết quả có `succeeded`, `failureCode` và `dropResponse`. Không có kết nối ngân hàng hoặc truyền khóa sang nhà cung cấp bên ngoài trong interface này.

### 10.2 · Đọc các token demo

[Payment · Main · SimulatedPaymentProcessor.java · dòng 17–30](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/processor/SimulatedPaymentProcessor.java#L17-L30)

`tok_declined` và `tok_insufficient` tạo hai mã từ chối. Các token còn lại mặc định thành công. `tok_lost_response` chỉ bật cờ bỏ phản hồi khi `ENABLE_FAULTS=1`. `processingDelayMs` cho phép tạo khoảng thời gian để các request chồng lên nhau.

### 10.3 · Hai ràng buộc cho hai mục đích

[Payment · Main · payment-schema.sql · dòng 2–25](../../services/payment/src/main/resources/payment-schema.sql#L2-L25)

Bảng payments có một giao dịch cho mỗi idempotency_key. Bảng payment_ledger cho phép tối đa một dòng mỗi cặp payment_id và kind. Một giao dịch có thể có một `charge` và một `refund`. Giao dịch thất bại có bản ghi payments nhưng không sinh dòng charge.

### 10.4 · Ghi tiền cùng trạng thái

[Payment · Main · PostgresPaymentStore.java · dòng 61–78](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L61-L78)

`SELECT ... FOR UPDATE` khóa hàng payment trong transaction. Nếu giao dịch đã rời PROCESSING, trả dữ liệu hiện có. Khi thành công, thêm charge rồi ghi SUCCEEDED. Khi từ chối, ghi FAILED và mã lỗi. Cả hai đều xóa lease và đặt completed_at.

### 10.5 · Các câu SQL dùng khi ghi sổ

[Payment · Main · PaymentQueries.java · dòng 22–45](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java#L22-L45)

`LOCK` lấy dòng giao dịch với `FOR UPDATE`. `COMPLETE_CHARGE` cập nhật trạng thái và thời điểm hoàn tất. `ADD_LEDGER` bỏ qua xung đột trên cặp `payment_id, kind`, nhờ đó một giao dịch chỉ có tối đa một dòng thu và một dòng hoàn.

### 10.6 · Từ JDBC tới đối tượng Java

[Payment · Main · PostgresPaymentStore.java · dòng 112–139](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L112-L139)

`JdbcTemplate.update` gắn các tham số vào SQL. `queryPayment` trả về bản ghi đầu tiên hoặc null. `readPayment` chuyển trạng thái và các mốc thời gian của PostgreSQL sang `PaymentRecord`.

### 10.7 · Phạm vi giao dịch trong Spring JDBC

[Payment · Main · PostgresPaymentStore.java · dòng 20–40](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L20-L40)

`JdbcTemplate` và `TransactionTemplate` dùng chung nguồn kết nối. Trong `completeCharge`, nếu ghi sổ thành công nhưng cập nhật trạng thái ném lỗi, giao dịch phải hoàn tác. Lời gọi bộ xử lý mô phỏng diễn ra trước giao dịch này.

### 10.8 · Khi nhiều bản sao cùng chạy

[Payment · Main · StorageConfiguration.java · dòng 27–55](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/StorageConfiguration.java#L27-L55)

Spring tạo pool HikariCP khi có DATABASE_URL. Khởi tạo PostgreSQL lỗi thì ứng dụng chờ rồi thử lại. Chỉ khi thiếu cấu hình DB, mỗi tiến trình mới dùng kho bộ nhớ riêng.

### 10.9 · Kết nối tới PostgreSQL

[Payment · Main · DatabaseConnections.java · dòng 12–47](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/DatabaseConnections.java#L12-L47)

`DatabaseConnections.create` nhận URL JDBC hoặc URL dạng postgres. Nó chuyển địa chỉ và thông tin đăng nhập thành một nguồn dữ liệu cho HikariCP.

### 10.10 · Ngắt kết nối sau khi ghi giao dịch

[Payment · Main · LostResponseConfiguration.java · dòng 14–31](../../services/payment/src/main/java/vn/ptecommerce/payment/api/LostResponseConfiguration.java#L14-L31)

Khi `ENABLE_FAULTS=1`, cấu hình thử lỗi gắn thao tác đóng kết nối vào request của Tomcat. Với `tok_lost_response`, controller chỉ thực hiện thao tác này sau khi `charge()` đã lưu kết quả. Một lần phát lại trả kết quả cũ và không kích hoạt mất phản hồi lần nữa.

### 10.11 · Thử đoán trước khi đọc assert

[Kiểm thử tích hợp · order-payment.test.js · dòng 149–162](../../tests/order-payment.test.js#L149-L162)

Test chỉ bật một bản sao để Gateway không tự chuyển tiếp. Client nhận 502 ở lần đầu nhưng sổ cái đã có một charge. Gửi lại thì nhận 201, SUCCEEDED và cờ phát lại. Sổ cái vẫn chỉ có một dòng charge.

**Tự kiểm tra** — Điều gì sẽ thiếu nếu thay bộ mô phỏng bằng cổng tiền thật?

<details>
<summary>Xem đáp án</summary>

Nếu tiến trình chết sau khi bên ngoài đã thu tiền nhưng trước khi completeCharge lưu kết quả, một bản sao có thể gọi processor lại sau khi hết lease. Cần định danh chống lặp xuyên suốt phía nhà cung cấp và cách tra cứu kết quả ở đó. UNIQUE trong sổ cái chỉ bảo vệ dữ liệu cục bộ.

</details>

---

<a id="bai-11"></a>

## 11. Hoàn tiền và hai cách nhìn kết quả

Thu 300.000 đ rồi hoàn đủ. Hiện tại khách không còn bị thu ròng, nhưng trước đó lệnh charge đã thành công. Theo dõi hai câu hỏi này qua hai API khác nhau.

### 11.1 · Trạng thái của payment

[Payment · Main · PaymentStatus.java · dòng 1–8](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStatus.java#L1-L8)

Giao dịch bắt đầu PROCESSING, rồi SUCCEEDED hoặc FAILED. Chỉ giao dịch SUCCEEDED được hoàn và chuyển REFUNDED. Enum liệt kê giá trị, còn điều kiện chuyển nằm trong store.

### 11.2 · refund, get, listByOrder và ledgerFor

[Payment · Main · PaymentService.java · dòng 66–91](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java#L66-L91)

`refund(paymentId)` chỉ phát sự kiện khi store báo changed. Trả kết quả hiện tại nếu đã REFUNDED. Không thấy payment thì 404. Không đủ điều kiện hoàn thì 409. `listByOrder` yêu cầu orderId. `ledgerFor` cho phép lọc theo đơn.

### 11.3 · Chống hoàn tiền hai lần

[Payment · Main · PostgresPaymentStore.java · dòng 80–90](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L80-L90)

Trong cùng giao dịch, kho khóa dòng bằng `PaymentQueries.LOCK` rồi kiểm tra trạng thái. Chỉ trạng thái SUCCEEDED mới sinh dòng refund và chuyển thành REFUNDED. Nếu đã hoàn, kho trả bản ghi cũ với cờ changed bằng false.

### 11.4 · Bản ghi hiện tại và kết quả ban đầu

[Payment · Main · PaymentRecord.java · dòng 20–52](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentRecord.java#L20-L52)

Các hàm `withLease`, `completeCharge` và `refund` tạo record mới. Sau refund, `updatedAt` đổi còn `completedAt` được giữ. `originalChargeResult()` dựng lại SUCCEEDED với thời gian hoàn tất charge ban đầu. Đọc GET vẫn thấy REFUNDED.

### 11.5 · Giữ tương thích giao dịch cũ

[Payment · Main · payment-schema.sql · dòng 27–35](../../services/payment/src/main/resources/payment-schema.sql#L27-L35)

Schema thêm completed_at nếu chưa có. Khi dữ liệu cũ thiếu mốc này, lấy thời gian dòng charge, nếu không có thì dùng updated_at. Không cập nhật giao dịch PROCESSING.

### 11.6 · Hoàn tiền, tra cứu và sổ cái

[Payment · Main · PaymentController.java · dòng 55–81](../../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java#L55-L81)

Order gửi khóa `<orderId>:refund` để Gateway có thể thử lại. Endpoint hoàn tiền chỉ cần `paymentId`. Gọi lại sau khi đã hoàn vẫn nhận 200 và không có header Idempotent-Replayed. Đối chiếu trạng thái hiện tại bằng GET và kiểm tra số dòng charge, refund trong `_ledger`.

### 11.7 · Chọn dữ liệu công khai

[Payment · Main · PaymentResponse.java · dòng 10–35](../../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentResponse.java#L10-L35)

Phản hồi chứa ID, số tiền, tiền tệ, trạng thái, mã lỗi và thời gian định dạng đến mili giây. Các trường khóa, hash, owner và lease nội bộ bị loại. Hãy đối chiếu với PaymentRecord.

### 11.8 · Đo số lần processor thực sự chạy

[Payment · Test · PaymentServiceTest.java · dòng 16–33](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentServiceTest.java#L16-L33)

Test dùng AtomicInteger và một lambda, thu tiền rồi hoàn rồi gửi lại. Ba điều phải cùng đúng là processor chỉ chạy một lần, lệnh gửi lại trả kết quả charge cũ và GET trả REFUNDED.

**Tự kiểm tra** — Muốn tính thu ròng lấy số lần charge trừ số lần refund có đủ không?

<details>
<summary>Xem đáp án</summary>

Không, hai số đếm chỉ cho biết số thao tác. Cần cộng amount của charge rồi trừ amount của refund cùng loại tiền. Với ví dụ này kết quả bằng 0 đ.

</details>

---

<a id="bai-12"></a>

## 12. Nhận kết quả Payment và xử lý bù

Quay về OrderWorkflow.pay. Hãy tách ba loại kết quả. Xác nhận được thành công, xác nhận được từ chối, hoặc chưa đủ thông tin để kết luận.

### 12.1 · PAYMENT_PENDING → PAID hoặc chờ

[Order · Main · OrderWorkflow.java · dòng 125–153](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L125-L153)

Lỗi có thể thử lại thì giữ nguyên trạng thái. Khi nhận 200 hoặc 201 đúng dữ liệu, lưu paymentId và SUCCEEDED. Lỗi 402 chuyển sang handleDecline. `409 payment_window_expired` nhả hàng và ghi reservation_expired. Với 422, đơn chờ đối soát. Lỗi khác rơi vào payment_error và nhả hàng.

### 12.2 · Hàng rào kiểm tra dữ liệu

[Order · Main · OrderWorkflow.java · dòng 209–240](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L209-L240)

`paymentMatches` yêu cầu mã payment có giá trị, đúng mã đơn, số tiền, tiền tệ và trạng thái mong đợi. Khi hoàn tiền, hàm refund so tiếp mã payment với mã đã lưu. `readInstant` trả null nếu không đọc được hạn.

### 12.3 · Thanh toán bị từ chối

[Order · Main · OrderWorkflow.java · dòng 155–163](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L155-L163)

Nếu phản hồi 402 không chứa payment FAILED khớp đơn, Order chờ. Nếu hợp lệ, nhả hàng, lưu paymentId và trạng thái FAILED, rồi ghi `payment_declined`. failureCode của thẻ được đưa vào ghi chú lịch sử.

### 12.4 · PAID → COMPLETED hoặc REFUND_PENDING

[Order · Main · OrderWorkflow.java · dòng 165–185](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L165-L185)

Lỗi tạm thời giữ đơn PAID. Xác nhận thành công phải có trạng thái CONFIRMED và đúng mã giữ hàng. Thành công sai dữ liệu sẽ chờ. Mọi phản hồi không thành công còn lại sau khi loại lỗi tạm thời đều đi vào hoàn tiền. Code hiện xử lý rộng hơn hai lỗi 409 thường nêu trong tài liệu.

### 12.5 · Bước bù và nhả hàng

[Order · Main · OrderWorkflow.java · dòng 187–207](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L187-L207)

`refund` đòi HTTP 200, REFUNDED và đúng giao dịch. Nếu chưa rõ, giữ REFUND_PENDING. `releaseReservation` thực hiện một lần gọi ở lớp workflow, lỗi được ghi cảnh báo rồi dựa vào TTL. Nhả hàng và hoàn tiền là hai hoạt động khác nhau.

### 12.6 · Khi nào kho thực sự ghi nhận bán?

[Dịch vụ liên quan · inventory.js · dòng 325–377](../../services/inventory/inventory.js#L325-L377)

Inventory kiểm tra trạng thái và hạn. Nếu đã CONFIRMED thì trả lại kết quả. Hết hạn thì trả 409. Khi xác nhận mới hợp lệ, Inventory mới giảm tồn thực tế. Đây là lý do Order có thể thử xác nhận lại khi mất phản hồi.

### 12.7 · Tự lần theo Saga

[Kiểm thử tích hợp · order-payment.test.js · dòng 346–363](../../tests/order-payment.test.js#L346-L363)

Khi Order gọi xác nhận, lớp `ExpiringInventory` đưa đồng hồ kho đến đúng hạn giữ hàng rồi gọi logic thật của Inventory. Đọc ba trạng thái PAID → REFUND_PENDING → REFUNDED. Sổ cái có một dòng charge và một dòng refund. Tồn kho vẫn là 10.

**Tự kiểm tra** — Vì sao không hoàn tiền ngay khi yêu cầu xác nhận bị timeout?

<details>
<summary>Xem đáp án</summary>

Kho có thể đã xác nhận bán nhưng phản hồi bị mất. Order giữ PAID để thử xác nhận lại. Nếu hoàn ngay, hệ thống có thể vừa bán hàng vừa trả lại tiền.

</details>

---

<a id="bai-13"></a>

## 13. Ba loại thời hạn và quyền xử lý đơn

TTL giữ hàng bảo vệ hàng hóa. Lease của Order bảo vệ quyền ghi đơn. Lease của Payment cho phép tiếp quản giao dịch còn PROCESSING. Một thời hạn hết không tự xóa hai loại dữ liệu còn lại.

### 13.1 · Đọc thông số theo đúng đơn vị

[Order · Main · OrderSettings.java · dòng 5–19](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderSettings.java#L5-L19)

Mặc định lease Order 15.000 ms, TTL giữ hàng 30 giây, biên an toàn 1.000 ms, 3 lần gọi, trễ cơ sở 200 ms, quét sau mỗi khoảng nghỉ 5.000 ms, tuổi tối thiểu 3.000 ms. `defaults()` phục vụ nhiều test. Khi chạy, `OrderApplication.settings()` đọc biến môi trường.

### 13.2 · Heartbeat của một lượt drive

[Order · Main · OrderLease.java · dòng 33–70](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderLease.java#L33-L70)

`start` kiểm tra quyền ngay, rồi lên lịch mỗi khoảng một phần ba lease. `ensureActive` gọi kho gia hạn thực sự. Nếu mất quyền hoặc đã đóng, ném LostException. `synchronized` tránh xung đột giữa heartbeat và luồng đang xử lý trên cùng đối tượng.

### 13.3 · Chặn tiến trình cũ ghi đè

[Order · Main · OrderQueries.java · dòng 16–34](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/OrderQueries.java#L16-L34)

SAVE và RENEW yêu cầu `order_id`, `lease_token` trùng và `locked_until > now()`. RELEASE chỉ xóa quyền nếu token còn trùng. Cùng một instanceId vẫn có thể tạo nhiều lượt xử lý với token khác nhau. Tiến trình cũ không thể nhả lease mới.

### 13.4 · So với phiên bản bộ nhớ

[Order · Main · MemoryOrderStore.java · dòng 66–125](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStore.java#L66-L125)

`owns` so token và thời gian. `claimNext` bỏ đơn kết thúc, đang khóa, quá mới hoặc đã thăm. Nó chọn đơn cũ, sinh token mới và trả bản sao. Khi tự học, có thể dùng MutableClock để dịch thời gian mà không phải chờ 15 giây.

### 13.5 · Payment tiếp quản khác Order thế nào?

[Payment · Main · PaymentQueries.java · dòng 15–20](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java#L15-L20)

Với Payment, khi có yêu cầu cùng khóa và hash, bản sao có thể lấy lại giao dịch PROCESSING hết lease, mặc định 10 giây. Payment không có luồng heartbeat gia hạn giao dịch như Order. `completeCharge` khóa hàng và kiểm tra trạng thái, không so token riêng của từng lượt xử lý.

### 13.6 · Hai bài test về tiến trình chậm

[Order · Test · OrderOrchestratorTest.java · dòng 123–155](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java#L123-L155)

Bài đầu kéo dài việc thu tiền quá lease ngắn và kiểm tra heartbeat ngăn tiếp quản. Bài sau cho đồng hồ nhảy tới tương lai, giả lập lượt khác giành quyền và lưu dữ liệu. Kết quả trả về phải là bản mới nhất từ kho.

**Tự kiểm tra** — Hết lease của Order có đồng nghĩa với hủy đơn hoặc hoàn tiền không?

<details>
<summary>Xem đáp án</summary>

Không. Lease chỉ cho biết ai được xử lý tiếp. Tiến trình khác sẽ đọc state đã lưu và gọi đúng bước tiếp theo với khóa ổn định.

</details>

---

<a id="bai-14"></a>

## 14. SQL của Order và bộ đối soát

Giả sử Payment đã ghi charge nhưng Order chỉ kịp lưu PAYMENT_PENDING. Tiến trình khác phải tìm đúng đơn, nhận quyền và hỏi lại bằng chính khóa đã dùng.

### 14.1 · Hiểu bảng orders

[Order · Main · order-schema.sql · dòng 1–14](../../services/order/src/main/resources/order-schema.sql#L1-L14)

`order_id` là khóa chính, `client_key` là duy nhất. `state` hỗ trợ truy vấn và `data` là JSONB chứa toàn bộ snapshot. `locked_by`, `locked_until`, `lease_token` theo dõi quyền xử lý. Index trên state và updated_at hỗ trợ tìm đơn dở.

### 14.2 · Tạo nguồn kết nối JDBC

[Order · Main · DatabaseConnections.java · dòng 12–47](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/DatabaseConnections.java#L12-L47)

Chấp nhận URL JDBC hoặc chuyển postgres/postgresql sang URL JDBC. Thông tin tài khoản trong URI được tách, giải mã riêng. Giới hạn kết nối 3 giây và socket 10 giây. `PostgresPaymentStore` cũng có phần khởi tạo tương tự trong constructor.

### 14.3 · Khởi tạo và tạo đơn

[Order · Main · PostgresOrderStore.java · dòng 19–53](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStore.java#L19-L53)

`init` dùng khóa tư vấn PostgreSQL trong transaction để các bản sao không đồng thời sửa schema. `create` sinh token UUID, serialize đơn, gắn tham số vào câu CREATE. Nếu không chèn được vì trùng khóa, đọc bản cũ và gọi assertSameRequest.

### 14.4 · Theo dõi tham số của câu SQL

[Order · Main · PostgresOrderStore.java · dòng 55–74](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStore.java#L55-L74)

Đối chiếu từng đối số truyền cho `jdbc.update` với dấu hỏi trong `OrderQueries.SAVE`. Kết quả 1 có nghĩa là một bản ghi đúng token, còn hạn và đã được cập nhật. Nếu không ghi được, `drive` đọc lại đơn đã lưu.

### 14.5 · Lên lịch và xử lý từng đơn

[Order · Main · OrderReconciler.java · dòng 25–62](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderReconciler.java#L25-L62)

`@Scheduled` đợi một khoảng sau khi lượt trước kết thúc. `running.compareAndSet` ngăn hai lượt cùng đối tượng chồng nhau. Mỗi lượt nhận tối đa 20 đơn, mỗi lần nhận một đơn rồi gọi `drive`. `visited` giúp bỏ qua những đơn đã thử trong lượt này.

### 14.6 · Hai bản sao quét cùng lúc

[Order · Main · OrderQueries.java · dòng 36–54](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/OrderQueries.java#L36-L54)

`candidate` lọc đơn dở, đủ tuổi và hết khóa. `FOR UPDATE SKIP LOCKED` bỏ hàng đang bị khóa, chọn tối đa một hàng. UPDATE ghi người xử lý, hạn và token mới trong cùng câu lệnh rồi trả JSON. Giao dịch SQL không phải chờ cuộc gọi HTTP bên ngoài.

### 14.7 · Từ kết quả SQL về vòng lặp

[Order · Main · PostgresOrderStore.java · dòng 76–88](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStore.java#L76-L88)

`claimNext` sinh token mới và dùng `SqlArrayValue` cho danh sách mã cần bỏ qua. `query` đọc cột JSON data qua Jackson. Khi không còn đơn phù hợp, hàm trả null và vòng quét dừng.

### 14.8 · Đối soát sau hạn giữ hàng

[Kiểm thử tích hợp · order-payment.test.js · dòng 393–407](../../tests/order-payment.test.js#L393-L407)

Trong test, charge được ghi trước hạn nhưng phản hồi mất. Lần đối soát sau hạn gửi lại khóa cũ, lấy được kết quả thành công, xác nhận kho thất bại rồi hoàn tiền. Lượt quét tiếp không còn nhận lại đơn kết thúc.

**Tự kiểm tra** — Nếu Payment chưa bao giờ nhận yêu cầu trước khi hết hạn thì sao?

<details>
<summary>Xem đáp án</summary>

Với khóa mới đã quá chargeBefore, Payment trả 409 payment_window_expired. Order kết thúc FAILED, không phát sinh charge hay refund. Khóa đã được nhận trước hạn đi theo nhánh tiếp tục hoặc phát lại.

</details>

---

<a id="bai-15"></a>

## 15. Đọc đúng phản hồi và lần theo sự cố

Khi gỡ lỗi, bắt đầu từ orderId. Dùng state để xác định bước hiện tại, lastError cho lần tạm dừng, failureReason cho lý do nghiệp vụ và sổ cái để xác nhận tiền.

### 15.1 · Mã HTTP và trạng thái nghiệp vụ

[Order · Main · OrderController.java · dòng 35–49](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java#L35-L49)

Đơn mới đã đi đến trạng thái kết thúc nhận 201, kể cả FAILED và REFUNDED. Đơn đang dở nhận 202. Gửi lại đơn đã kết thúc nhận 200. Kiểm tra `Idempotent-Replayed` và `X-Order-Id` rồi đọc `state` trước khi hiển thị thành công cho khách.

### 15.2 · Client mất kết quả tạo đơn

[Kiểm thử tích hợp · order-payment.test.js · dòng 226–252](../../tests/order-payment.test.js#L226-L252)

Proxy cắt kết nối sau khi phía trên đã trả về. Client gửi lại cùng khóa. So orderId với dòng charge đầu tiên, kiểm tra sổ cái không đổi và P1 còn 8. Trường hợp này khác với lỗi mất phản hồi giữa Order và Payment.

### 15.3 · Payment tạm thời không có bản sao

[Kiểm thử tích hợp · order-payment.test.js · dòng 365–376](../../tests/order-payment.test.js#L365-L376)

Chưa có nơi nhận thanh toán, Order trả 202 PAYMENT_PENDING. Test đăng ký lại Payment và gọi `runOnce` để khỏi phải đợi lịch. Đơn kết thúc COMPLETED và có một charge. GET xem trạng thái không tự kích hoạt đối soát.

### 15.4 · Payment trở lại quá muộn

[Kiểm thử tích hợp · order-payment.test.js · dòng 378–391](../../tests/order-payment.test.js#L378-L391)

So với bài ngay trên, test cố đợi qua expiresAt rồi mới thêm Payment. Vì chưa từng nhận charge, khóa mới bị từ chối. Sổ cái trống. Đừng dùng một lần truy vấn chưa thấy payment để kết luận rằng chưa từng có yêu cầu đang trên đường tới.

### 15.5 · Đọc dữ liệu để phân tích lỗi

[Payment · Main · PostgresPaymentStore.java · dòng 92–114](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java#L92-L114)

`get` tìm theo paymentId, `listByOrder` tìm các lần thanh toán của đơn. `ledgerFor` cho biết thực tế đã thu hoặc hoàn bao nhiêu lần. Một giao dịch FAILED có thể tồn tại nhưng không có dòng charge.

### 15.6 · Nhận diện đơn có thể chờ lâu

[Order · Main · OrderWorkflow.java · dòng 139–153](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L139-L153)

`422` từ Payment khiến Order dừng để đối soát. Nếu bên gọi liên tục gửi nội dung không khớp hoặc hệ thống trả dữ liệu sai mãi, lần sau vẫn có thể gặp cùng lỗi. Bộ quét không đặt giới hạn tổng số lượt hay tự sửa dữ liệu. Kiểm tra lastError và nội dung giao dịch gốc.

**Tự kiểm tra** — Sau khi hoàn tiền, tại sao failureReason có thể vẫn là reservation_expired?

<details>
<summary>Xem đáp án</summary>

Đó là nguyên nhân phải xử lý bù. moveTo xóa lastError nhưng không xóa failureReason. REFUNDED mô tả kết quả cuối, còn failureReason giải thích nguyên nhân.

</details>

---

<a id="bai-16"></a>

## 16. Khởi động, đăng ký và theo dõi

Đọc phần này sau khi đã hiểu nghiệp vụ. Registry ghi nơi có thể gọi dịch vụ. Gateway chuyển yêu cầu. Demo Console nhận thông báo để quan sát. Mỗi thành phần phục vụ một mục đích.

### 16.1 · Hai dự án chạy ở đâu?

[Chạy và tích hợp · docker-compose.yml · dòng 83–135](../../docker-compose.yml#L83-L135)

Compose khởi tạo PostgreSQL rồi chạy hai bản sao cho mỗi dịch vụ Order, Payment. Chúng dùng chung máy chủ cơ sở dữ liệu nhưng truy cập bảng riêng. Cổng 3000 là cổng bên trong từng container. Client thường vào cổng Gateway 8080. Payment chờ mô phỏng 300 ms và mặc định tắt giả lập lỗi.

### 16.2 · Cấu hình Order

[Order · Main · application.yml · dòng 1–31](../../services/order/src/main/resources/application.yml#L1-L31)

`application.yml` nối biến môi trường với cấu hình Spring. Lần lượt tìm cổng, địa chỉ Registry, Gateway và các giá trị trong nhóm order. `DOWNSTREAM_ATTEMPTS` bao gồm cả lần gọi đầu tiên.

### 16.3 · Nơi lưu trạng thái đơn

[Order · Main · StorageConfiguration.java · dòng 16–55](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/StorageConfiguration.java#L16-L55)

Không có `DATABASE_URL`, ứng dụng dùng `MemoryOrderStore`. Khi có địa chỉ PostgreSQL, Spring tạo pool HikariCP và `PostgresOrderStore`. Dịch vụ chờ khởi tạo thành công trước khi nhận đơn.

### 16.4 · Cấu hình Payment

[Payment · Main · application.yml · dòng 1–23](../../services/payment/src/main/resources/application.yml#L1-L23)

`PAYMENT_PROCESSING_MS` điều khiển độ trễ của bộ mô phỏng. `PAYMENT_LEASE_MS` quy định quyền xử lý giao dịch. `ENABLE_FAULTS=1` bật tình huống mất phản hồi. Nếu chạy hai JAR trên cùng máy, nhớ đặt PORT khác nhau.

### 16.5 · Tạo bộ mô phỏng

[Payment · Main · PaymentConfiguration.java · dòng 12–25](../../services/payment/src/main/java/vn/ptecommerce/payment/config/PaymentConfiguration.java#L12-L25)

`@Bean` cung cấp `PaymentProcessor` và hàm gửi sự kiện. Cấu hình chặn thời gian xử lý âm. Cờ thử lỗi bằng 1 cho phép token mô phỏng làm mất phản hồi.

### 16.6 · Spring truyền phụ thuộc vào PaymentService

[Payment · Main · PaymentService.java · dòng 15–38](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java#L15-L38)

Lớp có `@Service`. Hàm khởi tạo được đánh dấu `@Autowired` nhận kho, bộ xử lý, mã bản sao, lease và hàm phát sự kiện. `@Value` đọc thời hạn từ cấu hình. Các bài kiểm thử có thể dùng constructor ngắn.

### 16.7 · Bốn tiền tố dịch vụ

[Dịch vụ liên quan · routes.json · dòng 1–6](../../services/gateway/routes.json#L1-L6)

Gateway giữ nguyên đường dẫn. `/orders` đi đến order-service và `/payments` đi đến payment-service. Order gọi `/pricing` và `/inventory` qua chính Gateway ấy. Các tên này phải khớp tên đăng ký.

### 16.8 · Cấp định danh Order

[Order · Main · RegistryConfiguration.java · dòng 15–33](../../services/order/src/main/java/vn/ptecommerce/order/config/RegistryConfiguration.java#L15-L33)

Spring đọc nhóm registry và kiểm tra TTL từ 1 đến 300 giây. Nếu không đặt `INSTANCE_ID`, mã bản sao được tạo từ tên dịch vụ và tên máy.

### 16.9 · Nhịp đăng ký Order

[Order · Main · RegistryClient.java · dòng 43–83](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClient.java#L43-L83)

Khi Tomcat đã mở cổng, `serverReady` ghi cổng thật. `@Scheduled` gọi `heartbeat` mỗi khoảng TTL/3. RestClient gửi POST đăng ký, sau đó gửi PUT để gia hạn. Khi nhận 404, client đăng ký lại. `@PreDestroy` gửi DELETE khi tắt.

### 16.10 · Định danh của Payment

[Payment · Main · RegistryConfiguration.java · dòng 15–33](../../services/payment/src/main/java/vn/ptecommerce/payment/config/RegistryConfiguration.java#L15-L33)

Payment đăng ký bằng tên `payment-service` để Gateway chọn đúng nhóm bản sao. Hai dịch vụ có cấu hình riêng nên mỗi JAR có thể chạy độc lập.

### 16.11 · Phân biệt heartbeat và lease thanh toán

[Payment · Main · RegistryClient.java · dòng 31–83](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClient.java#L31-L83)

`REGISTRY_URL` trống thì bỏ qua đăng ký. Nếu có Registry, tác vụ gửi heartbeat chỉ gia hạn địa chỉ bản sao. Thời hạn giành quyền xử lý một thanh toán được kiểm tra riêng trong `PaymentQueries.TAKE_OVER`.

### 16.12 · Sự kiện từ Order

[Order · Main · DemoEvents.java · dòng 22–45](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/DemoEvents.java#L22-L45)

Khi DEMO_EVENTS_URL trống, callback không làm gì. Khi có, một worker lấy sự kiện từ hàng đợi tối đa 64 phần tử. Nếu đầy, bỏ sự kiện cũ nhất. Thông tin gửi gồm loại sự kiện, orderId và instanceId. Mất thông báo không làm đảo ngược đơn.

### 16.13 · Sự kiện từ Payment

[Payment · Main · DemoEvents.java · dòng 22–45](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/DemoEvents.java#L22-L45)

Tiền tố là `payment.`. Callback chạy sau khi ghi kết quả charge hoặc có thay đổi refund. Replay không tạo thêm hiệu ứng nghiệp vụ. Khi cần kiểm chứng, tra trạng thái và ledger vì thông báo có thể đến trễ hoặc bị bỏ qua.

**Tự kiểm tra** — Nếu thấy hai bản sao trên Console thì đã chứng minh chống thu trùng chưa?

<details>
<summary>Xem đáp án</summary>

Chưa. Registry chỉ cho biết bản sao đang được đăng ký. Cần gửi lại cùng khóa, quan sát bản sao xử lý và đếm số dòng charge thực sự trong kho dùng chung.

</details>

---

<a id="bai-17"></a>

## 17. Đọc JUnit của Order

Hãy đọc mỗi bài test theo ba bước. Tạo dữ liệu nào? Gọi hàm nào? Những assert nào sẽ báo lỗi nếu quy tắc bị thay đổi? Các test ở đây còn cho thấy vì sao có nhiều interface.

### 17.1 · Tạo đơn mẫu

[Order · Test · TestOrders.java · dòng 14–23](../../services/order/src/test/java/vn/ptecommerce/order/TestOrders.java#L14-L23)

`command()` tạo khách c1, P1 × 2 và thẻ tok_ok. `order(key)` tính dấu vân tay rồi tạo bản ghi. Trong unit test, giá do FakeOrderClients cấp có thể khác giá của bài tích hợp.

### 17.2 · Thay các dịch vụ bên ngoài

[Order · Test · FakeOrderClients.java · dòng 12–48](../../services/order/src/test/java/vn/ptecommerce/order/FakeOrderClients.java#L12-L48)

Danh sách `calls` ghi thứ tự gọi. Có thể gán priceResponse, reserveResponse, confirmResponse, chargeResponse hoặc refundResponse cho từng kịch bản. Khi không gán, giá mẫu là 10 đ, nên tổng trong test này bằng 20 đ.

### 17.3 · Từ một lệnh sang hai mươi lệnh

[Order · Test · OrderOrchestratorTest.java · dòng 37–65](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java#L37-L65)

Đặt điểm dừng ở `orchestrator.create`. Test đầu mong bốn lời gọi price, reserve, charge, confirm. Gửi lại không tăng số gọi. Test sau dùng 20 tác vụ cùng khóa và kiểm tra một mã đơn, một lần tạo và một lần gọi charge.

### 17.4 · Cố tình trả sai dữ liệu

[Order · Test · OrderOrchestratorTest.java · dòng 67–121](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java#L67-L121)

Thay mã đơn, tiền tệ, số tiền, mã giao dịch hoặc trạng thái thanh toán. Bất kỳ sai lệch nào cũng không được dẫn tới xác nhận kho. Các test kế tiếp kiểm tra tràn số, giá 0, tiền tệ khác nhau và phản hồi confirm hoặc refund sai.

### 17.5 · Khởi động Spring MVC để kiểm thử

[Order · Test · OrderTestServer.java · dòng 10–41](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderTestServer.java#L10-L41)

`SpringApplicationBuilder` mở Tomcat trên cổng tạm và chỉ nạp phần web cần thiết. Bài kiểm thử đưa bộ điều phối vào context, từ đó có thể thay dịch vụ phía sau bằng `FakeOrderClients`.

### 17.6 · Kiểm tra qua HTTP thật

[Order · Test · OrderControllerTest.java · dòng 57–112](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderControllerTest.java#L57-L112)

Đối chiếu các mã 400, 201, 200, 422 và 202. Test gửi cả khóa trống, JSON sai và số lượng không hợp lệ. Đơn chưa rõ kết quả thanh toán phải giữ trạng thái chờ.

### 17.7 · Quan sát chính xác dữ liệu ra ngoài

[Order · Test · GatewayOrderClientsTest.java · dòng 51–85](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClientsTest.java#L51-L85)

Gateway giả ghi lại đường dẫn, header và body. Test kiểm tra không gửi đơn giá vào lệnh giữ hàng, thời hạn được chuyển đúng, ký tự đặc biệt được mã hóa và hai loại lỗi 409 có chính sách thử lại khác nhau.

### 17.8 · Kiểm thử miền nghiệp vụ

[Order · Test · OrderTest.java · dòng 14–69](../../services/order/src/test/java/vn/ptecommerce/order/domain/OrderTest.java#L14-L69)

Kiểm tra hash tương thích Node.js, đơn cũ thiếu hash, giới hạn tiền, chuyển trạng thái bất hợp lệ, tính độc lập của bản sao và validation. Dữ liệu mẫu được đọc từ resources.

### 17.9 · Mở một đơn cũ đang dở

[Order · Test · node-order-fixtures.json · dòng 35–73](../../services/order/src/test/resources/node-order-fixtures.json#L35-L73)

Đây là dữ liệu mẫu Node.js với `PAYMENT_PENDING`. Đối chiếu từng khóa JSON với trường của Order.java. Xem hash, đơn giá đã chốt, mã giữ hàng và phương thức cần cho bước tiếp theo.

**Tự kiểm tra** — Tại sao bài unit test có tổng 20 đ mà bài tích hợp ra 300.000 đ?

<details>
<summary>Xem đáp án</summary>

Cùng số lượng 2 nhưng FakeOrderClients trả đơn giá 10. Bài tích hợp khởi tạo Pricing thật với giá 150.000 đ cho P1. Quy tắc nhân số lượng vẫn giống nhau.

</details>

---

<a id="bai-18"></a>

## 18. Xử lý đồng thời, kho dữ liệu và Payment

Hai lớp có tên kết thúc bằng Contract định nghĩa các hành vi mà cả kho bộ nhớ lẫn kho PostgreSQL phải thỏa. Đọc lớp cha để thấy các bài test mà lớp con thừa kế.

### 18.1 · Chứng minh quyền của lượt cũ hết hiệu lực

[Order · Test · OrderStoreContract.java · dòng 33–68](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/OrderStoreContract.java#L33-L68)

Hai lượt tạo trùng khóa cùng trả một ID. Sau khi token cũ hết hạn, lượt mới nhận token khác dù cùng tên instance. Hãy xem các assert chặn save, renew và release của lượt cũ. Phần cuối file còn kiểm tra chọn đơn và cô lập bản sao.

### 18.2 · Đẩy nhanh thời gian

[Order · Test · MutableClock.java · dòng 1–30](../../services/order/src/test/java/vn/ptecommerce/order/MutableClock.java#L1-L30)

MutableClock là Clock thay đổi được. `advance` cộng số mili giây để giả lập quá hạn mà không chờ theo đồng hồ thật.

### 18.3 · Hai người dùng chung một kho

[Order · Test · MemoryOrderStoreTest.java · dòng 5–19](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStoreTest.java#L5-L19)

`first` và `second` cùng trỏ đến một đối tượng. `expire` dịch đồng hồ. Test này kiểm tra nhiều người gọi chung đối tượng trong một JVM.

### 18.4 · Kiểm chứng trên hai đối tượng JDBC

[Order · Test · PostgresOrderStoreTest.java · dòng 28–87](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStoreTest.java#L28-L87)

Dùng schema tạm và khởi tạo từ bảng Order đời cũ. Hai kho độc lập dùng chung schema. Test bổ sung nạp đơn Node.js dở, chạy đối soát và gửi lại khóa gốc. Nó dùng FakeOrderClients để cô lập việc lưu và khôi phục dữ liệu.

### 18.5 · Kiểm tra khóa và sổ cái

[Payment · Test · PaymentStoreContract.java · dòng 48–116](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentStoreContract.java#L48-L116)

Test gửi 20 yêu cầu nhận khóa qua hai kho, rồi cùng hoàn tất và cùng yêu cầu refund. Chỉ có một kết quả acquired, một dòng charge và một refund. Test khác kiểm tra tiếp quản giữ nguyên paymentId và từ chối nội dung khác.

### 18.6 · Bản cài đặt đồng bộ trong JVM

[Payment · Test · MemoryPaymentStoreTest.java · dòng 5–10](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStoreTest.java#L5-L10)

Mảng trả về hai tham chiếu tới cùng MemoryPaymentStore. `synchronized` bảo vệ dữ liệu chung trong trường hợp này. Xem cả `MemoryPaymentStore.completeCharge` và `refund` để thấy cách kiểm tra trạng thái trước khi ghi.

### 18.7 · Dữ liệu PAYMENT_TEST_DATABASE_URL

[Payment · Test · PostgresPaymentStoreTest.java · dòng 16–66](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStoreTest.java#L16-L66)

Dùng hai PostgresPaymentStore cùng URL. Ngoài bài kiểm tra kế thừa, test tạo giao dịch cũ đã hoàn tiền rồi kiểm tra việc dựng lại completed_at từ dòng charge. Cần cơ sở dữ liệu test riêng vì test có ghi dữ liệu.

### 18.8 · Hai địa chỉ, cùng một kho

[Payment · Test · PaymentTestServer.java · dòng 10–41](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestServer.java#L10-L41)

Mỗi lần tạo `PaymentTestServer` mở một ứng dụng web Spring trên cổng tạm. Các đối tượng PaymentService có thể dùng chung kho bộ nhớ trong cùng JVM.

### 18.9 · Kiểm thử phát lại và tranh quyền

[Payment · Test · PaymentControllerTest.java · dòng 79–116](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentControllerTest.java#L79-L116)

Theo dõi yêu cầu ở hai địa chỉ. Cùng nội dung có thể nhận kết quả cũ, khác nội dung bị từ chối. Khi giao dịch chưa kết thúc, yêu cầu trùng nhận 409 kèm Retry-After.

### 18.10 · So với kết quả có sẵn

[Payment · Test · PaymentFingerprintTest.java · dòng 9–22](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentFingerprintTest.java#L9-L22)

Các chuỗi mong đợi kiểm tra tương thích với phiên bản Node.js, kể cả Unicode và ký tự điều khiển. Khi sửa cách serialize, phải xem lại khả năng nhận lại khóa cũ.

**Tự kiểm tra** — Vì sao mở file MemoryPaymentStoreTest ngắn như vậy mà vẫn có sáu bài kiểm thử?

<details>
<summary>Xem đáp án</summary>

Nó kế thừa sáu phương thức test từ PaymentStoreContract. Lớp con chỉ cung cấp cách tạo hai tham chiếu tới kho được kiểm tra.

</details>

---

<a id="bai-19"></a>

## 19. Nối Java và Node.js qua Gateway

Bài tích hợp khởi động dịch vụ trên cổng tạm. Node.js chịu trách nhiệm tổ chức kịch bản, còn HTTP của Order và Payment chạy bằng Java.

### 19.1 · Dựng hệ thống để kiểm thử

[Kiểm thử tích hợp · order-payment.test.js · dòng 33–97](../../tests/order-payment.test.js#L33-L97)

`setup` mở Registry, Inventory, Pricing và Gateway trên các cổng tạm. Node gọi `client.start()` để gia hạn đăng ký kể cả khi JVM khởi động lâu hơn TTL. Các bản sao Java của cùng một dịch vụ dùng chung kho trong tiến trình kiểm thử. Khi kết thúc, `client.stop()` hủy đăng ký.

### 19.2 · Node điều khiển OrderTestHost

[Kiểm thử tích hợp · java-order.js · dòng 8–67](../../tests/helpers/java-order.js#L8-L67)

`spawn` chạy `PropertiesLauncher` với JAR Spring Boot. `loader.path` bổ sung test-classes, `loader.main` chọn lớp OrderTestHost. Node gửi lệnh theo dòng JSON qua stdin rồi nhận cổng và kết quả đối soát qua stdout.

### 19.3 · Vai trò của host Order

[Order · Test · OrderTestHost.java · dòng 23–71](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderTestHost.java#L23-L71)

Mỗi JVM dùng một `MemoryOrderStore` chung. Mỗi bản sao có `OrderTestServer`, client gọi Gateway và bộ đối soát riêng. Host nhận lệnh gọi `runOnce` qua stdin, nên dịch vụ chính không cần thêm API dành riêng cho kiểm thử.

### 19.4 · Node điều khiển PaymentTestHost

[Kiểm thử tích hợp · java-payment.js · dòng 8–73](../../tests/helpers/java-payment.js#L8-L73)

`PropertiesLauncher` chọn lớp kiểm thử của Payment. `addServer` mở thêm bản sao. `ledgerFor` gọi API sổ cái rồi trả về các dòng thu và hoàn để kiểm tra tác dụng thực tế.

### 19.5 · Vai trò của host Payment

[Payment · Test · PaymentTestHost.java · dòng 17–39](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestHost.java#L17-L39)

Mỗi HTTP server có processor và instanceId riêng nhưng chia sẻ cùng MemoryPaymentStore trong một JVM. Có thể thay đổi độ trễ và cờ lỗi để mô phỏng cạnh tranh hoặc đứt kết nối.

### 19.6 · Đăng ký vào Registry giả

[Order · Test · RegistryClientTest.java · dòng 22–73](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClientTest.java#L22-L73)

Bài kiểm thử khởi động OrderApplication thật, xác minh cổng đăng ký khớp cổng Tomcat. Registry giả trả 404 cho một heartbeat. Đếm lần đăng ký lại và kiểm tra đường dẫn DELETE khi đóng ứng dụng.

### 19.7 · Đăng ký Payment

[Payment · Test · RegistryClientTest.java · dòng 22–73](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClientTest.java#L22-L73)

Tìm POST đăng ký, PUT gia hạn và DELETE hủy đăng ký. So sánh tên `payment-service`, mã bản sao và TTL được gửi với tham số khởi động của PaymentApplication.

### 19.8 · Đọc từ phía người dùng

[Kiểm thử tích hợp · order-payment.test.js · dòng 194–215](../../tests/order-payment.test.js#L194-L215)

Tình huống Console cố ý trả 502 làm client không nhận kết quả. Gửi lại cùng khóa nhận đơn cũ, trạng thái COMPLETED. Test đọc ledger qua Gateway và so tồn. Không dựa vào số lần bấm gửi để suy ra số lần thu tiền.

**Tự kiểm tra** — Hai server test có tương đương hai container dùng PostgreSQL không?

<details>
<summary>Xem đáp án</summary>

Không. Hai server của cùng dịch vụ dùng chung bộ nhớ trong một JVM. Test có HTTP thật nhưng cần các bài PostgreSQL riêng để kiểm tra ràng buộc và khóa giữa nhiều kết nối.

</details>

---

<a id="bai-20"></a>

## 20. Build, chạy và chọn đúng bài kiểm tra

Mỗi dịch vụ là một dự án Maven. Trên Windows dùng mvnw.cmd. Các script đuôi sh cần môi trường shell tương thích. Các lệnh ở đây chỉ là hướng dẫn đọc và chạy trong môi trường phát triển.

### 20.1 · Đóng gói Order

[Order · Dự án · pom.xml · dòng 4–49](../../services/order/pom.xml#L4-L49)

Dự án dùng Spring Boot 4.2.1, Java 21, Spring MVC, Validation và JDBC. `spring-boot-maven-plugin` đóng gói JAR có thể chạy bằng java -jar. Từ thư mục gốc trong PowerShell, chạy `.\services\order\mvnw.cmd -f services/order/pom.xml package`.

### 20.2 · Đóng gói Payment

[Payment · Dự án · pom.xml · dòng 4–49](../../services/payment/pom.xml#L4-L49)

Payment có POM và Maven Wrapper riêng. Chạy `.\services\payment\mvnw.cmd -f services/payment/pom.xml package` để biên dịch, chạy JUnit và tạo `target/payment-service.jar` trong thư mục dịch vụ.

### 20.3 · Chạy tích hợp sau khi có hai JAR

[Chạy và tích hợp · build-java.sh · dòng 1–6](../../scripts/build-java.sh#L1-L6)

Script build-java gọi package cho cả hai dịch vụ trước test Node. Khi đã build cả hai, từ gốc chạy `node --test tests/order-payment.test.js`. Muốn chỉ thử mất phản hồi, dùng `node --test --test-name-pattern="mất phản hồi" tests/order-payment.test.js`.

### 20.4 · Hai giai đoạn trong Dockerfile

[Order · Dự án · Dockerfile · dòng 1–13](../../services/order/Dockerfile#L1-L13)

Giai đoạn Maven biên dịch src/main và bỏ qua test. Giai đoạn JRE chỉ nhận JAR, khai báo cổng 3000 và chạy với user 10001. Vì build ảnh bỏ qua test nên cần xem kết quả kiểm thử riêng.

### 20.5 · Đổi dịch vụ, giữ cách đóng gói

[Payment · Dự án · Dockerfile · dòng 1–13](../../services/payment/Dockerfile#L1-L13)

Payment có JAR và Dockerfile riêng. Docker Compose truyền các biến của từng dịch vụ lúc chạy. Xem thêm `scripts/start-order.sh` và `scripts/start-payment.sh` nếu muốn hiểu cách chạy từng JAR ngoài container.

### 20.6 · Kiểm thử với PostgreSQL riêng

[Chạy và tích hợp · test-order-postgres.sh · dòng 6–28](../../scripts/test-order-postgres.sh#L6-L28)

Script khởi tạo container PostgreSQL 16 tạm, lấy cổng nội bộ máy, cấp ORDER_TEST_DATABASE_URL và dọn container khi kết thúc. Yêu cầu Docker hoặc Podman và ảnh đã có sẵn do tùy chọn --pull=never. Không trỏ test vào dữ liệu đang dùng.

### 20.7 · Bật kiểm thử PostgreSQL cho Payment

[Chạy và tích hợp · test-payment-postgres.sh · dòng 6–28](../../scripts/test-payment-postgres.sh#L6-L28)

Script cấp `PAYMENT_TEST_DATABASE_URL`. JUnit bỏ qua các bài PostgreSQL nếu thiếu URL tương ứng. Kết quả ngày 25/12/2026 gồm 38 bài Order, 29 bài Payment và 48 bài Node.js cùng kiểm thử tích hợp. Cả 14 bài dùng PostgreSQL đã chạy và được tính trong 67 bài Java.

### 20.8 · Dùng demo một cách có chủ đích

[Chạy và tích hợp · demo-order.sh · dòng 24–48](../../scripts/demo-order.sh#L24-L48)

`scripts/demo-order.sh` bật mô phỏng lỗi và ghi dữ liệu vào hệ thống demo. Lượt đầu script gọi thẳng một Payment để Gateway không che việc mất phản hồi. Lượt gửi lại đi qua Gateway. Kiểm tra cờ phát lại và số charge. Đây là ngoại lệ để minh họa lỗi, luồng Order bình thường đi qua Gateway.

**Tự kiểm tra** — Một bản build thành công đã chứng minh tất cả kịch bản chạy trên PostgreSQL chưa?

<details>
<summary>Xem đáp án</summary>

Chưa. Phải xem mục Skipped của Surefire, xác nhận biến môi trường DB kiểm thử và phân biệt bài kiểm tra qua Gateway với bài kiểm tra store bằng JDBC.

</details>

---

<a id="bai-21"></a>

## 21. Tự gỡ lỗi một đơn từ đầu đến cuối

Chạy test trong IDE ở chế độ Debug. Đặt điểm dừng đúng file và dòng bên dưới, rồi dùng Step Over để quan sát biến. Các bài trong chương này chạy được với kho bộ nhớ. Kiểm thử qua HTTP có timeout, nên ưu tiên bài gọi trực tiếp khi cần dừng lâu.

### 21.1 · Bài 1 · theo biến current

[Order · Test · OrderOrchestratorTest.java · dòng 37–44](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java#L37-L44)

Chạy `completesAndReplaysWithoutRepeatingSideEffects`. Đặt breakpoint ở `OrderOrchestrator.drive` ngay trước nextStep. Ghi lại state, totalAmount, reservation, payment và clients.calls mỗi lượt. Với giá giả lập 10, tổng sau PRICED bằng 20. Lệnh thứ hai cùng khóa không vào drive.

### 21.2 · Bài 2 · tìm nơi ngăn đơn trùng

[Order · Main · OrderOrchestrator.java · dòng 42–56](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java#L42-L56)

Đặt breakpoint sau `store.create` ở cùng bài test. So `newOrder.orderId` với `created.order().orderId` qua hai lần. Lần sau mã ứng viên có thể khác, nhưng bản trả ra phải giữ mã của đơn đầu. Quan sát `created.created()` đổi từ true sang false.

### 21.3 · Bài 3 · phát hiện thay số tiền

[Payment · Test · PaymentServiceTest.java · dòng 35–48](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentServiceTest.java#L35-L48)

Chạy `rejectsDifferentContentWithoutChargingAgain`. Đặt breakpoint tại `PaymentService.replayOrReject`. So requestHash cũ và mới, sau đó kiểm tra `calls.get()` vẫn là 1. Lớp service ném ngoại lệ. Mã HTTP chỉ xuất hiện khi đi qua lớp API.

### 21.4 · Bài 4 · trả kết quả ban đầu sau refund

[Payment · Test · PaymentServiceTest.java · dòng 16–33](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentServiceTest.java#L16-L33)

Chạy `replayAfterRefundDoesNotCallTheProcessorAgain`. Dừng ở `PaymentRecord.originalChargeResult`. Quan sát status trước và sau refund. Đọc riêng kết quả lời gọi charge và kết quả get. Một bên phản ánh lịch sử, một bên phản ánh hiện tại.

### 21.5 · Bài 5 · đoán nơi dừng

[Order · Test · OrderOrchestratorTest.java · dòng 115–121](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java#L115-L121)

Bài test lần lượt làm sai kết quả xác nhận kho và sai thông tin hoàn tiền. Dự đoán trạng thái trước khi chạy. Đơn đầu ở PAID, đơn thứ hai ở REFUND_PENDING. Khi không đủ chứng cứ, workflow không chuyển sang trạng thái kết thúc.

### 21.6 · Bài 6 · đặt ba kết quả cạnh nhau

[Kiểm thử tích hợp · order-payment.test.js · dòng 331–363](../../tests/order-payment.test.js#L331-L363)

Đọc liền ba kịch bản. Mất phản hồi rồi thử lại kịp thì COMPLETED. Sắp hết hạn trước lúc thu thì FAILED và không charge. Quá hạn sau lúc thu thì REFUNDED với một charge và một refund. Giải thích từng trường hợp bằng đúng state trước đó.

### 21.7 · Tự trình bày mà không nhìn đáp án

[Order · Main · OrderWorkflow.java · dòng 35–46](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java#L35-L46)

Thử kể lại luồng bằng sáu động từ tạo, định giá, giữ, thu, xác nhận, hoàn tất. Sau đó thêm hai nhánh chờ đối soát và hoàn tiền. Ở mỗi bước, nêu được ai gọi, khóa nào được gửi, dữ liệu nào được lưu và điều kiện để chuyển tiếp.

**Tự kiểm tra** — Nếu tiến trình dừng ngay sau khi Payment thu tiền, trước khi Order lưu PAID, tại sao không tạo một lệnh thu với khóa mới?

<details>
<summary>Xem đáp án</summary>

Đơn còn ở PAYMENT_PENDING. Lượt đối soát nhận token mới nhưng giữ nguyên orderId:pay. Payment phát lại kết quả đã ghi. Order có thể xác nhận kho hoặc hoàn tiền nếu giữ hàng đã hết hạn. Đổi khóa sẽ khiến Payment coi đó là giao dịch mới.

</details>

---

## Chỉ mục tệp

Các số bài dẫn đến phần sử dụng tệp. Maven Wrapper, cấu hình Git và các tệp hỗ trợ được liệt kê để tiện tra cứu.

### Chạy và tích hợp

- [`docker-compose.yml`](../../docker-compose.yml) · [Bài 16](#bai-16)
- [`package.json`](../../package.json)
- [`scripts/build-java.sh`](../../scripts/build-java.sh) · [Bài 20](#bai-20)
- [`scripts/demo-common.sh`](../../scripts/demo-common.sh)
- [`scripts/demo-order.sh`](../../scripts/demo-order.sh) · [Bài 20](#bai-20)
- [`scripts/start-order.sh`](../../scripts/start-order.sh)
- [`scripts/start-payment.sh`](../../scripts/start-payment.sh)
- [`scripts/test-order-postgres.sh`](../../scripts/test-order-postgres.sh) · [Bài 20](#bai-20)
- [`scripts/test-payment-postgres.sh`](../../scripts/test-payment-postgres.sh) · [Bài 20](#bai-20)

### Tài liệu

- [`docs/HopDongAPI.md`](../../docs/HopDongAPI.md) · [Bài 3](#bai-3)
- [`docs/Nguoi3-Order-Payment.md`](../../docs/Nguoi3-Order-Payment.md)
- [`docs/chu de/DeTai.md`](../../docs/chu%20de/DeTai.md) · [Bài 1](#bai-1)

### Dịch vụ liên quan

- [`services/gateway/gateway.js`](../../services/gateway/gateway.js) · [Bài 6](#bai-6)
- [`services/gateway/routes.json`](../../services/gateway/routes.json) · [Bài 16](#bai-16)
- [`services/inventory/inventory.js`](../../services/inventory/inventory.js) · [Bài 7](#bai-7), [Bài 12](#bai-12)
- [`services/pricing/pricing.js`](../../services/pricing/pricing.js) · [Bài 7](#bai-7)

### Order · Dự án

- [`services/order/.dockerignore`](../../services/order/.dockerignore)
- [`services/order/.gitattributes`](../../services/order/.gitattributes)
- [`services/order/.mvn/wrapper/maven-wrapper.properties`](../../services/order/.mvn/wrapper/maven-wrapper.properties)
- [`services/order/Dockerfile`](../../services/order/Dockerfile) · [Bài 20](#bai-20)
- [`services/order/README.md`](../../services/order/README.md)
- [`services/order/mvnw`](../../services/order/mvnw)
- [`services/order/mvnw.cmd`](../../services/order/mvnw.cmd)
- [`services/order/pom.xml`](../../services/order/pom.xml) · [Bài 20](#bai-20)

### Order · Main

- [`services/order/src/main/java/vn/ptecommerce/order/OrderApplication.java`](../../services/order/src/main/java/vn/ptecommerce/order/OrderApplication.java) · [Bài 2](#bai-2)
- [`services/order/src/main/java/vn/ptecommerce/order/api/ApiAdvice.java`](../../services/order/src/main/java/vn/ptecommerce/order/api/ApiAdvice.java) · [Bài 3](#bai-3)
- [`services/order/src/main/java/vn/ptecommerce/order/api/CreateOrderRequest.java`](../../services/order/src/main/java/vn/ptecommerce/order/api/CreateOrderRequest.java) · [Bài 3](#bai-3)
- [`services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java`](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderController.java) · [Bài 3](#bai-3), [Bài 15](#bai-15)
- [`services/order/src/main/java/vn/ptecommerce/order/api/OrderResponse.java`](../../services/order/src/main/java/vn/ptecommerce/order/api/OrderResponse.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/application/CreateOrderCommand.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/CreateOrderCommand.java) · [Bài 3](#bai-3)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderClients.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderClients.java) · [Bài 2](#bai-2)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderLease.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderLease.java) · [Bài 13](#bai-13)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderOrchestrator.java) · [Bài 1](#bai-1), [Bài 2](#bai-2), [Bài 5](#bai-5), [Bài 6](#bai-6), [Bài 21](#bai-21)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderReconciler.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderReconciler.java) · [Bài 14](#bai-14)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderSettings.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderSettings.java) · [Bài 13](#bai-13)
- [`services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/OrderWorkflow.java) · [Bài 1](#bai-1), [Bài 2](#bai-2), [Bài 6](#bai-6), [Bài 7](#bai-7), [Bài 12](#bai-12), [Bài 15](#bai-15), [Bài 21](#bai-21)
- [`services/order/src/main/java/vn/ptecommerce/order/application/ServiceResponse.java`](../../services/order/src/main/java/vn/ptecommerce/order/application/ServiceResponse.java) · [Bài 6](#bai-6)
- [`services/order/src/main/java/vn/ptecommerce/order/config/OrderConfiguration.java`](../../services/order/src/main/java/vn/ptecommerce/order/config/OrderConfiguration.java) · [Bài 2](#bai-2)
- [`services/order/src/main/java/vn/ptecommerce/order/config/RegistryConfiguration.java`](../../services/order/src/main/java/vn/ptecommerce/order/config/RegistryConfiguration.java) · [Bài 16](#bai-16)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/Order.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/Order.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderAmounts.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderAmounts.java) · [Bài 7](#bai-7)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderException.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderException.java) · [Bài 5](#bai-5)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderFingerprint.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderFingerprint.java) · [Bài 5](#bai-5)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderHistory.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderHistory.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderItem.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderItem.java) · [Bài 2](#bai-2)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderPayment.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderPayment.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderState.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderState.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/OrderStore.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/OrderStore.java) · [Bài 5](#bai-5)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/PaymentMethod.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/PaymentMethod.java) · [Bài 3](#bai-3)
- [`services/order/src/main/java/vn/ptecommerce/order/domain/Reservation.java`](../../services/order/src/main/java/vn/ptecommerce/order/domain/Reservation.java) · [Bài 4](#bai-4)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/DemoEvents.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/DemoEvents.java) · [Bài 16](#bai-16)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClient.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClient.java) · [Bài 16](#bai-16)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClients.java) · [Bài 6](#bai-6), [Bài 8](#bai-8)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/json/Json.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/json/Json.java) · [Bài 3](#bai-3)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/DatabaseConnections.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/DatabaseConnections.java) · [Bài 14](#bai-14)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStore.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStore.java) · [Bài 5](#bai-5), [Bài 13](#bai-13)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/OrderQueries.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/OrderQueries.java) · [Bài 5](#bai-5), [Bài 13](#bai-13), [Bài 14](#bai-14)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStore.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStore.java) · [Bài 14](#bai-14)
- [`services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/StorageConfiguration.java`](../../services/order/src/main/java/vn/ptecommerce/order/infrastructure/persistence/StorageConfiguration.java) · [Bài 16](#bai-16)
- [`services/order/src/main/resources/application.yml`](../../services/order/src/main/resources/application.yml) · [Bài 16](#bai-16)
- [`services/order/src/main/resources/order-schema.sql`](../../services/order/src/main/resources/order-schema.sql) · [Bài 14](#bai-14)

### Order · Test

- [`services/order/src/test/java/vn/ptecommerce/order/FakeOrderClients.java`](../../services/order/src/test/java/vn/ptecommerce/order/FakeOrderClients.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/MutableClock.java`](../../services/order/src/test/java/vn/ptecommerce/order/MutableClock.java) · [Bài 18](#bai-18)
- [`services/order/src/test/java/vn/ptecommerce/order/TestOrders.java`](../../services/order/src/test/java/vn/ptecommerce/order/TestOrders.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/api/OrderControllerTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderControllerTest.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/api/OrderTestHost.java`](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderTestHost.java) · [Bài 19](#bai-19)
- [`services/order/src/test/java/vn/ptecommerce/order/api/OrderTestServer.java`](../../services/order/src/test/java/vn/ptecommerce/order/api/OrderTestServer.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/application/OrderOrchestratorTest.java) · [Bài 13](#bai-13), [Bài 17](#bai-17), [Bài 21](#bai-21)
- [`services/order/src/test/java/vn/ptecommerce/order/domain/OrderTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/domain/OrderTest.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClientTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/discovery/RegistryClientTest.java) · [Bài 19](#bai-19)
- [`services/order/src/test/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClientsTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/http/GatewayOrderClientsTest.java) · [Bài 17](#bai-17)
- [`services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStoreTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/MemoryOrderStoreTest.java) · [Bài 18](#bai-18)
- [`services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/OrderStoreContract.java`](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/OrderStoreContract.java) · [Bài 18](#bai-18)
- [`services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStoreTest.java`](../../services/order/src/test/java/vn/ptecommerce/order/infrastructure/persistence/PostgresOrderStoreTest.java) · [Bài 18](#bai-18)
- [`services/order/src/test/resources/node-order-fixtures.json`](../../services/order/src/test/resources/node-order-fixtures.json) · [Bài 17](#bai-17)

### Payment · Dự án

- [`services/payment/.dockerignore`](../../services/payment/.dockerignore)
- [`services/payment/.gitattributes`](../../services/payment/.gitattributes)
- [`services/payment/.mvn/wrapper/maven-wrapper.properties`](../../services/payment/.mvn/wrapper/maven-wrapper.properties)
- [`services/payment/Dockerfile`](../../services/payment/Dockerfile) · [Bài 20](#bai-20)
- [`services/payment/mvnw`](../../services/payment/mvnw)
- [`services/payment/mvnw.cmd`](../../services/payment/mvnw.cmd)
- [`services/payment/pom.xml`](../../services/payment/pom.xml) · [Bài 20](#bai-20)

### Payment · Main

- [`services/payment/src/main/java/vn/ptecommerce/payment/PaymentApplication.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/PaymentApplication.java) · [Bài 2](#bai-2)
- [`services/payment/src/main/java/vn/ptecommerce/payment/api/ApiAdvice.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/api/ApiAdvice.java) · [Bài 9](#bai-9)
- [`services/payment/src/main/java/vn/ptecommerce/payment/api/ChargeRequest.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/api/ChargeRequest.java) · [Bài 8](#bai-8)
- [`services/payment/src/main/java/vn/ptecommerce/payment/api/LostResponseConfiguration.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/api/LostResponseConfiguration.java) · [Bài 10](#bai-10)
- [`services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentController.java) · [Bài 8](#bai-8), [Bài 11](#bai-11)
- [`services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentResponse.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/api/PaymentResponse.java) · [Bài 11](#bai-11)
- [`services/payment/src/main/java/vn/ptecommerce/payment/application/ChargeCommand.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/application/ChargeCommand.java) · [Bài 8](#bai-8)
- [`services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentException.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentException.java) · [Bài 9](#bai-9)
- [`services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentFingerprint.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentFingerprint.java) · [Bài 8](#bai-8)
- [`services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/application/PaymentService.java) · [Bài 1](#bai-1), [Bài 9](#bai-9), [Bài 11](#bai-11), [Bài 16](#bai-16)
- [`services/payment/src/main/java/vn/ptecommerce/payment/config/PaymentConfiguration.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/config/PaymentConfiguration.java) · [Bài 16](#bai-16)
- [`services/payment/src/main/java/vn/ptecommerce/payment/config/RegistryConfiguration.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/config/RegistryConfiguration.java) · [Bài 16](#bai-16)
- [`services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentMethod.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentMethod.java) · [Bài 8](#bai-8)
- [`services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentProcessor.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentProcessor.java) · [Bài 10](#bai-10)
- [`services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentRecord.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentRecord.java) · [Bài 11](#bai-11)
- [`services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStatus.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStatus.java) · [Bài 11](#bai-11)
- [`services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStore.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/domain/PaymentStore.java) · [Bài 9](#bai-9)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/DemoEvents.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/DemoEvents.java) · [Bài 16](#bai-16)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClient.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClient.java) · [Bài 16](#bai-16)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/json/Json.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/json/Json.java) · [Bài 8](#bai-8)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/DatabaseConnections.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/DatabaseConnections.java) · [Bài 10](#bai-10)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStore.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStore.java) · [Bài 9](#bai-9)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentQueries.java) · [Bài 9](#bai-9), [Bài 10](#bai-10), [Bài 13](#bai-13)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStore.java) · [Bài 9](#bai-9), [Bài 10](#bai-10), [Bài 11](#bai-11), [Bài 15](#bai-15)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/StorageConfiguration.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/persistence/StorageConfiguration.java) · [Bài 10](#bai-10)
- [`services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/processor/SimulatedPaymentProcessor.java`](../../services/payment/src/main/java/vn/ptecommerce/payment/infrastructure/processor/SimulatedPaymentProcessor.java) · [Bài 10](#bai-10)
- [`services/payment/src/main/resources/application.yml`](../../services/payment/src/main/resources/application.yml) · [Bài 16](#bai-16)
- [`services/payment/src/main/resources/payment-schema.sql`](../../services/payment/src/main/resources/payment-schema.sql) · [Bài 10](#bai-10), [Bài 11](#bai-11)

### Payment · Test

- [`services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentControllerTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentControllerTest.java) · [Bài 18](#bai-18)
- [`services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestHost.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestHost.java) · [Bài 19](#bai-19)
- [`services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestServer.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/api/PaymentTestServer.java) · [Bài 18](#bai-18)
- [`services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentFingerprintTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentFingerprintTest.java) · [Bài 18](#bai-18)
- [`services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentServiceTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/application/PaymentServiceTest.java) · [Bài 11](#bai-11), [Bài 21](#bai-21)
- [`services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClientTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/discovery/RegistryClientTest.java) · [Bài 19](#bai-19)
- [`services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStoreTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/MemoryPaymentStoreTest.java) · [Bài 18](#bai-18)
- [`services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentStoreContract.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PaymentStoreContract.java) · [Bài 18](#bai-18)
- [`services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStoreTest.java`](../../services/payment/src/test/java/vn/ptecommerce/payment/infrastructure/persistence/PostgresPaymentStoreTest.java) · [Bài 18](#bai-18)

### Kiểm thử tích hợp

- [`tests/helpers/java-order.js`](../../tests/helpers/java-order.js) · [Bài 19](#bai-19)
- [`tests/helpers/java-payment.js`](../../tests/helpers/java-payment.js) · [Bài 19](#bai-19)
- [`tests/order-payment.test.js`](../../tests/order-payment.test.js) · [Bài 1](#bai-1), [Bài 7](#bai-7), [Bài 9](#bai-9), [Bài 10](#bai-10), [Bài 12](#bai-12), [Bài 14](#bai-14), [Bài 15](#bai-15), [Bài 19](#bai-19), [Bài 21](#bai-21)
