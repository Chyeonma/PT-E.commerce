package vn.ptecommerce.payment;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.util.Map;

record PaymentRecord(String paymentId, String key, String requestHash, String orderId, long amount,
                     String currency, String status, String failureCode, String owner, Instant leaseUntil,
                     Instant createdAt, Instant updatedAt) {
    private static final DateTimeFormatter ISO = new DateTimeFormatterBuilder().appendInstant(3).toFormatter();

    Map<String, Object> view() {
        return Json.object("paymentId", paymentId, "orderId", orderId, "amount", amount, "currency", currency,
                "status", status, "failureCode", failureCode, "createdAt", ISO.format(createdAt),
                "updatedAt", ISO.format(updatedAt));
    }

    PaymentRecord lease(String nextOwner, Instant until, Instant now) {
        return new PaymentRecord(paymentId, key, requestHash, orderId, amount, currency, status, failureCode,
                nextOwner, until, createdAt, now);
    }

    PaymentRecord finish(String nextStatus, String code, Instant now) {
        return new PaymentRecord(paymentId, key, requestHash, orderId, amount, currency, nextStatus, code,
                owner, null, createdAt, now);
    }
}
