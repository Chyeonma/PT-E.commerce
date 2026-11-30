package vn.ptecommerce.payment;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.sql.SQLException;

public final class PaymentApplication {
    private PaymentApplication() {}

    public static void main(String[] args) throws Exception {
        int port = (int) number("PORT", 3000, 0, 65535);
        String instanceId = env("INSTANCE_ID", "payment-service-" + InetAddress.getLocalHost().getHostName());
        String databaseUrl = System.getenv("DATABASE_URL");
        PaymentStore store;
        if (databaseUrl == null || databaseUrl.isBlank()) {
            System.err.println("[payment] DATABASE_URL not set -> in-memory store (one process only)");
            store = new MemoryPaymentStore();
        } else {
            store = new PostgresPaymentStore(databaseUrl);
        }
        for (long delay = 500; ; delay = Math.min(delay * 2, 5000)) {
            try { store.init(); break; }
            catch (SQLException e) {
                System.err.println("[payment] database not ready, retry in " + delay + "ms");
                Thread.sleep(delay);
            }
        }
        var server = new PaymentHttpServer(new InetSocketAddress(port), store, instanceId,
                number("PAYMENT_PROCESSING_MS", 0, 0, Long.MAX_VALUE),
                number("PAYMENT_LEASE_MS", 10000, 1, Long.MAX_VALUE), env("ENABLE_FAULTS", "0").equals("1"));
        String registryUrl = System.getenv("REGISTRY_URL");
        RegistryClient registry = registryUrl == null || registryUrl.isBlank() ? null : new RegistryClient(registryUrl,
                instanceId, env("ADVERTISE_HOST", RegistryClient.detectHost()), server.port(),
                (int) number("REGISTRY_TTL_SECONDS", 10, 1, 300));
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            if (registry != null) registry.close();
            server.close();
            try { store.close(); } catch (SQLException e) { System.err.println("[payment] store shutdown failed"); }
        }));
        server.start();
        if (registry != null) registry.start();
        System.out.println("[" + instanceId + "] listening on :" + server.port());
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static long number(String name, long fallback, long min, long max) {
        long value = Long.parseLong(env(name, Long.toString(fallback)));
        if (value < min || value > max) throw new IllegalArgumentException(name + " must be between " + min + " and " + max);
        return value;
    }
}
