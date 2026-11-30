package vn.ptecommerce.payment;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.SQLException;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;

final class PaymentService {
    record Charge(PaymentRecord payment, boolean replayed, boolean dropResponse) {}
    record Input(String orderId, long amount, String currency, String type, String token) {}
    private final PaymentStore store;
    private final String instanceId;
    private final long processingMs;
    private final long leaseMs;
    private final boolean enableFaults;

    PaymentService(PaymentStore store, String instanceId, long processingMs, long leaseMs, boolean enableFaults) {
        this.store = store;
        this.instanceId = instanceId;
        this.processingMs = processingMs;
        this.leaseMs = leaseMs;
        this.enableFaults = enableFaults;
    }

    Charge charge(String key, JsonNode body) throws SQLException, InterruptedException {
        if (key == null || key.isEmpty()) throw new ApiException(400, "idempotency_key_required", "Idempotency-Key header is required");
        Input input = validate(body);
        String hash = fingerprint(input);
        var begin = store.begin(new PaymentStore.NewPayment(key, hash,
                "pay_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16),
                input.orderId(), input.amount(), input.currency(), instanceId, leaseMs));
        PaymentRecord payment = begin.payment();
        if (!begin.acquired()) {
            if (!payment.requestHash().equals(hash)) {
                throw new ApiException(422, "idempotency_key_mismatch", "Idempotency-Key was used with a different request");
            }
            if (!payment.status().equals("PROCESSING")) return new Charge(payment, true, false);
            throw new ApiException(409, "idempotency_in_progress", "a request with this Idempotency-Key is being processed",
                    Map.of("paymentId", payment.paymentId()));
        }
        if (processingMs > 0) Thread.sleep(processingMs);
        String failure = switch (input.token()) {
            case "tok_declined" -> "card_declined";
            case "tok_insufficient" -> "insufficient_funds";
            default -> null;
        };
        PaymentRecord result = store.complete(payment.paymentId(), failure == null, failure);
        return new Charge(result, false, enableFaults && input.token().equals("tok_lost_response"));
    }

    static Input validate(JsonNode body) {
        if (body == null || !body.isObject()) throw new ApiException(400, "bad_request", "body must be a JSON object");
        String orderId = text(body.get("orderId"));
        if (orderId == null || orderId.isEmpty()) throw new ApiException(400, "bad_request", "orderId is required");
        JsonNode amount = body.get("amount");
        long value;
        try {
            if (amount == null || !amount.isNumber()) throw new ArithmeticException();
            value = amount.decimalValue().longValueExact();
            if (value <= 0 || value > 9_007_199_254_740_991L) throw new ArithmeticException();
        } catch (ArithmeticException e) {
            throw new ApiException(400, "bad_request", "amount must be a positive integer (minor units)");
        }
        String currency = text(body.get("currency"));
        if (currency == null || !currency.matches("[A-Z]{3}")) throw new ApiException(400, "bad_request", "currency must be a 3-letter code");
        JsonNode method = body.path("method");
        String token = text(method.get("token"));
        if (token == null) throw new ApiException(400, "bad_request", "method.token is required");
        String type = text(method.get("type"));
        if (type == null || type.isEmpty()) type = "card";
        return new Input(orderId, value, currency, type, token);
    }

    /** Sorted normalized JSON matches service-kit/canonicalJson so old stored keys can be replayed. */
    static String fingerprint(Input input) {
        String normalized = "{\"amount\":" + input.amount() + ",\"currency\":" + canonicalString(input.currency())
                + ",\"method\":{\"token\":" + canonicalString(input.token()) + ",\"type\":" + canonicalString(input.type())
                + "},\"orderId\":" + canonicalString(input.orderId()) + "}";
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(normalized.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // JSON.stringify uses lowercase control escapes and escapes unpaired UTF-16 surrogates.
    // Generic JSON serializers can produce equivalent JSON but a different request hash.
    private static String canonicalString(String value) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\b' -> out.append("\\b");
                case '\f' -> out.append("\\f");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    if (Character.isHighSurrogate(c) && i + 1 < value.length()
                            && Character.isLowSurrogate(value.charAt(i + 1))) {
                        out.append(c).append(value.charAt(++i));
                    } else if (c < 32 || Character.isSurrogate(c)) {
                        out.append("\\u").append(HexFormat.of().toHexDigits(c));
                    } else {
                        out.append(c);
                    }
                }
            }
        }
        return out.append('"').toString();
    }

    private static String text(JsonNode node) { return node != null && node.isTextual() ? node.textValue() : null; }
}
