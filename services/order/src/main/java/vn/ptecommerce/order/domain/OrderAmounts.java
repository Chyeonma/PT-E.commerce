package vn.ptecommerce.order.domain;

import java.util.List;

public final class OrderAmounts {
    // The other services use JSON numbers and JavaScript's exact integer range.
    public static final long MAX_AMOUNT = 9_007_199_254_740_991L;

    private OrderAmounts() {}

    public static long total(List<OrderItem> items) {
        long totalAmount = 0;

        for (OrderItem item : items) {
            Long unitPrice = item.unitPrice();
            if (unitPrice == null || unitPrice <= 0 || item.quantity() <= 0) {
                throw invalidTotal();
            }

            try {
                long lineAmount = Math.multiplyExact(unitPrice, item.quantity());
                totalAmount = Math.addExact(totalAmount, lineAmount);
            } catch (ArithmeticException exception) {
                throw invalidTotal();
            }

            if (totalAmount > MAX_AMOUNT) {
                throw invalidTotal();
            }
        }

        if (totalAmount <= 0) {
            throw invalidTotal();
        }

        return totalAmount;
    }

    private static OrderException invalidTotal() {
        return new OrderException(OrderException.Code.INVALID_TOTAL_AMOUNT,
                "order total must be a positive safe integer");
    }
}
