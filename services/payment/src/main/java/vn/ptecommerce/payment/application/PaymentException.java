package vn.ptecommerce.payment.application;

import vn.ptecommerce.payment.domain.PaymentRecord;

/** Business failures. The API layer decides which HTTP response each code becomes. */
public final class PaymentException extends RuntimeException {
    public enum Code {
        INVALID_REQUEST,
        IDEMPOTENCY_KEY_REQUIRED,
        IDEMPOTENCY_KEY_MISMATCH,
        IDEMPOTENCY_IN_PROGRESS,
        PAYMENT_WINDOW_EXPIRED,
        NOT_FOUND,
        NOT_REFUNDABLE
    }

    private final Code code;
    private final String paymentId;
    private final PaymentRecord payment;

    public PaymentException(Code code, String message) {
        this(code, message, null, null);
    }

    private PaymentException(Code code, String message, String paymentId, PaymentRecord payment) {
        super(message);
        this.code = code;
        this.paymentId = paymentId;
        this.payment = payment;
    }

    public static PaymentException inProgress(String paymentId) {
        return new PaymentException(Code.IDEMPOTENCY_IN_PROGRESS,
                "a request with this Idempotency-Key is being processed", paymentId, null);
    }

    public static PaymentException notRefundable(PaymentRecord payment) {
        return new PaymentException(Code.NOT_REFUNDABLE, "payment is " + payment.status(), null, payment);
    }

    public Code code() {
        return code;
    }

    public String paymentId() {
        return paymentId;
    }

    public PaymentRecord payment() {
        return payment;
    }
}
