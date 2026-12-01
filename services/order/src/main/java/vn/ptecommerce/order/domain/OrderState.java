package vn.ptecommerce.order.domain;

public enum OrderState {
    CREATED, PRICED, RESERVED, PAYMENT_PENDING, PAID,
    COMPLETED, FAILED, REFUND_PENDING, REFUNDED;

    public boolean isTerminal() {
        return this == COMPLETED || this == FAILED || this == REFUNDED;
    }

    public boolean canMoveTo(OrderState nextState) {
        return switch (this) {
            case CREATED -> nextState == PRICED || nextState == FAILED;
            case PRICED -> nextState == RESERVED || nextState == FAILED;
            case RESERVED -> nextState == PAYMENT_PENDING || nextState == FAILED;
            case PAYMENT_PENDING -> nextState == PAID || nextState == FAILED;
            case PAID -> nextState == COMPLETED || nextState == REFUND_PENDING;
            case REFUND_PENDING -> nextState == REFUNDED;
            default -> false;
        };
    }
}
