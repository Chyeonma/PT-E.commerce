package vn.ptecommerce.payment.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import vn.ptecommerce.payment.application.PaymentException;
import vn.ptecommerce.payment.application.PaymentService;
import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;
import vn.ptecommerce.payment.infrastructure.json.Json;

/** HTTP routes and response formatting. All payment operations go through PaymentService. */
public final class PaymentHttpServer implements AutoCloseable {
    private static final int MAX_BODY_BYTES = 1024 * 1024;
    private final HttpServer server;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final PaymentService service;
    private final String instanceId;

    public PaymentHttpServer(InetSocketAddress address, PaymentService service, String instanceId) throws IOException {
        this.instanceId = instanceId;
        this.service = service;
        this.server = HttpServer.create(address, 128);
        server.setExecutor(executor);
        server.createContext("/", this::handle);
    }

    public void start() {
        server.start();
    }

    public int port() {
        return server.getAddress().getPort();
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            exchange.getResponseHeaders().set("X-Instance-Id", instanceId);
            try {
                route(exchange);
            } catch (PaymentException exception) {
                sendPaymentError(exchange, exception);
            } catch (RequestException exception) {
                sendError(exchange, exception.status, exception.error, exception.getMessage(), Map.of());
            } catch (Exception exception) {
                if (exception instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                System.getLogger(getClass().getName()).log(
                        System.Logger.Level.WARNING, "Payment request failed", exception
                );
                sendError(exchange, 500, "internal_error", "unexpected error", Map.of());
            }
        }
    }

    private void route(HttpExchange exchange) throws IOException, InterruptedException {
        String path = exchange.getRequestURI().getPath();
        String method = exchange.getRequestMethod();
        String[] parts = Arrays.stream(path.split("/"))
                .filter(part -> !part.isEmpty())
                .toArray(String[]::new);

        if (path.equals("/health")) {
            send(exchange, 200, new HealthResponse("ok", instanceId));
        } else if (parts.length == 0 || !parts[0].equals("payments")) {
            throw notFound();
        } else if (parts.length == 1 && method.equals("POST")) {
            charge(exchange);
        } else if (parts.length == 1 && method.equals("GET")) {
            listPayments(exchange);
        } else if (parts.length == 2 && parts[1].equals("_ledger") && method.equals("GET")) {
            getLedger(exchange);
        } else if (parts.length == 2 && method.equals("GET")) {
            getPayment(exchange, parts[1]);
        } else if (parts.length == 3 && parts[2].equals("refund") && method.equals("POST")) {
            refund(exchange, parts[1]);
        } else {
            throw notFound();
        }
    }

    /** POST /payments */
    private void charge(HttpExchange exchange) throws IOException, InterruptedException {
        String key = exchange.getRequestHeaders().getFirst("Idempotency-Key");
        // Report the missing key before trying to parse an invalid request body.
        PaymentService.requireIdempotencyKey(key);
        ChargeRequest request = ChargeRequest.fromJson(readBody(exchange));
        PaymentService.ChargeResult result = service.charge(key, request.toCommand());

        if (result.dropResponse()) {
            return; // Demo: close the connection after the charge has committed.
        }
        if (result.replayed()) {
            exchange.getResponseHeaders().set("Idempotent-Replayed", "true");
        }

        PaymentResponse payment = PaymentResponse.from(result.payment());
        if (payment.status() == PaymentStatus.FAILED) {
            send(exchange, 402, new DeclinedPaymentResponse(
                    "payment_declined", payment.failureCode(), payment, requestId(exchange)
            ));
        } else {
            send(exchange, 201, payment);
        }
    }

    /** GET /payments?orderId=... */
    private void listPayments(HttpExchange exchange) throws IOException {
        String orderId = query(exchange, "orderId");
        List<PaymentResponse> payments = service.listByOrder(orderId).stream()
                .map(PaymentResponse::from)
                .toList();
        send(exchange, 200, new PaymentListResponse(orderId, payments));
    }

    /** GET /payments/:paymentId */
    private void getPayment(HttpExchange exchange, String paymentId) throws IOException {
        PaymentRecord payment = service.get(paymentId);
        send(exchange, 200, PaymentResponse.from(payment));
    }

