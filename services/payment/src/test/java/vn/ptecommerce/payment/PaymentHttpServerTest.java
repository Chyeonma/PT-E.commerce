package vn.ptecommerce.payment;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PaymentHttpServerTest {
    private MemoryPaymentStore store;
    private PaymentHttpServer first;
    private PaymentHttpServer second;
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

    private PaymentHttpServer server(String id, long delay, boolean faults) throws Exception {
        var server = new PaymentHttpServer(new InetSocketAddress("127.0.0.1", 0), store, id, delay, 10000, faults);
        server.start();
        return server;
    }

    @AfterEach void close() {
        first.close(); second.close(); http.close();
    }

    private HttpRequest request(PaymentHttpServer server, String path, String body, String key) {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + path))
                .header("X-Request-Id", "request-test");
        if (key != null) builder.header("Idempotency-Key", key);
        return body == null ? builder.GET().build() : builder.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
    }

    private HttpResponse<String> send(PaymentHttpServer server, String path, String body, String key) throws Exception {
        return http.send(request(server, path, body, key), HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode json(HttpResponse<String> response) throws Exception { return Json.MAPPER.readTree(response.body()); }

    @Test void requiredKeyValidationAndErrorEnvelope() throws Exception {
        var missing = send(first, "/payments", BODY, null);
        assertEquals(400, missing.statusCode());
        assertEquals("idempotency_key_required", json(missing).path("error").asText());
        assertEquals("request-test", json(missing).path("requestId").asText());
        for (String invalid : new String[]{"null", "[]", "{", BODY.replace("300000", "1.5"),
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
        String id = json(a).path("paymentId").asText();
        assertEquals(id, json(send(second, "/payments/" + id, null, null)).path("paymentId").asText());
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
        String id = json(a).path("payment").path("paymentId").asText();
        assertEquals(409, send(second, "/payments/" + id + "/refund", "{}", null).statusCode());
        assertTrue(store.ledgerFor(null).isEmpty());
    }

    @Test void legacyNodeFingerprintAndExistingPaymentRemainReplayable() throws Exception {
        String legacyHash = "6313af600fd7e0b26ac5cb55c50da224c3b8bfc367aff92d191224079d4e0814";
        assertEquals(legacyHash, PaymentService.fingerprint(PaymentService.validate(Json.MAPPER.readTree(BODY))));
        var old = store.begin(new PaymentStore.NewPayment("old-key", legacyHash, "pay_old_node",
                "ord_test", 300000, "VND", "old-node", 10000));
        store.complete(old.payment().paymentId(), true, null);
        var replay = send(first, "/payments", BODY, "old-key");
        assertEquals(201, replay.statusCode());
        assertEquals("pay_old_node", json(replay).path("paymentId").asText());
        assertEquals("true", replay.headers().firstValue("Idempotent-Replayed").orElseThrow());
        assertEquals(1, store.ledgerFor("ord_test").size());
    }

    @Test void legacyFingerprintPreservesUnicodeAndControlEscapes() {
        // Golden value produced by the previous service-kit/canonicalJson + sha256.
        var input = new PaymentService.Input("đơn_😀" + (char) 15, 1, "VND", "card", "tok_" + (char) 0xd800);
        assertEquals("b6ba283720f5c3ed4cc465767db9cee1ba86f4d61468f18c02d853ace40b54f1",
                PaymentService.fingerprint(input));
    }
}
