package vn.ptecommerce.payment;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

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
                var server = new PaymentHttpServer(new InetSocketAddress("127.0.0.1", 0), store,
                        config.path("instanceId").asText(), config.path("processingDelayMs").asLong(0),
                        config.path("leaseMs").asLong(10000), config.path("enableFaults").asBoolean(false));
                server.start();
                servers.add(server);
                System.out.println(Json.write(Json.object("port", server.port())));
            }
        } finally {
            servers.forEach(PaymentHttpServer::close);
            store.close();
        }
    }
}