    /** POST /payments/:paymentId/refund */
    private void refund(HttpExchange exchange, String paymentId) throws IOException {
        PaymentRecord payment = service.refund(paymentId);
        send(exchange, 200, PaymentResponse.from(payment));
    }

    /** GET /payments/_ledger?orderId=... */
    private void getLedger(HttpExchange exchange) throws IOException {
        String orderId = query(exchange, "orderId");
        List<PaymentStore.LedgerEntry> entries = service.ledgerFor(orderId);
        long charges = entries.stream().filter(entry -> entry.kind().equals("charge")).count();
        long refunds = entries.stream().filter(entry -> entry.kind().equals("refund")).count();
        send(exchange, 200, new LedgerResponse(orderId, entries, charges, refunds));
    }

    private static JsonNode readBody(HttpExchange exchange) throws IOException {
        byte[] bytes = exchange.getRequestBody().readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) {
            throw new RequestException(413, "bad_request", "body too large");
        }
        if (bytes.length == 0) {
            return Json.MAPPER.createObjectNode();
        }
        try {
            return Json.read(bytes);
        } catch (IOException exception) {
            throw new RequestException(400, "bad_request", "invalid JSON body");
        }
    }

    private static String query(HttpExchange exchange, String key) {
        String rawQuery = exchange.getRequestURI().getRawQuery();
        if (rawQuery == null) {
            return null;
        }
        for (String parameter : rawQuery.split("&")) {
            String[] pair = parameter.split("=", 2);
            try {
                if (URLDecoder.decode(pair[0], StandardCharsets.UTF_8).equals(key)) {
                    return pair.length == 2 ? URLDecoder.decode(pair[1], StandardCharsets.UTF_8) : "";
                }
            } catch (IllegalArgumentException exception) {
                throw new RequestException(400, "bad_request", "invalid query string");
            }
        }
        return null;
    }

    private static String requestId(HttpExchange exchange) {
        return exchange.getRequestHeaders().getFirst("X-Request-Id");
    }

    private static RequestException notFound() {
        return new RequestException(404, "not_found", "unknown path");
    }

    private static void sendPaymentError(HttpExchange exchange, PaymentException exception) throws IOException {
        int status = switch (exception.code()) {
            case INVALID_REQUEST, IDEMPOTENCY_KEY_REQUIRED -> 400;
            case IDEMPOTENCY_KEY_MISMATCH -> 422;
            case IDEMPOTENCY_IN_PROGRESS, NOT_REFUNDABLE, PAYMENT_WINDOW_EXPIRED -> 409;
            case NOT_FOUND -> 404;
        };
        String error = exception.code() == PaymentException.Code.INVALID_REQUEST
                ? "bad_request" : exception.code().name().toLowerCase(Locale.ROOT);
        Map<String, Object> details = new LinkedHashMap<>();
        if (exception.paymentId() != null) {
            details.put("paymentId", exception.paymentId());
        }
        if (exception.payment() != null) {
            details.put("payment", PaymentResponse.from(exception.payment()));
        }
        if (exception.code() == PaymentException.Code.IDEMPOTENCY_IN_PROGRESS) {
            exchange.getResponseHeaders().set("Retry-After", "1");
        }
        sendError(exchange, status, error, exception.getMessage(), details);
    }

    private static void sendError(HttpExchange exchange, int status, String error, String message,
                                  Map<String, Object> details) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", error);
        body.put("message", message);
        body.putAll(details);
        body.put("requestId", requestId(exchange));
        send(exchange, status, body);
    }

    private static void send(HttpExchange exchange, int status, Object body) throws IOException {
        byte[] bytes = Json.write(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
    }

    @Override
    public void close() {
        server.stop(0);
        executor.shutdownNow();
    }

    private static final class RequestException extends RuntimeException {
        private final int status;
        private final String error;

        private RequestException(int status, String error, String message) {
            super(message);
            this.status = status;
            this.error = error;
        }
    }

    private record HealthResponse(String status, String instanceId) {}
    private record DeclinedPaymentResponse(String error, String message, PaymentResponse payment, String requestId) {}
    private record PaymentListResponse(String orderId, List<PaymentResponse> payments) {}
    private record LedgerResponse(String orderId, List<PaymentStore.LedgerEntry> entries, long charges, long refunds) {}
}
