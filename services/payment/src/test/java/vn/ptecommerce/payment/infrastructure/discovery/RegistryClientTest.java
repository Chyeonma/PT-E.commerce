package vn.ptecommerce.payment.infrastructure.discovery;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

import vn.ptecommerce.payment.infrastructure.json.Json;

class RegistryClientTest {
    @Test void registersHeartbeatsReregistersAndDeregisters() throws Exception {
        var registrations = new AtomicInteger();
        var heartbeats = new AtomicInteger();
        var deletions = new AtomicInteger();
        var forget = new AtomicBoolean();
        var registration = new AtomicReference<String>();
        HttpServer registry = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        registry.createContext("/", ex -> {
            try (ex) {
                int status = 200;
                switch (ex.getRequestMethod()) {
                    case "POST" -> {
                        registration.set(new String(ex.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
                        registrations.incrementAndGet(); status = 201;
                    }
                    case "PUT" -> { heartbeats.incrementAndGet(); if (forget.getAndSet(false)) status = 404; }
                    case "DELETE" -> deletions.incrementAndGet();
                    default -> status = 404;
                }
                ex.sendResponseHeaders(status, -1);
            }
        });
        registry.start();
        try {
            try (var client = new RegistryClient("http://127.0.0.1:" + registry.getAddress().getPort(),
                    "java-payment-1", "127.0.0.1", 3000, 1)) {
                client.start();
                await(() -> registrations.get() == 1);
                var body = Json.MAPPER.readTree(registration.get());
                assertEquals("payment-service", body.path("serviceName").asText());
                assertEquals("java-payment-1", body.path("instanceId").asText());
                assertEquals(3000, body.path("port").asInt());
                await(() -> heartbeats.get() > 0);
                forget.set(true);
                await(() -> registrations.get() == 2);
            }
            assertEquals(1, deletions.get());
        } finally { registry.stop(0); }
    }

    private static void await(BooleanSupplier condition) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) Thread.sleep(10);
        assertTrue(condition.getAsBoolean(), "registry event timed out");
    }
}
