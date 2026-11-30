package vn.ptecommerce.payment;

import java.util.Map;

final class ApiException extends RuntimeException {
    final int status;
    final String error;
    final Map<String, Object> extra;

    ApiException(int status, String error, String message) {
        this(status, error, message, Map.of());
    }

    ApiException(int status, String error, String message, Map<String, Object> extra) {
        super(message);
        this.status = status;
        this.error = error;
        this.extra = extra;
    }
}
