package vn.ptecommerce.payment.api;

import static org.junit.jupiter.api.Assertions.*;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import vn.ptecommerce.payment.application.PaymentService;
import vn.ptecommerce.payment.domain.PaymentStore;
import vn.ptecommerce.payment.infrastructure.json.Json;
import vn.ptecommerce.payment.infrastructure.persistence.MemoryPaymentStore;
import vn.ptecommerce.payment.infrastructure.processor.SimulatedPaymentProcessor;

class PaymentControllerTest {
    private MemoryPaymentStore store;
    private PaymentTestServer first;
    private PaymentTestServer second;
    private HttpClient http;
    private static final String BODY = """
            {"orderId":"ord_test","amount":300000,"currency":"VND","method":{"token":"tok_ok"}}
            """;

    @BeforeEach void init() throws Exception {
        store = new MemoryPaymentStore();
        first = server("pay-A", 0, false);
        second = server("pay-B", 0, false);
        http = HttpClient.newHttpClient();
    }

    private PaymentTestServer server(String id, long delay, boolean faults) throws Exception {
        var processor = new SimulatedPaymentProcessor(delay, faults);
        var service = new PaymentService(store, processor, id, 10000);
        return new PaymentTestServer(service, id);
    }

    @AfterEach void close() {
        if (first != null) first.close();
        if (second != null) second.close();
        if (http != null) http.close();
    }

