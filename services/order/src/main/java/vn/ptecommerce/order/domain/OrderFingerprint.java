package vn.ptecommerce.order.domain;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;

/** Preserve the original Node.js JSON field order and escaping for existing idempotency keys. */
public final class OrderFingerprint {
    private OrderFingerprint() {}

    public static String of(String customerId, List<OrderItem> items, PaymentMethod method) {
        StringBuilder normalized = new StringBuilder();
        normalized.append("{\"customerId\":").append(quote(customerId));
        normalized.append(",\"items\":[");

        for (int index = 0; index < items.size(); index++) {
            if (index > 0) {
                normalized.append(',');
            }
            OrderItem item = items.get(index);
            normalized.append("{\"sku\":").append(quote(item.sku()));
            normalized.append(",\"quantity\":").append(item.quantity()).append('}');
        }

        normalized.append("],\"method\":{\"type\":").append(quote(method.type()));
        normalized.append(",\"token\":").append(quote(method.token())).append("}}");

        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = normalized.toString().getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(digest.digest(bytes));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    // Preserve JSON.stringify escaping exactly; changing these bytes invalidates old keys.
    private static String quote(String value) {
        StringBuilder result = new StringBuilder("\"");
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> result.append("\\\"");
                case '\\' -> result.append("\\\\");
                case '\b' -> result.append("\\b");
                case '\f' -> result.append("\\f");
                case '\n' -> result.append("\\n");
                case '\r' -> result.append("\\r");
                case '\t' -> result.append("\\t");
                default -> {
                    if (Character.isHighSurrogate(character) && index + 1 < value.length()
                            && Character.isLowSurrogate(value.charAt(index + 1))) {
                        result.append(character).append(value.charAt(++index));
                    } else if (character < 32 || Character.isSurrogate(character)) {
                        result.append("\\u").append(HexFormat.of().toHexDigits(character));
                    } else {
                        result.append(character);
                    }
                }
            }
        }
        return result.append('"').toString();
    }
}
