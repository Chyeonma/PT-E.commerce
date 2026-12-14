package vn.ptecommerce.order;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.time.Clock;
import java.time.Duration;

import vn.ptecommerce.order.api.OrderHttpServer;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.application.OrderReconciler;
import vn.ptecommerce.order.application.OrderSettings;
import vn.ptecommerce.order.domain.OrderStore;
import vn.ptecommerce.order.infrastructure.discovery.RegistryClient;
import vn.ptecommerce.order.infrastructure.DemoEvents;
import vn.ptecommerce.order.infrastructure.http.GatewayOrderClients;
import vn.ptecommerce.order.infrastructure.persistence.MemoryOrderStore;
import vn.ptecommerce.order.infrastructure.persistence.PostgresOrderStore;

public final class OrderApplication {
    private OrderApplication() {}

    public static void main(String[] args) throws Exception {
        int port = Math.toIntExact(number("PORT", 3000, 0, 65535));
        String instanceId = env("INSTANCE_ID", "order-service-" + InetAddress.getLocalHost().getHostName());
        OrderSettings settings = settings();
        OrderStore store = createStore();
        initializeStore(store);

        String gatewayUrl = env("GATEWAY_URL", "http://localhost:8080");
        long timeoutMs = number("DOWNSTREAM_TIMEOUT_MS", 5000, 1, Integer.MAX_VALUE);
        GatewayOrderClients clients = new GatewayOrderClients(gatewayUrl, Duration.ofMillis(timeoutMs));
        OrderOrchestrator orchestrator = new OrderOrchestrator(store, clients, settings, instanceId,
                Clock.systemUTC(), DemoEvents.publisher(instanceId));
        OrderReconciler reconciler = new OrderReconciler(orchestrator);
        OrderHttpServer server = new OrderHttpServer(new InetSocketAddress(port), orchestrator, instanceId);
        RegistryClient registry = createRegistry(instanceId, server.port());

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            if (registry != null) {
                registry.close();
            }
            reconciler.close();
            server.close();
            clients.close();
            store.close();
        }, "order-shutdown"));

        server.start();
        reconciler.start();
        if (registry != null) {
            registry.start();
        }
        System.out.println("[" + instanceId + "] listening on :" + server.port());
    }

    private static OrderSettings settings() {
        return new OrderSettings(
                number("ORDER_LEASE_MS", 15000, 1, Integer.MAX_VALUE),
                Double.parseDouble(env("RESERVATION_TTL_SECONDS", "30")),
                number("PAYMENT_SAFETY_MARGIN_MS", 1000, 0, Integer.MAX_VALUE),
                Math.toIntExact(number("DOWNSTREAM_ATTEMPTS", 3, 1, 100)),
                number("RETRY_DELAY_MS", 200, 0, Integer.MAX_VALUE),
                number("RECONCILE_INTERVAL_MS", 5000, 1, Integer.MAX_VALUE),
                number("RECONCILE_MIN_AGE_MS", 3000, 0, Integer.MAX_VALUE));
    }

    private static OrderStore createStore() {
        String databaseUrl = env("DATABASE_URL", null);
        if (databaseUrl == null) {
            System.err.println("[order] DATABASE_URL not set -> in-memory store (one process only)");
            return new MemoryOrderStore();
        }
        return new PostgresOrderStore(databaseUrl);
    }

    private static void initializeStore(OrderStore store) throws InterruptedException {
        long delayMs = 500;
        while (true) {
            try {
                store.init();
                return;
            } catch (OrderStore.StorageException exception) {
                System.err.println("[order] database not ready, retry in " + delayMs + "ms");
                Thread.sleep(delayMs);
                delayMs = Math.min(delayMs * 2, 5000);
            }
        }
    }

    private static RegistryClient createRegistry(String instanceId, int port) throws Exception {
        String url = env("REGISTRY_URL", null);
        if (url == null) {
            return null;
        }
        String host = env("ADVERTISE_HOST", null);
        if (host == null) {
            host = RegistryClient.detectHost();
        }
        int ttlSeconds = Math.toIntExact(number("REGISTRY_TTL_SECONDS", 10, 1, 300));
        return new RegistryClient(url, instanceId, host, port, ttlSeconds);
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            return fallback;
        }
        return value;
    }

    private static long number(String name, long fallback, long min, long max) {
        long value = Long.parseLong(env(name, Long.toString(fallback)));
        if (value < min || value > max) {
            throw new IllegalArgumentException(name + " must be between " + min + " and " + max);
        }
        return value;
    }
}
