package vn.ptecommerce.payment.application;

import java.util.function.BiConsumer;
import java.util.List;
import java.util.UUID;

import vn.ptecommerce.payment.domain.PaymentProcessor;
import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

/** Payment use cases. Request parsing and HTTP response formatting live outside this class. */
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

    public PaymentService(PaymentStore store, PaymentProcessor processor, String instanceId, long leaseMs,
                             BiConsumer<String, PaymentStatus> onChange) {
        this.store = store;
        this.processor = processor;
        this.instanceId = instanceId;
        this.onChange = onChange;
        this.leaseMs = leaseMs;
    }

    public ChargeResult charge(String idempotencyKey, ChargeCommand request) throws InterruptedException {
        requireIdempotencyKey(idempotencyKey);
        String requestHash = PaymentFingerprint.of(request);
        PaymentStore.NewPayment newPayment = newPayment(idempotencyKey, requestHash, request);
        PaymentStore.ClaimResult claim = store.claimPayment(newPayment);

        if (claim.payment() == null) {
            throw new PaymentException(PaymentException.Code.PAYMENT_WINDOW_EXPIRED,
                    "reservation expired before payment was admitted");
        }
        if (!claim.acquired()) {
            return replayOrReject(claim.payment(), requestHash);
        }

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

    public static void requireIdempotencyKey(String key) {
        if (key == null || key.isEmpty()) {
            throw new PaymentException(PaymentException.Code.IDEMPOTENCY_KEY_REQUIRED,
                    "Idempotency-Key header is required");
        }
    }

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
