package vn.ptecommerce.payment.domain;

public record PaymentMethod(String type, String token) {
    public PaymentMethod {
        if (type == null || type.isEmpty()) {
            type = "card";
        }
    }
}
