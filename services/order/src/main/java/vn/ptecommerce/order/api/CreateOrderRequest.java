package vn.ptecommerce.order.api;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.List;

import vn.ptecommerce.order.application.CreateOrderCommand;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;

/** Parse transport data explicitly; never silently round fractional quantities. */
final class CreateOrderRequest {
    private CreateOrderRequest() {}

    static CreateOrderCommand parse(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw invalid("body must be a JSON object");
        }

        JsonNode itemNodes = body.get("items");
        if (itemNodes == null || !itemNodes.isArray() || itemNodes.isEmpty() || itemNodes.size() > 50) {
            throw invalid("items must be a non-empty array (max 50)");
        }

        List<OrderItem> items = new ArrayList<>();
        for (JsonNode item : itemNodes) {
            String sku = text(item.get("sku"));
            long quantity = quantity(item.get("quantity"));
            items.add(new OrderItem(sku, quantity));
        }

        JsonNode payment = body.path("payment");
        String token = text(payment.get("token"));
        String type = text(payment.get("type"));
        JsonNode typeNode = payment.get("type");
        if (typeNode != null && !typeNode.isNull() && !typeNode.isTextual()) {
            throw invalid("payment.type must be a string");
        }

        String customerId = text(body.get("customerId"));
        PaymentMethod method = new PaymentMethod(type, token);
        return new CreateOrderCommand(customerId, items, method);
    }

    private static long quantity(JsonNode node) {
        if (node != null && node.isNumber()) {
            try {
                return node.decimalValue().longValueExact();
            } catch (ArithmeticException exception) {
                throw invalid("item.quantity must be a positive safe integer");
            }
        }
        throw invalid("item.quantity must be a positive safe integer");
    }

    private static String text(JsonNode node) {
        if (node == null || !node.isTextual()) {
            return null;
        }
        return node.textValue();
    }

    private static OrderException invalid(String message) {
        return new OrderException(OrderException.Code.BAD_REQUEST, message);
    }
}
