package vn.ptecommerce.order.api;

import java.util.List;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderHistory;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.domain.Reservation;

/** Public API projection: tokens, request hashes and lease details never leave the service. */
public record OrderResponse(String orderId, String customerId, OrderState state, String failureReason,
                            List<OrderItem> items, Long totalAmount, String currency, Reservation reservation,
                            PublicPayment payment, String lastError, List<OrderHistory> history,
                            String createdAt, String updatedAt) {
    public record PublicPayment(String type, String paymentId, String status) {}

    public static OrderResponse from(Order order) {
        PublicPayment payment = new PublicPayment(order.payment.method().type(),
                order.payment.paymentId(), order.payment.status());
        return new OrderResponse(order.orderId, order.customerId, order.state, order.failureReason,
                order.items, order.totalAmount, order.currency, order.reservation, payment,
                order.lastError, order.history, order.createdAt, order.updatedAt);
    }
}
