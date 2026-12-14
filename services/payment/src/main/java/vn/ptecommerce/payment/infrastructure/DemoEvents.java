package vn.ptecommerce.payment.infrastructure;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.infrastructure.json.Json;

/** Best-effort telemetry. No HTTP or retry on the business thread. */
public final class DemoEvents {
    private DemoEvents() {}

    public static BiConsumer<String, PaymentStatus> publisher(String instanceId) {
        String url = System.getenv("DEMO_EVENTS_URL");
        if (url == null || url.isBlank()) return (id, state) -> {};

        var worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(64),
                Thread.ofVirtual().name("demo-events").factory(), new ThreadPoolExecutor.DiscardOldestPolicy());
        Duration timeout = Duration.ofSeconds(1);
        var client = HttpClient.newBuilder().connectTimeout(timeout).build();
        return (orderId, state) -> worker.execute(() -> {
            try {
                String body = Json.write(Map.of("type", "payment." + state.name().toLowerCase(Locale.ROOT),
                        "orderId", orderId, "instanceId", instanceId));
                var request = HttpRequest.newBuilder(URI.create(url)).timeout(timeout)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body)).build();
                client.send(request, HttpResponse.BodyHandlers.discarding());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (java.io.IOException | RuntimeException ignored) {
                // The console reloads current state when it reconnects.
            }
        });
    }
}
