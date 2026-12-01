package vn.ptecommerce.order.domain;

public record OrderPayment(PaymentMethod method, String paymentId, String status) {}
