package vn.ptecommerce.order.application;

import java.time.Clock;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

import vn.ptecommerce.order.application.OrderClients.PaymentResult;
import vn.ptecommerce.order.application.OrderClients.Price;
import vn.ptecommerce.order.application.OrderClients.ReservationResult;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderAmounts;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.OrderPayment;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.domain.Reservation;

/** Mỗi trạng thái của đơn quyết định bước tiếp theo trong quy trình đặt hàng. */
public final class OrderWorkflow {
    public enum Progress { CONTINUE, WAIT }

    private final OrderClients clients;
    private final OrderSettings settings;
    private final Clock clock;

    public OrderWorkflow(OrderClients clients, OrderSettings settings, Clock clock) {
        this.clients = clients;
        this.settings = settings;
        this.clock = clock;
    }

    // CONTINUE chạy tiếp sau khi lưu. WAIT giữ nguyên bước để OrderReconciler thử lại.
    public Progress nextStep(Order order, OrderLease lease) throws InterruptedException {
        return switch (order.state) {
            case CREATED -> price(order, lease);
            case PRICED -> reserve(order, lease);
            case RESERVED -> checkReservation(order, lease);
            case PAYMENT_PENDING -> pay(order, lease);
            case PAID -> confirm(order, lease);
            case REFUND_PENDING -> refund(order, lease);
            default -> throw new IllegalStateException("Unexpected order state: " + order.state);
        };
    }

    private Progress price(Order order, OrderLease lease) throws InterruptedException {
        List<OrderItem> pricedItems = new ArrayList<>();
        String currency = null;

        for (OrderItem item : order.items) {
            ServiceResponse<Price> response = retry(lease, () -> clients.getPrice(order.orderId, item.sku()));
            if (response.retryable()) {
                return pause(order, "pricing: " + response.describe());
            }
            if (response.statusCode() == 404) {
                return fail(order, "unknown_product", item.sku());
            }

            Price price = response.body();
            if (response.statusCode() != 200 || !validPrice(price)) {
                return fail(order, "pricing_error", "invalid price response");
            }
            if (currency != null && !currency.equals(price.currency())) {
                return fail(order, "mixed_currency", null);
            }

            currency = price.currency();
            pricedItems.add(new OrderItem(item.sku(), item.quantity(), price.unitPrice()));
        }

        try {
            order.totalAmount = OrderAmounts.total(pricedItems);
        } catch (OrderException exception) {
            return fail(order, "invalid_total_amount", exception.getMessage());
        }

        order.items = pricedItems;
        order.currency = currency;
        return move(order, OrderState.PRICED, null);
    }

    private Progress reserve(Order order, OrderLease lease) throws InterruptedException {
        ServiceResponse<ReservationResult> response = retry(lease,
                () -> clients.reserve(order, settings.reservationTtlSeconds()));

        if (response.retryable()) {
            return pause(order, "reserve: " + response.describe());
        }
        if (response.statusCode() == 409 && "out_of_stock".equals(response.errorCode())) {
            return fail(order, "out_of_stock", null);
        }
        if (!response.isSuccessful()) {
            return fail(order, "inventory_error", response.describe());
        }

        ReservationResult reservation = response.body();
        if (reservation == null || isEmpty(reservation.reservationId())
                || !order.orderId.equals(reservation.orderId())) {
            return pause(order, "invalid reservation response");
        }

        Instant expiresAt = readInstant(reservation.expiresAt());
        if (expiresAt == null) {
            return pause(order, "invalid reservation response");
        }

        order.reservation = new Reservation(reservation.reservationId(), expiresAt.toString());
        return move(order, OrderState.RESERVED, null);
    }

    private Progress checkReservation(Order order, OrderLease lease) throws InterruptedException {
        Instant expiresAt = Instant.parse(order.reservation.expiresAt());
        Instant earliestSafeDeadline = clock.instant().plusMillis(settings.paymentSafetyMarginMs());

        if (!expiresAt.isAfter(earliestSafeDeadline)) {
            releaseReservation(order, lease);
            return fail(order, "reservation_expired", "before payment");
        }

        return move(order, OrderState.PAYMENT_PENDING, null);
    }

