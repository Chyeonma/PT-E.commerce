package vn.ptecommerce.order.api;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.application.OrderReconciler;
import vn.ptecommerce.order.application.OrderSettings;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.infrastructure.http.GatewayOrderClients;
import vn.ptecommerce.order.infrastructure.json.Json;
import vn.ptecommerce.order.infrastructure.persistence.MemoryOrderStore;

/** Test-only stdin bridge. Production has no administrative test routes. */
public final class OrderTestHost {
    public static void main(String[] args) throws Exception {
        MemoryOrderStore store = new MemoryOrderStore();
        List<OrderHttpServer> servers = new ArrayList<>();
        List<GatewayOrderClients> clients = new ArrayList<>();
        List<OrderReconciler> reconcilers = new ArrayList<>();

        try (BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            System.out.println("{\"ready\":true}");
            String line;
            while ((line = reader.readLine()) != null) {
                JsonNode config = Json.MAPPER.readTree(line);
                if (config.path("action").asText().equals("reconcile")) {
                    OrderReconciler reconciler = reconcilers.getLast();
                    List<Order> orders = reconciler.runOnce(0, 20);
                    List<OrderResponse> responses = new ArrayList<>();
                    for (Order order : orders) {
                        responses.add(OrderResponse.from(order));
                    }
                    System.out.println(Json.write(responses));
                    continue;
                }

                String instanceId = config.path("instanceId").asText();
                GatewayOrderClients gateway = new GatewayOrderClients(config.path("gatewayUrl").asText(), Duration.ofSeconds(3));
                clients.add(gateway);
                OrderSettings settings = new OrderSettings(
                        config.path("leaseMs").asLong(15000), config.path("reservationTtlSeconds").asDouble(30),
                        config.path("paymentSafetyMarginMs").asLong(1000), config.path("attempts").asInt(3),
                        config.path("retryDelayMs").asLong(20), 5000, 0);
                OrderOrchestrator orchestrator = new OrderOrchestrator(store, gateway, settings, instanceId, Clock.systemUTC());
                reconcilers.add(new OrderReconciler(orchestrator));
                OrderHttpServer server = new OrderHttpServer(new InetSocketAddress("127.0.0.1", 0), orchestrator, instanceId);
                server.start();
                servers.add(server);
                System.out.println(Json.write(Map.of("port", server.port())));
            }
        } finally {
            for (OrderReconciler reconciler : reconcilers) {
                reconciler.close();
            }
            for (OrderHttpServer server : servers) {
                server.close();
            }
            for (GatewayOrderClients client : clients) {
                client.close();
            }
            store.close();
        }
    }
}
