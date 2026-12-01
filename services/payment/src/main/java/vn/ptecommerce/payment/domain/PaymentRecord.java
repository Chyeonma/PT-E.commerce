package vn.ptecommerce.payment.domain;

import java.time.Instant;

public record PaymentRecord(
        String paymentId,
        String idempotencyKey,
        String requestHash,
        String orderId,
        long amount,
        String currency,
        PaymentStatus status,
        String failureCode,
        String owner,
        Instant leaseUntil,
        Instant createdAt,
        Instant updatedAt,
        Instant completedAt
) {
    public PaymentRecord withLease(String nextOwner, Instant until, Instant now) {
        return new PaymentRecord(
                paymentId, idempotencyKey, requestHash, orderId, amount, currency, status, failureCode,
                nextOwner, until, createdAt, now, completedAt
        );
    }

    public PaymentRecord completeCharge(boolean succeeded, String code, Instant now) {
        PaymentStatus nextStatus = succeeded ? PaymentStatus.SUCCEEDED : PaymentStatus.FAILED;
        return new PaymentRecord(
                paymentId, idempotencyKey, requestHash, orderId, amount, currency, nextStatus, code,
                owner, null, createdAt, now, now
        );
    }

    public PaymentRecord refund(Instant now) {
        return new PaymentRecord(
                paymentId, idempotencyKey, requestHash, orderId, amount, currency, PaymentStatus.REFUNDED, null,
                owner, null, createdAt, now, completedAt
        );
    }

    /** Refunds change the current payment, but retries must replay the original charge result. */
    public PaymentRecord originalChargeResult() {
        if (status == PaymentStatus.PROCESSING || completedAt == null) {
            throw new IllegalStateException("Charge has not completed: " + paymentId);
        }
        PaymentStatus originalStatus = status == PaymentStatus.REFUNDED ? PaymentStatus.SUCCEEDED : status;
        return new PaymentRecord(
                paymentId, idempotencyKey, requestHash, orderId, amount, currency, originalStatus, failureCode,
                owner, null, createdAt, completedAt, completedAt
        );
    }
}
