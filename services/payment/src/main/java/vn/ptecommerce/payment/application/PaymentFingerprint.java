package vn.ptecommerce.payment.application;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Stable request hashes, compatible with keys stored by the previous Node.js service. */
final class PaymentFingerprint {
    private PaymentFingerprint() {}

    static String of(ChargeCommand request) {
        // chargeBefore controls first admission only; retries keep the same financial fingerprint.
        String normalizedJson = "{\"amount\":" + request.amount()
                + ",\"currency\":" + quote(request.currency())
                + ",\"method\":{\"token\":" + quote(request.method().token())
                + ",\"type\":" + quote(request.method().type())
                + "},\"orderId\":" + quote(request.orderId()) + "}";
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(normalizedJson.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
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
