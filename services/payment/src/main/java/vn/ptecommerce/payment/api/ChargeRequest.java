package vn.ptecommerce.payment.api;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.time.format.DateTimeParseException;

import vn.ptecommerce.payment.application.ChargeCommand;
import vn.ptecommerce.payment.application.PaymentException;
import vn.ptecommerce.payment.domain.PaymentMethod;

/** JSON parsing and conversion into the application command. */
record ChargeRequest(String orderId, long amount, String currency, PaymentMethod method, Instant chargeBefore) {

    static ChargeRequest fromJson(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw badRequest("body must be a JSON object");
        }
        long amount = readAmount(body.get("amount"));
        return new ChargeRequest(text(body.get("orderId")), amount,
                text(body.get("currency")), readMethod(body.path("method")), readDeadline(body.get("chargeBefore")));
    }

    ChargeCommand toCommand() {
        return new ChargeCommand(orderId, amount, currency, method, chargeBefore);
    }

    private static Instant readDeadline(JsonNode node) {
        if (node == null || node.isNull()) return null;
        if (node.isTextual()) {
            try {
                return Instant.parse(node.textValue());
            } catch (DateTimeParseException ignored) {
                // Report invalid transport data as a client error.
            }
        }
        throw badRequest("chargeBefore must be an ISO-8601 instant");
    }

    private static long readAmount(JsonNode node) {
        if (node != null && node.isNumber()) {
            try {
                return node.decimalValue().longValueExact();
            } catch (ArithmeticException ignored) {
                // Fractional values and values outside the long range are invalid.
            }
        }
        throw badRequest("amount must be a positive integer (minor units)");
    }

    private static PaymentMethod readMethod(JsonNode node) {
        return new PaymentMethod(text(node.get("type")), text(node.get("token")));
    }

    private static String text(JsonNode node) {
        return node != null && node.isTextual() ? node.textValue() : null;
    }

    private static PaymentException badRequest(String message) {
        return new PaymentException(PaymentException.Code.INVALID_REQUEST, message);
    }
}
