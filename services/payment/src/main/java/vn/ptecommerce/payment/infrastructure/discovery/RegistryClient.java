package vn.ptecommerce.payment.infrastructure.discovery;

import java.net.Inet4Address;
import java.net.NetworkInterface;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import vn.ptecommerce.payment.infrastructure.json.Json;

/** Register, heartbeat, re-register after registry restart, and deregister on shutdown. */
public final class RegistryClient implements AutoCloseable {
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread thread = new Thread(r, "payment-registry");
        thread.setDaemon(true);
        return thread;
    });
    private final String url;
    private final String instanceId;
    private final String host;
    private final int port;
    private final int ttlSeconds;
    private boolean registered;
    private boolean stopped;

    public RegistryClient(String url, String instanceId, String host, int port, int ttlSeconds) {
        this.url = url.replaceAll("/+$", "");
        this.instanceId = instanceId;
        this.host = host;
        this.port = port;
        this.ttlSeconds = ttlSeconds;
    }

    public void start() {
        scheduler.scheduleWithFixedDelay(this::tick, 0, Math.max(200, ttlSeconds * 1000L / 3), TimeUnit.MILLISECONDS);
    }

    private synchronized void tick() {
        if (stopped) {
            return;
        }
        try {
            if (registered) {
                int status = request("PUT", instancePath() + "/heartbeat", null);
                if (status == 404) {
                    registered = false;
                } else if (status >= 300) {
                    throw new IllegalStateException("heartbeat HTTP " + status);
                }
            }
            if (!registered) {
                int status = request("POST", "/services/register", Map.of(
                        "serviceName", "payment-service",
                        "instanceId", instanceId,
                        "host", host,
                        "port", port,
                        "ttlSeconds", ttlSeconds
                ));
                if (status >= 300) {
                    throw new IllegalStateException("register HTTP " + status);
                }
                registered = true;
            }
        } catch (Exception e) {
            if (e instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING, "Registry unavailable: " + e.getMessage());
        }
    }

    private int request(String method, String path, Object body) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(url + path)).timeout(Duration.ofSeconds(3));
        var publisher = body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(Json.write(body));
        if (body != null) {
            builder.header("Content-Type", "application/json");
        }
        return http.send(builder.method(method, publisher).build(), HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    private String instancePath() {
        return "/services/payment-service/instances/" + URLEncoder.encode(instanceId, StandardCharsets.UTF_8).replace("+", "%20");
    }

    public static String detectHost() throws Exception {
        for (var network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!network.isUp() || network.isLoopback()) {
                continue;
            }
            for (var address : Collections.list(network.getInetAddresses())) {
                if (address instanceof Inet4Address && !address.isLoopbackAddress()) {
                    return address.getHostAddress();
                }
            }
        }
        return "127.0.0.1";
    }

    @Override
    public synchronized void close() {
        stopped = true;
        scheduler.shutdownNow();
        try {
            request("DELETE", instancePath(), null);
        } catch (Exception e) {
            System.getLogger(getClass().getName()).log(
                    System.Logger.Level.WARNING, "Deregister failed: " + e.getMessage()
            );
        }
        http.close();
    }
}
