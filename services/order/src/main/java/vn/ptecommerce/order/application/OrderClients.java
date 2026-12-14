package vn.ptecommerce.order.application;

import vn.ptecommerce.order.domain.Order;

/** Typed boundaries for the three services used by the workflow. */
public interface OrderClients extends AutoCloseable {
    record Price(Long unitPrice, String currency) {}
    record ReservationResult(String reservationId, String orderId, String expiresAt, String status) {}
    record PaymentResult(String paymentId, String orderId, Long amount, String currency,
                         String status, String failureCode) {}

    ServiceResponse<Price> getPrice(String orderId, String sku) throws InterruptedException;
    ServiceResponse<ReservationResult> reserve(Order order, double ttlSeconds) throws InterruptedException;
    ServiceResponse<ReservationResult> confirm(Order order) throws InterruptedException;
    ServiceResponse<ReservationResult> release(Order order) throws InterruptedException;
    ServiceResponse<PaymentResult> charge(Order order) throws InterruptedException;
    ServiceResponse<PaymentResult> refund(Order order) throws InterruptedException;

    @Override
    default void close() {}
}
