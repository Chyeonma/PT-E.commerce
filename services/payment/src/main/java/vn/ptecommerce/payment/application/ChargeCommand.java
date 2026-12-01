package vn.ptecommerce.payment.application;

import java.time.Instant;

import vn.ptecommerce.payment.domain.PaymentMethod;

/** Valid input for the charge use case, regardless of how the caller supplied it. */
public record ChargeCommand(String orderId, long amount, String currency, PaymentMethod method, Instant chargeBefore) {
    // Orders also run in JavaScript, so amounts must fit its exact integer range.
    private static final long MAX_AMOUNT = 9_007_199_254_740_991L;

    public ChargeCommand(String orderId, long amount, String currency, PaymentMethod method) {
        this(orderId, amount, currency, method, null);
    }

    public ChargeCommand {
        if (orderId == null || orderId.isEmpty()) {
            throw invalid("orderId is required");
        }
        if (amount <= 0 || amount > MAX_AMOUNT) {
            throw invalid("amount must be a positive integer (minor units)");
        }
        if (currency == null || !currency.matches("[A-Z]{3}")) {
            throw invalid("currency must be a 3-letter code");
        }
        if (method == null || method.token() == null) {
            throw invalid("method.token is required");
        }
    }

    private static PaymentException invalid(String message) {
        return new PaymentException(PaymentException.Code.INVALID_REQUEST, message);
    }
}
