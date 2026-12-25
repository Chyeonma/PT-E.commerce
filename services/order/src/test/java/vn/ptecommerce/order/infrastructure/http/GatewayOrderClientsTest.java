package vn.ptecommerce.order.infrastructure.http;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import vn.ptecommerce.order.TestOrders;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.Reservation;
import vn.ptecommerce.order.infrastructure.json.Json;

class GatewayOrderClientsTest {
    private HttpServer gateway;
    private GatewayOrderClients clients;
    private final AtomicInteger status = new AtomicInteger(200);
    private final AtomicReference<String> reply = new AtomicReference<>("{}");
    private final AtomicReference<String> orderHeader = new AtomicReference<>();
    private final AtomicReference<String> key = new AtomicReference<>();
    private final AtomicReference<String> requestBody = new AtomicReference<>();
    private final AtomicReference<String> requestPath = new AtomicReference<>();

    @BeforeEach void start() throws Exception {
        gateway = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        gateway.createContext("/", exchange -> {
            try (exchange) {
                orderHeader.set(exchange.getRequestHeaders().getFirst("X-Order-Id"));
                key.set(exchange.getRequestHeaders().getFirst("Idempotency-Key"));
                requestBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                requestPath.set(exchange.getRequestURI().getRawPath());
                byte[] response = reply.get().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status.get(), response.length);
                exchange.getResponseBody().write(response);
            }
        });
        gateway.start();
        clients = new GatewayOrderClients("http://127.0.0.1:" + gateway.getAddress().getPort(), Duration.ofSeconds(1));
    }

    @AfterEach void close() {
        clients.close();
        gateway.stop(0);
    }

    @Test void carriesStableKeysReservationItemsAndPaymentDeadline() throws Exception {
        Order order = TestOrders.order(null);
        order.totalAmount = 20L;
        order.currency = "VND";
        order.reservation = new Reservation("res/one", "2099-01-01T00:00:00Z");
        clients.reserve(order, 30);
        assertEquals(order.orderId + ":reserve", key.get());
        assertFalse(requestBody.get().contains("unitPrice"));
        assertEquals(30, Json.MAPPER.readTree(requestBody.get()).path("ttlSeconds").asInt());

        clients.charge(order);
        assertEquals(order.orderId, orderHeader.get());
        assertEquals(order.orderId + ":pay", key.get());
        assertEquals(order.reservation.expiresAt(), Json.MAPPER.readTree(requestBody.get()).path("chargeBefore").stringValue());
        clients.confirm(order);
        assertEquals("/inventory/reservations/res%2Fone/confirm", requestPath.get());
        assertEquals(order.orderId + ":confirm", key.get());
        clients.getPrice(order.orderId, "P /1");
        assertEquals(order.orderId, orderHeader.get());
        assertEquals("/pricing/prices/P%20%2F1", requestPath.get());
    }

    @Test void distinguishesRetryableErrorsFromDefinitiveRejections() throws Exception {
        for (int code : new int[]{408, 429, 502, 503}) {
            status.set(code);
            assertTrue(clients.getPrice("ord_test", "P1").retryable());
        }
        status.set(409);
        reply.set("{\"error\":\"idempotency_in_progress\"}");
        assertTrue(clients.getPrice("ord_test", "P1").retryable());
        reply.set("{\"error\":\"payment_window_expired\"}");
        assertFalse(clients.getPrice("ord_test", "P1").retryable());
        status.set(422);
        assertFalse(clients.getPrice("ord_test", "P1").retryable());
    }

    @Test void malformedSuccessfulPricesAreNotCoercedOrRounded() throws Exception {
        for (String invalid : new String[]{"not-json", "{\"unitPrice\":1.5,\"currency\":\"VND\"}",
                "{\"unitPrice\":\"10\",\"currency\":\"VND\"}"}) {
            reply.set(invalid);
            var result = clients.getPrice("ord_test", "P1");
            assertEquals(200, result.statusCode());
            assertNull(result.body());
        }
    }

    @Test void declinedPaymentReadsTheNestedPaymentResult() throws Exception {
        status.set(402);
        reply.set("""
                {"error":"payment_declined","payment":{"paymentId":"pay_declined","orderId":"ord_test",
                 "amount":20,"currency":"VND","status":"FAILED","failureCode":"card_declined"}}
                """);
        Order order = TestOrders.order(null);
        order.totalAmount = 20L;
        order.reservation = new Reservation("res", "2099-01-01T00:00:00Z");
        var result = clients.charge(order);
        assertFalse(result.retryable());
        assertEquals("FAILED", result.body().status());
        assertEquals("pay_declined", result.body().paymentId());
    }

    @Test void exactIntegersInDecimalOrExponentNotationAreAccepted() throws Exception {
        for (String number : new String[]{"10.0", "1e1"}) {
            reply.set("{\"unitPrice\":" + number + ",\"currency\":\"VND\"}");
            assertEquals(10L, clients.getPrice("ord_test", "P1").body().unitPrice());
        }
    }
}
