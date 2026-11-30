package vn.ptecommerce.payment;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class PaymentHttpServer implements AutoCloseable {
    private static final int MAX_BODY_BYTES = 1024 * 1024;
    private final HttpServer server;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final PaymentStore store;
    private final PaymentService service;
    private final String instanceId;

    PaymentHttpServer(InetSocketAddress address, PaymentStore store, String instanceId,
                      long processingMs, long leaseMs, boolean enableFaults) throws IOException {
        this.store = store;
        this.instanceId = instanceId;
        service = new PaymentService(store, instanceId, processingMs, leaseMs, enableFaults);
        server = HttpServer.create(address, 128);
        server.setExecutor(executor);
        server.createContext("/", this::handle);
    }

    void start() { server.start(); }
    int port() { return server.getAddress().getPort(); }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            exchange.getResponseHeaders().set("X-Instance-Id", instanceId);
            try {
                route(exchange);
            } catch (ApiException e) {
                if (e.error.equals("idempotency_in_progress")) exchange.getResponseHeaders().set("Retry-After", "1");
                Map<String, Object> body = Json.object("error", e.error, "message", e.getMessage());
                body.putAll(e.extra);
                body.put("requestId", exchange.getRequestHeaders().getFirst("X-Request-Id"));
                send(exchange, e.status, body);
            } catch (Exception e) {
                if (e instanceof InterruptedException) Thread.currentThread().interrupt();
                System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING, "Payment request failed", e);
                send(exchange, 500, Json.object("error", "internal_error", "message", "unexpected error",
                        "requestId", exchange.getRequestHeaders().getFirst("X-Request-Id")));
            }
        }
    }

    private void route(HttpExchange ex) throws Exception {
        String path = ex.getRequestURI().getPath();
        String method = ex.getRequestMethod();
        String[] parts = Arrays.stream(path.split("/")).filter(s -> !s.isEmpty()).toArray(String[]::new);
        if (path.equals("/health")) { send(ex, 200, Map.of("status", "ok", "instanceId", instanceId)); return; }
        if (parts.length == 0 || !parts[0].equals("payments")) throw notFound();
        if (parts.length == 1 && method.equals("POST")) {
            String key = ex.getRequestHeaders().getFirst("Idempotency-Key");
            // Preserve the required-key error even for malformed bodies.
            if (key == null || key.isEmpty()) throw new ApiException(400, "idempotency_key_required", "Idempotency-Key header is required");
            PaymentService.Charge charge = service.charge(key, readBody(ex));
            if (charge.dropResponse()) return; // Close before headers: simulate losing the committed result.
            if (charge.replayed()) ex.getResponseHeaders().set("Idempotent-Replayed", "true");
            PaymentRecord payment = charge.payment();
            if (payment.status().equals("FAILED")) {
                send(ex, 402, Json.object("error", "payment_declined", "message", payment.failureCode(),
                        "payment", payment.view(), "requestId", ex.getRequestHeaders().getFirst("X-Request-Id")));
            } else {
                send(ex, 201, payment.view());
            }
            return;
        }
        if (parts.length == 1 && method.equals("GET")) {
            String orderId = query(ex, "orderId");
            if (orderId == null || orderId.isEmpty()) throw new ApiException(400, "bad_request", "orderId query parameter is required");
            send(ex, 200, Json.object("orderId", orderId, "payments", store.listByOrder(orderId).stream().map(PaymentRecord::view).toList()));
            return;
        }
        if (parts.length == 2 && parts[1].equals("_ledger") && method.equals("GET")) {
            String orderId = query(ex, "orderId");
            var entries = store.ledgerFor(orderId);
            send(ex, 200, Json.object("orderId", orderId, "entries", entries,
                    "charges", entries.stream().filter(e -> e.kind().equals("charge")).count(),
                    "refunds", entries.stream().filter(e -> e.kind().equals("refund")).count()));
            return;
        }
        if (parts.length == 2 && method.equals("GET")) {
            PaymentRecord payment = store.get(parts[1]);
            if (payment == null) throw new ApiException(404, "not_found", "payment " + parts[1] + " not found");
            send(ex, 200, payment.view());
            return;
        }
        if (parts.length == 3 && parts[2].equals("refund") && method.equals("POST")) {
            var refund = store.refund(parts[1]);
            if (refund.payment() == null) throw new ApiException(404, "not_found", "payment " + parts[1] + " not found");
            if (refund.error() != null) throw new ApiException(409, refund.error(), "payment is " + refund.payment().status(),
                    Map.of("payment", refund.payment().view()));
            send(ex, 200, refund.payment().view());
            return;
        }
        throw notFound();
    }

    private static JsonNode readBody(HttpExchange ex) throws IOException {
        byte[] bytes = ex.getRequestBody().readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) throw new ApiException(413, "bad_request", "body too large");
        if (bytes.length == 0) return Json.MAPPER.createObjectNode();
        JsonNode body;
        try { body = Json.read(bytes); } catch (IOException e) { throw new ApiException(400, "bad_request", "invalid JSON body"); }
        if (body == null || !body.isObject()) throw new ApiException(400, "bad_request", "body must be a JSON object");
        return body;
    }

    private static String query(HttpExchange ex, String key) {
        String raw = ex.getRequestURI().getRawQuery();
        if (raw == null) return null;
        for (String part : raw.split("&")) {
            String[] pair = part.split("=", 2);
            try {
                if (URLDecoder.decode(pair[0], StandardCharsets.UTF_8).equals(key)) {
                    return pair.length == 2 ? URLDecoder.decode(pair[1], StandardCharsets.UTF_8) : "";
                }
            } catch (IllegalArgumentException e) { throw new ApiException(400, "bad_request", "invalid query string"); }
        }
        return null;
    }

    private static ApiException notFound() { return new ApiException(404, "not_found", "unknown path"); }

    private static void send(HttpExchange ex, int status, Object body) throws IOException {
        byte[] bytes = Json.write(body).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(status, bytes.length);
        ex.getResponseBody().write(bytes);
    }

    @Override public void close() {
        server.stop(0);
        executor.shutdownNow();
    }
}
