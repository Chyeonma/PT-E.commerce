package vn.ptecommerce.order.domain;

public record OrderHistory(String at, OrderState state, String note) {}
