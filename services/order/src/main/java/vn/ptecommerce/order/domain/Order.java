package vn.ptecommerce.order.domain;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** A persisted snapshot. Each driver works on its own copy, protected by a store lease. */
public final class Order {
    public String orderId;
    public String clientKey;
    public String requestHash;
    public String customerId;
    public OrderState state;
    public String failureReason;
    public List<OrderItem> items = new ArrayList<>();
    public Long totalAmount;
    public String currency;
    public Reservation reservation;
    public OrderPayment payment;
    public String lastError;
    public List<OrderHistory> history = new ArrayList<>();
    public String createdAt;
    public String updatedAt;

    public static Order create(String customerId, List<OrderItem> items, PaymentMethod method,
                               String requestHash, String clientKey, Instant now) {
        Order order = new Order();
        String uniqueId = UUID.randomUUID().toString().replace("-", "");
        order.orderId = "ord_" + uniqueId.substring(0, 16);
        order.customerId = customerId;
        order.items = new ArrayList<>(items);
        order.payment = new OrderPayment(method, null, null);
        order.requestHash = requestHash;
        order.clientKey = clientKey;
        order.state = OrderState.CREATED;
        order.createdAt = now.toString();
        order.updatedAt = order.createdAt;
        order.history.add(new OrderHistory(order.createdAt, OrderState.CREATED, null));
        return order;
    }

    public Order copy() {
        Order copy = new Order();
        copy.orderId = orderId;
        copy.clientKey = clientKey;
        copy.requestHash = requestHash;
        copy.customerId = customerId;
        copy.state = state;
        copy.failureReason = failureReason;
        copy.items = new ArrayList<>(items);
        copy.totalAmount = totalAmount;
        copy.currency = currency;
        copy.reservation = reservation;
        copy.payment = payment;
        copy.lastError = lastError;
        copy.history = new ArrayList<>(history);
        copy.createdAt = createdAt;
        copy.updatedAt = updatedAt;
        return copy;
    }

    public void moveTo(OrderState nextState, String note, Instant now) {
        if (!state.canMoveTo(nextState)) {
            throw new IllegalStateException("Invalid order transition: " + state + " -> " + nextState);
        }

        state = nextState;
        lastError = null;
        updatedAt = now.toString();
        history.add(new OrderHistory(updatedAt, state, note));
    }

    public void waitForRetry(String message, Instant now) {
        lastError = message;
        updatedAt = now.toString();
    }

    public void assertSameRequest(Order incoming) {
        String originalHash = requestHash;
        if (originalHash == null || originalHash.isEmpty()) {
            originalHash = OrderFingerprint.of(customerId, items, payment.method());
        }

        if (!originalHash.equals(incoming.requestHash)) {
            throw new OrderException(OrderException.Code.IDEMPOTENCY_KEY_MISMATCH,
                    "Idempotency-Key was used with a different order");
        }
    }
}
