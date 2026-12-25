package vn.ptecommerce.payment.infrastructure.discovery;

import jakarta.annotation.PreDestroy;
import java.net.Inet4Address;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.Collections;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.server.servlet.context.ServletWebServerInitializedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

public final class RegistryClient {
    private static final Logger log = LoggerFactory.getLogger(RegistryClient.class);
    private static final String INSTANCE = "/services/{service}/instances/{id}";

    private final RestClient registry;
    private final String service;
    private final String instanceId;
    private final String host;
    private final int ttlSeconds;
    private int port;
    private boolean registered;

    public RegistryClient(String url, String service, String instanceId, String host, int ttlSeconds)
            throws SocketException {
        this.service = service;
        this.instanceId = instanceId;
        this.host = !url.isBlank() && host.isBlank() ? detectHost() : host;
        this.ttlSeconds = ttlSeconds;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(3000);
        factory.setReadTimeout(3000);
        registry = url.isBlank() ? null : RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    @EventListener
    synchronized void serverReady(ServletWebServerInitializedEvent event) {
        port = event.getWebServer().getPort();
    }

    // Gửi heartbeat mỗi 1/3 TTL. Nếu Registry khởi động lại và trả 404, đăng ký lại ngay.
    @Scheduled(fixedDelayString = "#{${registry.ttl-seconds} * 1000 / 3}")
    synchronized void heartbeat() {
        if (registry == null || port == 0) return;
        try {
            if (registered && renew()) return;
            registry.post().uri("/services/register").body(Map.of(
                    "serviceName", service, "instanceId", instanceId,
                    "host", host, "port", port, "ttlSeconds", ttlSeconds
            )).retrieve().toBodilessEntity();
            registered = true;
        } catch (RestClientException error) {
            log.warn("Registry unavailable: {}", error.getMessage());
        }
    }

    private boolean renew() {
        try {
            registry.put().uri(INSTANCE + "/heartbeat", service, instanceId).retrieve().toBodilessEntity();
            return true;
        } catch (HttpClientErrorException.NotFound forgotten) {
            registered = false;
            return false;
        }
    }

    @PreDestroy
    synchronized void deregister() {
        port = 0;
        if (!registered) return;
        try {
            registry.delete().uri(INSTANCE, service, instanceId).retrieve().toBodilessEntity();
        } catch (RestClientException error) {
            log.warn("Deregister failed: {}", error.getMessage());
        }
    }

    private static String detectHost() throws SocketException {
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
}
