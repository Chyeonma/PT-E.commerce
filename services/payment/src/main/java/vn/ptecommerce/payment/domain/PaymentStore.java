package vn.ptecommerce.payment.domain;

import java.time.Instant;
import java.util.List;

/** Atomic storage operations shared by all payment replicas. */
public interface PaymentStore extends AutoCloseable {
    record NewPayment(
            String idempotencyKey,
            String requestHash,
            String paymentId,
            String orderId,
            long amount,
            String currency,
            String owner,
            long leaseMs,
            Instant chargeBefore
    ) {
        public NewPayment(String idempotencyKey, String requestHash, String paymentId, String orderId,
                          long amount, String currency, String owner, long leaseMs) {
            this(idempotencyKey, requestHash, paymentId, orderId, amount, currency, owner, leaseMs, null);
        }
    }
    record ClaimResult(PaymentRecord payment, boolean acquired) {}
    record RefundResult(PaymentRecord payment, boolean changed) {}
    record LedgerEntry(String paymentId, String orderId, String kind, long amount, String createdAt) {}

    /** Adapters wrap database-specific failures in this exception. */
    final class StorageException extends RuntimeException {
        public StorageException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    default void init() {}

    /**
     * Admit a new key before its deadline, or resume/replay an existing payment regardless of deadline.
     * Return (null, false) when a new key arrives too late. Admission and the deadline check are atomic.
     */
    ClaimResult claimPayment(NewPayment payment);

    /** Commit the result and its charge ledger entry together, at most once. */
    PaymentRecord completeCharge(String paymentId, boolean succeeded, String failureCode);

    /** Refund only a succeeded payment; concurrent retries must create one refund ledger entry. */
    RefundResult refund(String paymentId);

    PaymentRecord get(String paymentId);
    List<PaymentRecord> listByOrder(String orderId);
    List<LedgerEntry> ledgerFor(String orderId);
    @Override
    default void close() {}
}