    private Progress pay(Order order, OrderLease lease) throws InterruptedException {
        ServiceResponse<PaymentResult> response = retry(lease, () -> clients.charge(order));
        if (response.retryable()) {
            // Có thể Payment đã thu tiền nhưng phản hồi bị mất. Lần sau vẫn dùng cùng khóa.
            return pause(order, "payment outcome unknown: " + response.describe());
        }
        if (response.isSuccessful()) {
            PaymentResult payment = response.body();
            if (!paymentMatches(order, payment, "SUCCEEDED")) {
                return pause(order, "invalid payment success response");
            }

            order.payment = new OrderPayment(order.payment.method(), payment.paymentId(), "SUCCEEDED");
            return move(order, OrderState.PAID, null);
        }
        if (response.statusCode() == 402) {
            return handleDecline(order, lease, response.body());
        }
        if (response.statusCode() == 409 && "payment_window_expired".equals(response.errorCode())) {
            releaseReservation(order, lease);
            return fail(order, "reservation_expired", "payment was not started");
        }
        if (response.statusCode() == 422) {
            return pause(order, "payment requires reconciliation: " + response.describe());
        }

        releaseReservation(order, lease);
        return fail(order, "payment_error", response.describe());
    }

    private Progress handleDecline(Order order, OrderLease lease, PaymentResult payment) throws InterruptedException {
        if (!paymentMatches(order, payment, "FAILED")) {
            return pause(order, "invalid payment decline response");
        }

        releaseReservation(order, lease);
        order.payment = new OrderPayment(order.payment.method(), payment.paymentId(), "FAILED");
        return fail(order, "payment_declined", payment.failureCode());
    }

    private Progress confirm(Order order, OrderLease lease) throws InterruptedException {
        ServiceResponse<ReservationResult> response = retry(lease, () -> clients.confirm(order));
        if (response.retryable()) {
            return pause(order, "confirm: " + response.describe());
        }
        if (response.isSuccessful()) {
            ReservationResult reservation = response.body();
            if (reservation == null || !"CONFIRMED".equals(reservation.status())
                    || !order.reservation.reservationId().equals(reservation.reservationId())) {
                return pause(order, "invalid reservation confirmation response");
            }
            return move(order, OrderState.COMPLETED, null);
        }

        // Đã thu tiền nhưng kho từ chối xác nhận. Cần hoàn tiền để bù trừ.
        order.failureReason = response.errorCode();
        if (order.failureReason == null) {
            order.failureReason = "inventory_error";
        }
        return move(order, OrderState.REFUND_PENDING, response.describe());
    }

    private Progress refund(Order order, OrderLease lease) throws InterruptedException {
        ServiceResponse<PaymentResult> response = retry(lease, () -> clients.refund(order));
        PaymentResult payment = response.body();
        boolean refunded = response.statusCode() == 200 && paymentMatches(order, payment, "REFUNDED");

        if (refunded && order.payment.paymentId().equals(payment.paymentId())) {
            order.payment = new OrderPayment(order.payment.method(), payment.paymentId(), "REFUNDED");
            return move(order, OrderState.REFUNDED, null);
        }

        return pause(order, "refund outcome unknown: " + response.describe());
    }

    private void releaseReservation(Order order, OrderLease lease) throws InterruptedException {
        lease.ensureActive();
        ServiceResponse<ReservationResult> response = clients.release(order);
        if (response.statusCode() != 200) {
            System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING,
                    "Reservation release deferred to TTL: " + response.describe());
        }
    }

    private boolean validPrice(Price price) {
        if (price == null || price.unitPrice() == null || price.currency() == null) {
            return false;
        }
        return price.unitPrice() > 0 && price.unitPrice() <= OrderAmounts.MAX_AMOUNT
                && price.currency().matches("[A-Z]{3}");
    }

    private boolean paymentMatches(Order order, PaymentResult payment, String expectedStatus) {
        if (payment == null || isEmpty(payment.paymentId())) {
            return false;
        }
        return order.orderId.equals(payment.orderId())
                && Objects.equals(order.totalAmount, payment.amount())
                && Objects.equals(order.currency, payment.currency())
                && expectedStatus.equals(payment.status());
    }

    private Instant readInstant(String value) {
        if (value == null) {
            return null;
        }
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException exception) {
            return null;
        }
    }

    private boolean isEmpty(String value) {
        return value == null || value.isEmpty();
    }

    private Progress move(Order order, OrderState state, String note) {
        order.moveTo(state, note, clock.instant());
        return Progress.CONTINUE;
    }

    private Progress fail(Order order, String reason, String note) {
        order.failureReason = reason;
        return move(order, OrderState.FAILED, note);
    }

    private Progress pause(Order order, String message) {
        order.waitForRetry(message, clock.instant());
        return Progress.WAIT;
    }

    @FunctionalInterface
    private interface ServiceCall<T> {
        ServiceResponse<T> execute() throws InterruptedException;
    }

    private <T> ServiceResponse<T> retry(OrderLease lease, ServiceCall<T> action) throws InterruptedException {
        for (int attempt = 1; ; attempt++) {
            lease.ensureActive();
            ServiceResponse<T> response = action.execute();
            if (!response.retryable() || attempt >= settings.attempts()) {
                return response;
            }
            Thread.sleep(settings.retryDelayMs() * attempt);
        }
    }
}
