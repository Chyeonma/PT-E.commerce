package vn.ptecommerce.order.application;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import vn.ptecommerce.order.domain.OrderAmounts;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;

public record CreateOrderCommand(String customerId, List<OrderItem> items, PaymentMethod payment) {
    public CreateOrderCommand {
        if (customerId == null || customerId.isEmpty()) {
            throw invalid("customerId is required");
        }
        if (items == null || items.isEmpty() || items.size() > 50) {
            throw invalid("items must be a non-empty array (max 50)");
        }

        Set<String> seenSkus = new HashSet<>();
        for (OrderItem item : items) {
            if (item == null || item.sku() == null || item.sku().isEmpty()) {
                throw invalid("item.sku is required");
            }
            if (!seenSkus.add(item.sku())) {
                throw invalid("each item must have a unique sku");
            }
            if (item.quantity() <= 0 || item.quantity() > OrderAmounts.MAX_AMOUNT) {
                throw invalid("item.quantity must be a positive safe integer");
            }
        }

        if (payment == null || payment.token() == null) {
            throw invalid("payment.token is required");
        }
        items = List.copyOf(items);
    }

    private static OrderException invalid(String message) {
        return new OrderException(OrderException.Code.BAD_REQUEST, message);
    }
}
