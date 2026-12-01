package vn.ptecommerce.order.application;

public record OrderSettings(long leaseMs, double reservationTtlSeconds, long paymentSafetyMarginMs,
                            int attempts, long retryDelayMs, long reconcileIntervalMs, long reconcileMinAgeMs) {
    public OrderSettings {
        if (leaseMs <= 0 || attempts <= 0 || retryDelayMs < 0 || paymentSafetyMarginMs < 0
                || reconcileIntervalMs <= 0 || reconcileMinAgeMs < 0
                || !Double.isFinite(reservationTtlSeconds) || reservationTtlSeconds <= 0) {
            throw new IllegalArgumentException("Invalid Order settings");
        }
    }

    public static OrderSettings defaults() {
        return new OrderSettings(15000, 30, 1000, 3, 200, 5000, 3000);
    }
}
