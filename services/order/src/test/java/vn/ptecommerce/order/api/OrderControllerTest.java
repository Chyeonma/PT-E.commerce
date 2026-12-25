package vn.ptecommerce.order.api;

import static org.junit.jupiter.api.Assertions.*;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import vn.ptecommerce.order.FakeOrderClients;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.application.OrderSettings;
import vn.ptecommerce.order.application.ServiceResponse;
import vn.ptecommerce.order.infrastructure.json.Json;
import vn.ptecommerce.order.infrastructure.persistence.MemoryOrderStore;

class OrderControllerTest {
    private static final String BODY = """
            {"customerId":"c1","items":[{"sku":"P1","quantity":2}],"payment":{"token":"tok_ok"}}
            """;

    private OrderTestServer server;
    private FakeOrderClients clients;
    private HttpClient http;

    @BeforeEach void start() throws Exception {
        clients = new FakeOrderClients();
        OrderSettings settings = new OrderSettings(15000, 30, 1000, 1, 0, 5000, 0);
        var orchestrator = new OrderOrchestrator(new MemoryOrderStore(), clients, settings, "java-order", Clock.systemUTC());
        server = new OrderTestServer(orchestrator, "java-order");
        http = HttpClient.newHttpClient();
    }

    @AfterEach void close() {
        http.close();
        server.close();
    }

    private HttpResponse<String> send(String path, String body, String key) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + path));
        request.header("X-Request-Id", "request-test");
        if (key != null) {
            request.header("Idempotency-Key", key);
        }
        if (body == null) {
            request.GET();
        } else {
            request.header("Content-Type", "application/json");
            request.POST(HttpRequest.BodyPublishers.ofString(body));
        }
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test void missingOrBlankKeyRejectsOrderBeforeCallingOtherServices() throws Exception {
        for (String key : new String[]{null, "", "   "}) {
            var response = send("/orders", BODY, key);
            assertEquals(400, response.statusCode());
            var error = Json.MAPPER.readTree(response.body());
            assertEquals("idempotency_key_required", error.path("error").stringValue());
            assertEquals("request-test", error.path("requestId").stringValue());
        }
        assertTrue(clients.calls.isEmpty());
    }

    @Test void createReplayMismatchQueriesAndSecretRedaction() throws Exception {
        var created = send("/orders", BODY, "key");
        assertEquals(201, created.statusCode());
        var body = Json.MAPPER.readTree(created.body());
        assertEquals("COMPLETED", body.path("state").stringValue());
        assertEquals(body.path("orderId").stringValue(), created.headers().firstValue("X-Order-Id").orElseThrow());
        assertEquals("java-order", created.headers().firstValue("X-Instance-Id").orElseThrow());
        for (String secret : new String[]{"tok_ok", "requestHash", "clientKey", "leaseToken"}) {
            assertFalse(created.body().contains(secret));
        }
        var replay = send("/orders", BODY, "key");
        assertEquals(200, replay.statusCode());
        assertEquals(created.body(), replay.body());
        assertEquals("true", replay.headers().firstValue("Idempotent-Replayed").orElseThrow());
        var mismatch = send("/orders", BODY.replace("c1", "c2"), "key");
        assertEquals(422, mismatch.statusCode());
        assertEquals("idempotency_key_mismatch", Json.MAPPER.readTree(mismatch.body()).path("error").stringValue());
        assertEquals(200, send("/orders/" + body.path("orderId").stringValue(), null, null).statusCode());
        assertEquals(404, send("/orders/missing", null, null).statusCode());
        assertEquals(404, send("/missing", null, null).statusCode());
        assertEquals(200, send("/health", null, null).statusCode());
    }

    @Test void malformedBodiesAndFractionalOrUnsafeQuantitiesReturn400() throws Exception {
        for (String invalid : new String[]{"null", "[]", "{", "{}", BODY.replace("quantity\":2", "quantity\":1.0000000000000001"),
                BODY.replace("quantity\":2", "quantity\":\"2\""), BODY.replace("\"c1\"", "123"),
                BODY.replace("quantity\":2", "quantity\":9007199254740992"), BODY.replace("quantity\":2", "quantity\":0"),
                BODY.replace("tok_ok", "").replace("\"token\":\"\"", "\"token\":null")}) {
            var response = send("/orders", invalid, "invalid");
            assertEquals(400, response.statusCode(), invalid);
            assertEquals("request-test", Json.MAPPER.readTree(response.body()).path("requestId").stringValue());
        }
        assertEquals(413, send("/orders", " ".repeat(1024 * 1024 + 1), "large").statusCode());
        assertTrue(clients.calls.isEmpty());
    }

    @Test void unknownPaymentReturns202AndReplayKeepsSameOrder() throws Exception {
        clients.chargeResponse = new ServiceResponse<>(503, null, "unavailable", true);
        var created = send("/orders", BODY, "waiting");
        var replay = send("/orders", BODY, "waiting");
        assertEquals(202, created.statusCode());
        assertEquals(202, replay.statusCode());
        assertEquals(created.body(), replay.body());
        assertEquals("PAYMENT_PENDING", Json.MAPPER.readTree(created.body()).path("state").stringValue());
    }
}
