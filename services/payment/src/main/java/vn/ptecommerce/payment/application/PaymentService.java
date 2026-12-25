package vn.ptecommerce.payment.application;

import java.util.List;
import java.util.UUID;
import java.util.function.BiConsumer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import vn.ptecommerce.payment.domain.PaymentProcessor;
import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

@Service
public final class PaymentService {
    public record ChargeResult(PaymentRecord payment, boolean replayed, boolean dropResponse) {}

    private final PaymentStore store;
    private final PaymentProcessor processor;
    private final String instanceId;
    private final BiConsumer<String, PaymentStatus> onChange;
    private final long leaseMs;

    public PaymentService(PaymentStore store, PaymentProcessor processor, String instanceId, long leaseMs) {
        this(store, processor, instanceId, leaseMs, (id, state) -> {});
    }

    @Autowired
    public PaymentService(PaymentStore store, PaymentProcessor processor, String instanceId,
                          @Value("${payment.lease-ms}") long leaseMs, BiConsumer<String, PaymentStatus> onChange) {
        if (leaseMs <= 0) throw new IllegalArgumentException("payment.lease-ms must be positive");
        this.store = store;
        this.processor = processor;
        this.instanceId = instanceId;
        this.onChange = onChange;
        this.leaseMs = leaseMs;
    }

    public ChargeResult charge(String idempotencyKey, ChargeCommand request) throws InterruptedException {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new PaymentException(PaymentException.Code.IDEMPOTENCY_KEY_REQUIRED,
                    "Idempotency-Key header is required");
        }

        // Khóa nhận diện lần thanh toán. Hash phát hiện cùng khóa nhưng khác nội dung.
        String requestHash = PaymentFingerprint.of(request);
        var claim = store.claimPayment(newPayment(idempotencyKey, requestHash, request));
        if (claim.payment() == null) {
            throw new PaymentException(PaymentException.Code.PAYMENT_WINDOW_EXPIRED,
                    "reservation expired before payment was admitted");
        }
        if (!claim.acquired()) {
            return replayOrReject(claim.payment(), requestHash);
        }

        // Chỉ replica giành được quyền xử lý mới gọi bộ mô phỏng thanh toán.
        PaymentProcessor.Result outcome = processor.charge(request.method());
        PaymentRecord completed = store.completeCharge(
                claim.payment().paymentId(), outcome.succeeded(), outcome.failureCode()
        );
        onChange.accept(completed.orderId(), completed.status());
        return new ChargeResult(completed.originalChargeResult(), false, outcome.dropResponse());
    }

    public PaymentRecord refund(String paymentId) {
        PaymentStore.RefundResult result = store.refund(paymentId);
        PaymentRecord payment = requirePayment(result.payment(), paymentId);
        if (payment.status() != PaymentStatus.REFUNDED) {
            throw PaymentException.notRefundable(payment);
        }
        if (result.changed()) {
            onChange.accept(payment.orderId(), payment.status());
        }
        return payment;
    }

    public PaymentRecord get(String paymentId) {
        return requirePayment(store.get(paymentId), paymentId);
    }

    public List<PaymentRecord> listByOrder(String orderId) {
        if (orderId == null || orderId.isEmpty()) {
            throw new PaymentException(PaymentException.Code.INVALID_REQUEST, "orderId query parameter is required");
        }
        return store.listByOrder(orderId);
    }

    public List<PaymentStore.LedgerEntry> ledgerFor(String orderId) {
        return store.ledgerFor(orderId);
    }

    // Khác nội dung → 422. Đang xử lý → 409. Đã xong → trả lại kết quả lần đầu.
    private ChargeResult replayOrReject(PaymentRecord payment, String requestHash) {
        if (!payment.requestHash().equals(requestHash)) {
            throw new PaymentException(PaymentException.Code.IDEMPOTENCY_KEY_MISMATCH,
                    "Idempotency-Key was used with a different request");
        }
        if (payment.status() == PaymentStatus.PROCESSING) {
            throw PaymentException.inProgress(payment.paymentId());
        }
        return new ChargeResult(payment.originalChargeResult(), true, false);
    }

    private PaymentStore.NewPayment newPayment(String key, String hash, ChargeCommand request) {
        String paymentId = "pay_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        return new PaymentStore.NewPayment(
                key, hash, paymentId, request.orderId(), request.amount(), request.currency(), instanceId, leaseMs,
                request.chargeBefore()
        );
    }

    private PaymentRecord requirePayment(PaymentRecord payment, String paymentId) {
        if (payment == null) {
            throw new PaymentException(PaymentException.Code.NOT_FOUND, "payment " + paymentId + " not found");
        }
        return payment;
    }
}