    private HttpRequest request(PaymentTestServer server, String path, String body, String key) {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + path))
                .header("X-Request-Id", "request-test");
        if (key != null) builder.header("Idempotency-Key", key);
        return body == null ? builder.GET().build() : builder.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
    }

    private HttpResponse<String> send(PaymentTestServer server, String path, String body, String key) throws Exception {
        return http.send(request(server, path, body, key), HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode json(HttpResponse<String> response) throws Exception { return Json.MAPPER.readTree(response.body()); }

    @Test void requiredKeyValidationAndErrorEnvelope() throws Exception {
        var missing = send(first, "/payments", BODY, null);
        assertEquals(400, missing.statusCode());
        assertEquals("idempotency_key_required", json(missing).path("error").stringValue());
        assertEquals("request-test", json(missing).path("requestId").stringValue());
        for (String invalid : new String[]{"null", "[]", "{", BODY.replace("300000", "1.5"),
                BODY.replace("300000", "\"300000\""), BODY.replace("\"tok_ok\"", "123"),
                BODY.replace("300000", "9007199254740992"), BODY.replace("300000", "0"), BODY.replace("VND", "vnd")}) {
            assertEquals(400, send(first, "/payments", invalid, "invalid").statusCode(), invalid);
        }
        assertEquals(413, send(first, "/payments", " ".repeat(1024 * 1024 + 1), "large").statusCode());
        assertEquals(404, send(first, "/missing", null, null).statusCode());
        assertEquals(404, send(first, "/payments/missing", null, null).statusCode());
        assertEquals(400, send(first, "/payments", null, null).statusCode());
    }

    @Test void replayAcrossServersMismatchQueriesAndConcurrentRefund() throws Exception {
        var a = send(first, "/payments", BODY, "key");
        var b = send(second, "/payments", BODY, "key");
        assertEquals(201, a.statusCode());
        assertEquals(a.body(), b.body());
        assertEquals("true", b.headers().firstValue("Idempotent-Replayed").orElseThrow());
        assertEquals("pay-B", b.headers().firstValue("X-Instance-Id").orElseThrow());
        assertFalse(a.body().contains("tok_ok"));
        assertEquals(422, send(second, "/payments", BODY.replace("300000", "1"), "key").statusCode());
        String id = json(a).path("paymentId").stringValue();
        assertEquals(id, json(send(second, "/payments/" + id, null, null)).path("paymentId").stringValue());
        assertEquals(1, json(send(second, "/payments?orderId=ord_test", null, null)).path("payments").size());
        var r1 = http.sendAsync(request(first, "/payments/" + id + "/refund", "{}", null), HttpResponse.BodyHandlers.ofString());
        var r2 = http.sendAsync(request(second, "/payments/" + id + "/refund", "{}", null), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, r1.get().statusCode()); assertEquals(200, r2.get().statusCode());
        var ledger = json(send(first, "/payments/_ledger?orderId=ord_test", null, null));
        assertEquals(1, ledger.path("charges").asInt());
        assertEquals(1, ledger.path("refunds").asInt());
    }

    @Test void concurrentHttpRequestsReturnInProgressAndOneCharge() throws Exception {
        try (var delayed = server("delayed", 400, false)) {
            var responses = new ArrayList<java.util.concurrent.CompletableFuture<HttpResponse<String>>>();
            for (int i = 0; i < 20; i++) responses.add(http.sendAsync(request(delayed, "/payments", BODY, "concurrent"), HttpResponse.BodyHandlers.ofString()));
            int inProgress = 0;
            for (var future : responses) {
                var response = future.get();
                assertTrue(response.statusCode() == 201 || response.statusCode() == 409);
                if (response.statusCode() == 409) {
                    inProgress++;
                    assertEquals("1", response.headers().firstValue("Retry-After").orElseThrow());
                }
            }
            assertTrue(inProgress > 0);
            assertEquals(1, store.ledgerFor("ord_test").size());
            assertEquals("true", send(second, "/payments", BODY, "concurrent").headers().firstValue("Idempotent-Replayed").orElseThrow());
        }
    }

    @Test void declinedResultIsReplayedAndRefundRejected() throws Exception {
        var a = send(first, "/payments", BODY.replace("tok_ok", "tok_declined"), "declined");
        var b = send(second, "/payments", BODY.replace("tok_ok", "tok_declined"), "declined");
        assertEquals(402, a.statusCode()); assertEquals(a.body(), b.body());
        String id = json(a).path("payment").path("paymentId").stringValue();
        var refund = send(second, "/payments/" + id + "/refund", "{}", null);
        assertEquals(409, refund.statusCode());
        assertEquals("not_refundable", json(refund).path("error").stringValue());
        assertEquals("FAILED", json(refund).path("payment").path("status").stringValue());
        assertFalse(refund.body().contains("requestHash"));
        assertFalse(refund.body().contains("idempotencyKey"));
        assertTrue(store.ledgerFor(null).isEmpty());
    }

    @Test void legacyNodeFingerprintAndExistingPaymentRemainReplayable() throws Exception {
        String legacyHash = "6313af600fd7e0b26ac5cb55c50da224c3b8bfc367aff92d191224079d4e0814";
        var old = store.claimPayment(new PaymentStore.NewPayment("old-key", legacyHash, "pay_old_node",
                "ord_test", 300000, "VND", "old-node", 10000));
        store.completeCharge(old.payment().paymentId(), true, null);
        var replay = send(first, "/payments", BODY, "old-key");
        assertEquals(201, replay.statusCode());
        assertEquals("pay_old_node", json(replay).path("paymentId").stringValue());
        assertEquals("true", replay.headers().firstValue("Idempotent-Replayed").orElseThrow());
        assertEquals(1, store.ledgerFor("ord_test").size());
    }

    @Test void fractionalAmountsAreRejectedBeforeTheyCanBeRounded() throws Exception {
        for (String amount : new String[]{"1.0000000000000001", "300000.00000000001",
                "9007199254740990.5", "9007199254740991.1"}) {
            var response = send(first, "/payments", BODY.replace("300000", amount), "fraction-" + amount);
            assertEquals(400, response.statusCode(), amount);
            assertEquals("bad_request", json(response).path("error").stringValue());
        }
        assertTrue(store.ledgerFor(null).isEmpty());
    }

    @Test void exactIntegerAmountsStillAcceptDecimalAndExponentNotation() throws Exception {
        for (String amount : new String[]{"1.0", "3e5", "9007199254740991.0"}) {
            var response = send(first, "/payments", BODY.replace("300000", amount), "exact-" + amount);
            assertEquals(201, response.statusCode(), amount);
        }
    }

    @Test void deadlineRejectsNewChargeButPreservesExistingReplay() throws Exception {
        String expired = BODY.replace("\"orderId\":", "\"chargeBefore\":\"2000-01-01T00:00:00Z\",\"orderId\":");
        var rejected = send(first, "/payments", expired, "late");
        assertEquals(409, rejected.statusCode());
        assertEquals("payment_window_expired", json(rejected).path("error").stringValue());
        assertTrue(store.listByOrder("ord_test").isEmpty());

        var charged = send(first, "/payments", BODY, "admitted");
        var replay = send(second, "/payments", expired, "admitted");
        assertEquals(201, replay.statusCode());
        assertEquals(charged.body(), replay.body());
        assertEquals("true", replay.headers().firstValue("Idempotent-Replayed").orElseThrow());
        assertEquals(1, store.ledgerFor("ord_test").size());

        for (String invalid : new String[]{"\"invalid\"", "123", "{}"}) {
            String body = BODY.replace("\"orderId\":", "\"chargeBefore\":" + invalid + ",\"orderId\":");
            assertEquals(400, send(first, "/payments", body, "invalid-deadline").statusCode());
        }
    }

    @Test void chargeReplayPreservesOriginalBodyAfterRefund() throws Exception {
        var original = send(first, "/payments", BODY, "refund-replay");
        String paymentId = json(original).path("paymentId").stringValue();
        Thread.sleep(20);
        assertEquals(200, send(second, "/payments/" + paymentId + "/refund", "{}", null).statusCode());
        assertEquals("REFUNDED", json(send(first, "/payments/" + paymentId, null, null)).path("status").stringValue());

        var replay = send(second, "/payments", BODY, "refund-replay");
        assertEquals(original.statusCode(), replay.statusCode());
        assertEquals(original.body(), replay.body());
        assertEquals("true", replay.headers().firstValue("Idempotent-Replayed").orElseThrow());
        assertEquals(2, store.ledgerFor("ord_test").size());
    }
}
