package vn.ptecommerce.order.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import vn.ptecommerce.order.application.CreateOrderCommand;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.domain.OrderException;
import vn.ptecommerce.order.infrastructure.json.Json;

public final class OrderHttpServer implements AutoCloseable {
    private static final int MAX_BODY_BYTES = 1024 * 1024;

    private final HttpServer server;
    private final ExecutorService executor;
    private final OrderOrchestrator orchestrator;
    private final String instanceId;

    public OrderHttpServer(InetSocketAddress address, OrderOrchestrator orchestrator, String instanceId) throws IOException {
        this.orchestrator = orchestrator;
        this.instanceId = instanceId;
        server = HttpServer.create(address, 0);
        executor = Executors.newVirtualThreadPerTaskExecutor();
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
            } catch (OrderException exception) {
                int status = switch (exception.code()) {
                    case BAD_REQUEST -> 400;
                    case IDEMPOTENCY_KEY_MISMATCH -> 422;
                    case NOT_FOUND -> 404;
                    default -> 500;
                };
                String code = exception.code().name().toLowerCase(Locale.ROOT);
                sendError(exchange, status, code, exception.getMessage());
            } catch (RequestException exception) {
                sendError(exchange, exception.status, "bad_request", exception.getMessage());
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                sendError(exchange, 503, "service_unavailable", "request interrupted");
            } catch (RuntimeException exception) {
                System.getLogger(getClass().getName()).log(System.Logger.Level.ERROR, "Order request failed", exception);
                sendError(exchange, 500, "internal_error", "internal server error");
            }
        }
    }

    private void route(HttpExchange exchange) throws IOException, InterruptedException {
        String path = exchange.getRequestURI().getPath();
        String method = exchange.getRequestMethod();

        if (path.equals("/health")) {
            send(exchange, 200, Map.of("status", "ok", "instanceId", instanceId));
            return;
        }
        if (path.equals("/orders") && method.equals("POST")) {
            createOrder(exchange);
            return;
        }
        if (path.startsWith("/orders/") && method.equals("GET")) {
            String orderId = path.substring("/orders/".length());
            if (!orderId.isEmpty() && !orderId.contains("/")) {
                send(exchange, 200, OrderResponse.from(orchestrator.get(orderId)));
                return;
            }
        }

        sendError(exchange, 404, "not_found", "unknown path");
    }

    private void createOrder(HttpExchange exchange) throws IOException, InterruptedException {
        String clientKey = exchange.getRequestHeaders().getFirst("Idempotency-Key");
        if (clientKey == null || clientKey.isBlank()) {
            sendError(exchange, 400, "idempotency_key_required", "Idempotency-Key header is required");
            return;
        }

        JsonNode body = readBody(exchange);
        CreateOrderCommand command = CreateOrderRequest.parse(body);
        OrderOrchestrator.CreateResult result = orchestrator.create(command, clientKey);

        int status = 201;
        if (!result.order().state.isTerminal()) {
            status = 202;
        } else if (result.replayed()) {
            status = 200;
        }
        if (result.replayed()) {
            exchange.getResponseHeaders().set("Idempotent-Replayed", "true");
        }

        exchange.getResponseHeaders().set("X-Order-Id", result.order().orderId);
        send(exchange, status, OrderResponse.from(result.order()));
    }

    private JsonNode readBody(HttpExchange exchange) throws IOException {
        byte[] body = exchange.getRequestBody().readNBytes(MAX_BODY_BYTES + 1);
        if (body.length > MAX_BODY_BYTES) {
            throw new RequestException(413, "body too large");
        }
        try {
            return Json.read(body);
        } catch (IOException exception) {
            throw new RequestException(400, "invalid JSON body");
        }
    }

    private void sendError(HttpExchange exchange, int status, String code, String message) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", code);
        body.put("message", message);
        body.put("requestId", exchange.getRequestHeaders().getFirst("X-Request-Id"));
        send(exchange, status, body);
    }

    private void send(HttpExchange exchange, int status, Object body) throws IOException {
        byte[] bytes = Json.write(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
    }

    @Override
    public void close() {
        server.stop(1);
        executor.shutdown();
        try {
            if (!executor.awaitTermination(10, TimeUnit.SECONDS)) {
                executor.shutdownNow();
            }
        } catch (InterruptedException exception) {
            executor.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    private static final class RequestException extends RuntimeException {
        private final int status;

        private RequestException(int status, String message) {
            super(message);
            this.status = status;
        }
    }
}
