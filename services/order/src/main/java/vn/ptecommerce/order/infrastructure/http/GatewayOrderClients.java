package vn.ptecommerce.order.infrastructure.http;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import vn.ptecommerce.order.application.OrderClients;
import vn.ptecommerce.order.application.ServiceResponse;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;
import vn.ptecommerce.order.infrastructure.json.Json;

public final class GatewayOrderClients implements OrderClients {
    private final HttpClient http;
    private final String baseUrl;
    private final Duration timeout;

    public GatewayOrderClients(String baseUrl, Duration timeout) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.timeout = timeout;
        http = HttpClient.newBuilder().connectTimeout(timeout).build();
    }

    @Override
    public ServiceResponse<Price> getPrice(String orderId, String sku) throws InterruptedException {
        String path = "/pricing/prices/" + encode(sku);
        return request(orderId, "GET", path, null, null, Price.class);
    }

    @Override
    public ServiceResponse<ReservationResult> reserve(Order order, double ttlSeconds) throws InterruptedException {
        List<ReservationItem> items = new ArrayList<>();
        for (OrderItem item : order.items) {
            items.add(new ReservationItem(item.sku(), item.quantity()));
        }
        ReserveRequest body = new ReserveRequest(order.orderId, items, ttlSeconds);
        return request(order.orderId, "POST", "/inventory/reservations", body, order.orderId + ":reserve", ReservationResult.class);
    }

    @Override
    public ServiceResponse<ReservationResult> confirm(Order order) throws InterruptedException {
        String path = reservationPath(order) + "/confirm";
        OrderReference body = new OrderReference(order.orderId);
        return request(order.orderId, "POST", path, body, order.orderId + ":confirm", ReservationResult.class);
    }

    @Override
    public ServiceResponse<ReservationResult> release(Order order) throws InterruptedException {
        String path = reservationPath(order) + "/release";
        OrderReference body = new OrderReference(order.orderId);
        return request(order.orderId, "POST", path, body, order.orderId + ":release", ReservationResult.class);
    }

    @Override
    public ServiceResponse<PaymentResult> charge(Order order) throws InterruptedException {
        ChargeRequest body = new ChargeRequest(order.orderId, order.totalAmount, order.currency,
                order.payment.method(), order.reservation.expiresAt());
        return request(order.orderId, "POST", "/payments", body, order.orderId + ":pay", PaymentResult.class);
    }

    @Override
    public ServiceResponse<PaymentResult> refund(Order order) throws InterruptedException {
        String path = "/payments/" + encode(order.payment.paymentId()) + "/refund";
        return request(order.orderId, "POST", path, null, order.orderId + ":refund", PaymentResult.class);
    }

    private <T> ServiceResponse<T> request(String orderId, String method, String path,
                                          Object body, String key,
                                          Class<T> responseType) throws InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(baseUrl + path));
        builder.timeout(timeout);
        builder.header("X-Order-Id", orderId);
        if (key != null) {
            builder.header("Idempotency-Key", key);
        }

        HttpRequest.BodyPublisher publisher = HttpRequest.BodyPublishers.noBody();
        if (body != null) {
            builder.header("Content-Type", "application/json");
            String bodyJson = Json.write(body);
            publisher = HttpRequest.BodyPublishers.ofString(bodyJson);
        }
        HttpRequest request = builder.method(method, publisher).build();

        try {
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return decode(response.statusCode(), response.body(), responseType);
        } catch (IOException exception) {
            return new ServiceResponse<>(0, null, null, true);
        }
    }

    private <T> ServiceResponse<T> decode(int statusCode, String body, Class<T> responseType) {
        JsonNode json = null;
        try {
            json = Json.MAPPER.readTree(body);
        } catch (IOException exception) {
            // An unreadable success response remains an unknown outcome in the workflow.
        }

        String errorCode = null;
        T result = null;
        if (json != null && json.isObject()) {
            JsonNode error = json.get("error");
            if (error != null && error.isTextual()) {
                errorCode = error.textValue();
            }

            JsonNode resultJson = json;
            if (statusCode == 402) {
                resultJson = json.path("payment");
            }
            try {
                result = readResult(resultJson, responseType);
            } catch (IOException | IllegalArgumentException exception) {
                result = null;
            }
        }

        boolean retryable = statusCode >= 500 || statusCode == 408 || statusCode == 429;
        if (statusCode == 409 && "idempotency_in_progress".equals(errorCode)) {
            retryable = true;
        }
        return new ServiceResponse<>(statusCode, result, errorCode, retryable);
    }

    private <T> T readResult(JsonNode json, Class<T> responseType) throws IOException {
        if (!json.isObject()) {
            return Json.MAPPER.treeToValue(json, responseType);
        }

        // Accept 10.0 or 1e1 when exactly integral, while rejecting fractional or overflowing values.
        ObjectNode normalized = json.deepCopy();
        for (String field : List.of("amount", "unitPrice")) {
            JsonNode value = normalized.get(field);
            if (value == null || !value.isNumber()) {
                continue;
            }
            try {
                long integer = value.decimalValue().longValueExact();
                normalized.put(field, integer);
            } catch (ArithmeticException exception) {
                throw new IOException("Invalid integer field: " + field, exception);
            }
        }
        return Json.MAPPER.treeToValue(normalized, responseType);
    }

    private String reservationPath(Order order) {
        return "/inventory/reservations/" + encode(order.reservation.reservationId());
    }

    private String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    @Override
    public void close() {
        http.close();
    }

    private record ReservationItem(String sku, long quantity) {}
    private record ReserveRequest(String orderId, List<ReservationItem> items, double ttlSeconds) {}
    private record OrderReference(String orderId) {}
    private record ChargeRequest(String orderId, long amount, String currency,
                                 PaymentMethod method, String chargeBefore) {}
}
