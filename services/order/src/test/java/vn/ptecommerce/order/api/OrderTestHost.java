package vn.ptecommerce.order.api;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;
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
        List<OrderTestServer> servers = new ArrayList<>();
        List<GatewayOrderClients> clients = new ArrayList<>();
        List<OrderReconciler> reconcilers = new ArrayList<>();

        try (BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            System.out.println("{\"ready\":true}");
            String line;
            while ((line = reader.readLine()) != null) {
                JsonNode config = Json.MAPPER.readTree(line);
                if ("reconcile".equals(config.path("action").stringValue(""))) {
                    OrderReconciler reconciler = reconcilers.getLast();
                    List<Order> orders = reconciler.runOnce(0, 20);
                    List<OrderResponse> responses = new ArrayList<>();
                    for (Order order : orders) {
                        responses.add(OrderResponse.from(order));
                    }
                    System.out.println(Json.write(responses));
                    continue;
                }

                String instanceId = config.path("instanceId").stringValue();
                GatewayOrderClients gateway = new GatewayOrderClients(config.path("gatewayUrl").stringValue(), Duration.ofSeconds(3));
                clients.add(gateway);
                OrderSettings settings = new OrderSettings(
                        config.path("leaseMs").asLong(15000), config.path("reservationTtlSeconds").asDouble(30),
                        config.path("paymentSafetyMarginMs").asLong(1000), config.path("attempts").asInt(3),
                        config.path("retryDelayMs").asLong(20), 5000, 0);
                OrderOrchestrator orchestrator = new OrderOrchestrator(store, gateway, settings, instanceId, Clock.systemUTC());
                reconcilers.add(new OrderReconciler(orchestrator));
                OrderTestServer server = new OrderTestServer(orchestrator, instanceId);
                servers.add(server);
                System.out.println(Json.write(Map.of("port", server.port())));
            }
        } finally {
            for (OrderReconciler reconciler : reconcilers) {
                reconciler.close();
            }
            for (OrderTestServer server : servers) {
                server.close();
            }
            for (GatewayOrderClients client : clients) {
                client.close();
            }
            store.close();
        }
    }
}
