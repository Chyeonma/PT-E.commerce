package vn.ptecommerce.order.domain;

public final class OrderException extends RuntimeException {
    public enum Code {
        BAD_REQUEST, IDEMPOTENCY_KEY_REQUIRED, IDEMPOTENCY_KEY_MISMATCH, NOT_FOUND, INVALID_TOTAL_AMOUNT
    }

    private final Code code;

    public OrderException(Code code, String message) {
        super(message);
        this.code = code;
    }

    public Code code() {
        return code;
    }
}
