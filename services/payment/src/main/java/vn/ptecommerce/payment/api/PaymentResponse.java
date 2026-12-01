package vn.ptecommerce.payment.api;

import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;

import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;

/** Public API fields. Internal keys, request hashes and leases are never serialized. */
record PaymentResponse(
        String paymentId,
        String orderId,
        long amount,
        String currency,
        PaymentStatus status,
        String failureCode,
        String createdAt,
        String updatedAt
) {
    private static final DateTimeFormatter ISO_MILLIS =
            new DateTimeFormatterBuilder().appendInstant(3).toFormatter();

    static PaymentResponse from(PaymentRecord payment) {
        return new PaymentResponse(
                payment.paymentId(),
                payment.orderId(),
                payment.amount(),
                payment.currency(),
                payment.status(),
                payment.failureCode(),
                ISO_MILLIS.format(payment.createdAt()),
                ISO_MILLIS.format(payment.updatedAt())
        );
    }
}
