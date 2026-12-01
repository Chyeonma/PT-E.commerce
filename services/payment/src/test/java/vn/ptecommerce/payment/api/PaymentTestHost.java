package vn.ptecommerce.payment.api;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import vn.ptecommerce.payment.application.PaymentService;
import vn.ptecommerce.payment.domain.PaymentStore;
import vn.ptecommerce.payment.infrastructure.json.Json;
import vn.ptecommerce.payment.infrastructure.persistence.MemoryPaymentStore;
import vn.ptecommerce.payment.infrastructure.processor.SimulatedPaymentProcessor;

/** Test-only process bridge: Node integration tests exercise real Java HTTP servers. */
public final class PaymentTestHost {
    public static void main(String[] args) throws Exception {
        PaymentStore store = new MemoryPaymentStore();
        List<PaymentHttpServer> servers = new ArrayList<>();
        try (var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            System.out.println("{\"ready\":true}");
            String line;
            while ((line = reader.readLine()) != null) {
                var config = Json.MAPPER.readTree(line);
                String instanceId = config.path("instanceId").asText();
                var processor = new SimulatedPaymentProcessor(config.path("processingDelayMs").asLong(0),
                        config.path("enableFaults").asBoolean(false));
                var service = new PaymentService(store, processor, instanceId, config.path("leaseMs").asLong(10000));
                var server = new PaymentHttpServer(new InetSocketAddress("127.0.0.1", 0), service, instanceId);
                server.start();
                servers.add(server);
                System.out.println(Json.write(Map.of("port", server.port())));
            }
        } finally {
            servers.forEach(PaymentHttpServer::close);
            store.close();
        }
    }
}
