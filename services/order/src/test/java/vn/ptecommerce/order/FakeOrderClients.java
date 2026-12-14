package vn.ptecommerce.order;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import vn.ptecommerce.order.application.OrderClients;
import vn.ptecommerce.order.application.ServiceResponse;
import vn.ptecommerce.order.domain.Order;

public class FakeOrderClients implements OrderClients {
    public final List<String> calls = new ArrayList<>();
    public ServiceResponse<Price> priceResponse;
    public ServiceResponse<ReservationResult> reserveResponse;
    public ServiceResponse<ReservationResult> confirmResponse;
    public ServiceResponse<PaymentResult> chargeResponse;
    public ServiceResponse<PaymentResult> refundResponse;

    public static <T> ServiceResponse<T> success(T body) {
        return new ServiceResponse<>(200, body, null, false);
    }

    @Override
    public ServiceResponse<Price> getPrice(String orderId, String sku) throws InterruptedException {
        calls.add("price");
        if (priceResponse != null) {
            return priceResponse;
        }
        return success(new Price(10L, "VND"));
    }

    @Override
    public ServiceResponse<ReservationResult> reserve(Order order, double ttlSeconds) {
        calls.add("reserve");
        if (reserveResponse != null) {
            return reserveResponse;
        }
        String expiresAt = Instant.now().plusSeconds(30).toString();
        return success(new ReservationResult("res_test", order.orderId, expiresAt, "ACTIVE"));
    }

    @Override
    public ServiceResponse<ReservationResult> confirm(Order order) {
        calls.add("confirm");
        if (confirmResponse != null) {
            return confirmResponse;
        }
        return success(new ReservationResult(order.reservation.reservationId(), order.orderId, null, "CONFIRMED"));
    }

    @Override
    public ServiceResponse<ReservationResult> release(Order order) {
        calls.add("release");
        return success(new ReservationResult(order.reservation.reservationId(), order.orderId, null, "RELEASED"));
    }

    @Override
    public ServiceResponse<PaymentResult> charge(Order order) throws InterruptedException {
        calls.add("charge");
        if (chargeResponse != null) {
            return chargeResponse;
        }
        return success(payment(order, "SUCCEEDED"));
    }

    @Override
    public ServiceResponse<PaymentResult> refund(Order order) {
        calls.add("refund");
        if (refundResponse != null) {
            return refundResponse;
        }
        return success(payment(order, "REFUNDED"));
    }

    public PaymentResult payment(Order order, String status) {
        return new PaymentResult("pay_test", order.orderId, order.totalAmount, order.currency, status, null);
    }
}
