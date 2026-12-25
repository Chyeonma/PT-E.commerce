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
import org.springframework.boot.Banner;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;

import vn.ptecommerce.payment.PaymentApplication;
import vn.ptecommerce.payment.domain.PaymentStore;
import vn.ptecommerce.payment.infrastructure.persistence.MemoryPaymentStore;
import vn.ptecommerce.payment.infrastructure.json.Json;

class RegistryClientTest {
    @Test void registersHeartbeatsReregistersAndDeregisters() throws Exception {
        var registrations = new AtomicInteger();
        var heartbeats = new AtomicInteger();
        var deletions = new AtomicInteger();
        var forget = new AtomicBoolean();
        var registration = new AtomicReference<String>();
        var paths = new java.util.concurrent.ConcurrentHashMap<String, String>();
        HttpServer registry = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        registry.createContext("/", ex -> {
            try (ex) {
                paths.put(ex.getRequestMethod(), ex.getRequestURI().getPath());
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
            try (var context = new SpringApplicationBuilder(PaymentApplication.class)
                    .bannerMode(Banner.Mode.OFF).logStartupInfo(false).registerShutdownHook(false)
                    .run("--server.address=127.0.0.1", "--server.port=0", "--logging.level.root=OFF",
                            "--DATABASE_URL=", "--INSTANCE_ID=java-payment-1", "--ADVERTISE_HOST=127.0.0.1",
                            "--REGISTRY_TTL_SECONDS=1", "--REGISTRY_URL=http://127.0.0.1:" + registry.getAddress().getPort())) {
                assertInstanceOf(MemoryPaymentStore.class, context.getBean(PaymentStore.class));
                int port = ((ServletWebServerApplicationContext) context).getWebServer().getPort();
                await(() -> registrations.get() == 1);
                var body = Json.MAPPER.readTree(registration.get());
                assertEquals("payment-service", body.path("serviceName").stringValue());
                assertEquals("java-payment-1", body.path("instanceId").stringValue());
                assertEquals(port, body.path("port").asInt());
                assertEquals(1, body.path("ttlSeconds").asInt());
                assertEquals("127.0.0.1", body.path("host").stringValue());
                await(() -> heartbeats.get() > 0);
                forget.set(true);
                await(() -> registrations.get() == 2);
            }
            assertEquals(1, deletions.get());
            String instance = "/services/payment-service/instances/java-payment-1";
            assertEquals("/services/register", paths.get("POST"));
            assertEquals(instance + "/heartbeat", paths.get("PUT"));
            assertEquals(instance, paths.get("DELETE"));
        } finally { registry.stop(0); }
    }

    private static void await(BooleanSupplier condition) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) Thread.sleep(10);
        assertTrue(condition.getAsBoolean(), "registry event timed out");
    }
}
