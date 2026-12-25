package vn.ptecommerce.order.infrastructure.http;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import vn.ptecommerce.order.application.OrderClients;
import vn.ptecommerce.order.application.ServiceResponse;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderItem;
import vn.ptecommerce.order.domain.PaymentMethod;
import vn.ptecommerce.order.infrastructure.json.Json;

public final class GatewayOrderClients implements OrderClients {
    private final HttpClient http;
    private final String baseUrl;
    private final RestClient rest;

    public GatewayOrderClients(String baseUrl, Duration timeout) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        http = HttpClient.newBuilder().connectTimeout(timeout).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(timeout);
        rest = RestClient.builder().requestFactory(factory).build();
    }

    @Override
    public ServiceResponse<Price> getPrice(String orderId, String sku) throws InterruptedException {
        String path = "/pricing/prices/" + encode(sku);
        return request(orderId, HttpMethod.GET, path, null, null, Price.class);
    }

    @Override
    public ServiceResponse<ReservationResult> reserve(Order order, double ttlSeconds) throws InterruptedException {
        List<ReservationItem> items = new ArrayList<>();
        for (OrderItem item : order.items) {
            items.add(new ReservationItem(item.sku(), item.quantity()));
        }
        ReserveRequest body = new ReserveRequest(order.orderId, items, ttlSeconds);
        return request(order.orderId, HttpMethod.POST, "/inventory/reservations", body, order.orderId + ":reserve", ReservationResult.class);
    }

    @Override
    public ServiceResponse<ReservationResult> confirm(Order order) throws InterruptedException {
        String path = reservationPath(order) + "/confirm";
        OrderReference body = new OrderReference(order.orderId);
        return request(order.orderId, HttpMethod.POST, path, body, order.orderId + ":confirm", ReservationResult.class);
    }

    @Override
    public ServiceResponse<ReservationResult> release(Order order) throws InterruptedException {
        String path = reservationPath(order) + "/release";
        OrderReference body = new OrderReference(order.orderId);
        return request(order.orderId, HttpMethod.POST, path, body, order.orderId + ":release", ReservationResult.class);
    }

    @Override
    public ServiceResponse<PaymentResult> charge(Order order) throws InterruptedException {
        ChargeRequest body = new ChargeRequest(order.orderId, order.totalAmount, order.currency,
                order.payment.method(), order.reservation.expiresAt());
        // Mọi lần thử thanh toán cho cùng đơn đều dùng lại khóa này.
        return request(order.orderId, HttpMethod.POST, "/payments", body, order.orderId + ":pay", PaymentResult.class);
    }

    @Override
    public ServiceResponse<PaymentResult> refund(Order order) throws InterruptedException {
        String path = "/payments/" + encode(order.payment.paymentId()) + "/refund";
        return request(order.orderId, HttpMethod.POST, path, null, order.orderId + ":refund", PaymentResult.class);
    }

    private <T> ServiceResponse<T> request(String orderId, HttpMethod method, String path,
                                          Object body, String key,
                                          Class<T> responseType) throws InterruptedException {
        var call = rest.method(method)
                .uri(URI.create(baseUrl + path))
                .header("X-Order-Id", orderId);
        if (key != null) call.header("Idempotency-Key", key);
        if (body != null) {
            call.contentType(MediaType.APPLICATION_JSON)
                    .body(Json.write(body).getBytes(StandardCharsets.UTF_8));
        }
        try {
            // exchange preserves 402, 409 and 422 for the workflow's business decisions.
            return call.exchange((request, response) -> decode(response.getStatusCode().value(),
                    new String(response.getBody().readAllBytes(), StandardCharsets.UTF_8), responseType));
        } catch (ResourceAccessException exception) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
            return new ServiceResponse<>(0, null, null, true);
        }
    }

    private <T> ServiceResponse<T> decode(int statusCode, String body, Class<T> responseType) {
        JsonNode json = null;
        try {
            json = Json.MAPPER.readTree(body);
        } catch (JacksonException exception) {
            // An unreadable success response remains an unknown outcome in the workflow.
        }

        String errorCode = null;
        T result = null;
        if (json != null && json.isObject()) {
            JsonNode error = json.get("error");
            if (error != null && error.isString()) {
                errorCode = error.stringValue();
            }

            JsonNode resultJson = json;
            if (statusCode == 402) {
                resultJson = json.path("payment");
            }
            try {
                result = readResult(resultJson, responseType);
            } catch (IOException | JacksonException | IllegalArgumentException exception) {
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
        if (!(json instanceof ObjectNode object)) {
            return Json.MAPPER.treeToValue(json, responseType);
        }

        // Accept 10.0 or 1e1 when exactly integral, while rejecting fractional or overflowing values.
        ObjectNode normalized = object.deepCopy();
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
