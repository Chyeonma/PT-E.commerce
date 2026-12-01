package vn.ptecommerce.order.application;

public record ServiceResponse<T>(int statusCode, T body, String errorCode, boolean retryable) {
    public boolean isSuccessful() {
        return statusCode == 200 || statusCode == 201;
    }

    public String describe() {
        if (statusCode == 0) {
            return "network unavailable";
        }
        if (errorCode == null) {
            return "HTTP " + statusCode;
        }
        return "HTTP " + statusCode + " " + errorCode;
    }
}
