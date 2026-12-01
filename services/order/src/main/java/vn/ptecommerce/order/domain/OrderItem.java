package vn.ptecommerce.order.domain;

public record OrderItem(String sku, long quantity, Long unitPrice) {
    public OrderItem(String sku, long quantity) {
        this(sku, quantity, null);
    }
}
