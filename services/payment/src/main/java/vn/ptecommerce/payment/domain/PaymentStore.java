package vn.ptecommerce.payment.domain;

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
            long leaseMs
    ) {}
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

    /** Acquire a new key or an expired processing lease; otherwise return the existing payment. */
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
