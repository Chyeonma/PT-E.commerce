package vn.ptecommerce.payment;

import java.net.InetAddress;
import java.net.InetSocketAddress;

import vn.ptecommerce.payment.api.PaymentHttpServer;
import vn.ptecommerce.payment.application.PaymentService;
import vn.ptecommerce.payment.domain.PaymentProcessor;
import vn.ptecommerce.payment.domain.PaymentStore;
import vn.ptecommerce.payment.infrastructure.discovery.RegistryClient;
import vn.ptecommerce.payment.infrastructure.DemoEvents;
import vn.ptecommerce.payment.infrastructure.persistence.MemoryPaymentStore;
import vn.ptecommerce.payment.infrastructure.persistence.PostgresPaymentStore;
import vn.ptecommerce.payment.infrastructure.processor.SimulatedPaymentProcessor;

public final class PaymentApplication {
    private PaymentApplication() {}

    public static void main(String[] args) throws Exception {
        int port = (int) number("PORT", 3000, 0, 65535);
        String instanceId = env("INSTANCE_ID", null);
        if (instanceId == null) {
            instanceId = "payment-service-" + InetAddress.getLocalHost().getHostName();
        }
        PaymentStore store = createStore();
        initializeStore(store);

        PaymentProcessor processor = new SimulatedPaymentProcessor(
                number("PAYMENT_PROCESSING_MS", 0, 0, Long.MAX_VALUE),
                env("ENABLE_FAULTS", "0").equals("1")
        );
        PaymentService service = new PaymentService(store, processor, instanceId,
                number("PAYMENT_LEASE_MS", 10000, 1, Long.MAX_VALUE), DemoEvents.publisher(instanceId));
        PaymentHttpServer server = new PaymentHttpServer(new InetSocketAddress(port), service, instanceId);
        RegistryClient registry = createRegistryClient(instanceId, server.port());
        registerShutdownHook(server, registry, store);

        server.start();
        if (registry != null) {
            registry.start();
        }
        System.out.println("[" + instanceId + "] listening on :" + server.port());
    }

    private static PaymentStore createStore() {
        String databaseUrl = System.getenv("DATABASE_URL");
        if (databaseUrl == null || databaseUrl.isBlank()) {
            System.err.println("[payment] DATABASE_URL not set -> in-memory store (one process only)");
            return new MemoryPaymentStore();
        }
        return new PostgresPaymentStore(databaseUrl);
    }

    private static void initializeStore(PaymentStore store) throws InterruptedException {
        for (long delay = 500; ; delay = Math.min(delay * 2, 5000)) {
            try {
                store.init();
                return;
            } catch (PaymentStore.StorageException e) {
                System.err.println("[payment] database not ready, retry in " + delay + "ms");
                Thread.sleep(delay);
            }
        }
    }

    private static RegistryClient createRegistryClient(String instanceId, int port) throws Exception {
        String registryUrl = System.getenv("REGISTRY_URL");
        if (registryUrl == null || registryUrl.isBlank()) {
            return null;
        }
        String advertiseHost = env("ADVERTISE_HOST", null);
        if (advertiseHost == null) {
            advertiseHost = RegistryClient.detectHost();
        }
        return new RegistryClient(registryUrl, instanceId, advertiseHost, port,
                (int) number("REGISTRY_TTL_SECONDS", 10, 1, 300));
    }

    private static void registerShutdownHook(PaymentHttpServer server, RegistryClient registry, PaymentStore store) {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            if (registry != null) {
                registry.close();
            }
            server.close();
            try {
                store.close();
            } catch (PaymentStore.StorageException e) {
                System.err.println("[payment] store shutdown failed");
            }
        }));
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static long number(String name, long fallback, long min, long max) {
        long value = Long.parseLong(env(name, Long.toString(fallback)));
        if (value < min || value > max) {
            throw new IllegalArgumentException(name + " must be between " + min + " and " + max);
        }
        return value;
    }
}
