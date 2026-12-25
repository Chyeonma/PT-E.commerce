package vn.ptecommerce.order.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Clock;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.postgresql.ds.PGSimpleDataSource;
import vn.ptecommerce.order.FakeOrderClients;
import vn.ptecommerce.order.TestOrders;
import vn.ptecommerce.order.application.OrderOrchestrator;
import vn.ptecommerce.order.application.OrderReconciler;
import vn.ptecommerce.order.application.OrderSettings;
import vn.ptecommerce.order.domain.OrderState;
import vn.ptecommerce.order.infrastructure.json.Json;

@EnabledIfEnvironmentVariable(named = "ORDER_TEST_DATABASE_URL", matches = ".+")
class PostgresOrderStoreTest extends OrderStoreContract {
    private PGSimpleDataSource source;
    private String schema;

    @Override
    void createStores() throws Exception {
        source = (PGSimpleDataSource) DatabaseConnections.create(System.getenv("ORDER_TEST_DATABASE_URL"));
        schema = "order_test_" + UUID.randomUUID().toString().replace("-", "");
        try (Connection connection = source.getConnection(); Statement statement = connection.createStatement()) {
            statement.execute("CREATE SCHEMA " + schema);
        }
        source.setCurrentSchema(schema);
        // Start from the original Node schema, before the lease_token migration.
        try (Connection connection = source.getConnection(); Statement statement = connection.createStatement()) {
            statement.execute("""
                    CREATE TABLE orders (
                        order_id TEXT PRIMARY KEY, client_key TEXT UNIQUE, state TEXT NOT NULL, data JSONB NOT NULL,
                        locked_by TEXT, locked_until TIMESTAMPTZ,
                        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())
                    """);
        }
        first = new PostgresOrderStore(source);
        second = new PostgresOrderStore(source);
    }

    @Override
    void expire(String orderId) throws Exception {
        try (Connection connection = source.getConnection(); PreparedStatement statement = connection.prepareStatement(
                "UPDATE orders SET locked_until = now() - interval '1 second' WHERE order_id = ?")) {
            statement.setString(1, orderId);
            statement.executeUpdate();
        }
    }

    @AfterEach void cleanup() throws Exception {
        if (source != null && schema != null) {
            try (Connection connection = source.getConnection(); Statement statement = connection.createStatement()) {
                statement.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
            }
        }
    }

    @Test void resumesRealNodeSnapshotAndKeepsOriginalIdempotencyKey() throws Exception {
        var fixture = Json.MAPPER.readTree(getClass().getResourceAsStream("/node-order-fixtures.json")).path("legacy");
        try (Connection connection = source.getConnection(); PreparedStatement statement = connection.prepareStatement(
                "INSERT INTO orders(order_id, client_key, state, data) VALUES (?, ?, ?, ?::jsonb)")) {
            statement.setString(1, fixture.path("orderId").stringValue());
            statement.setString(2, "legacy-key");
            statement.setString(3, "PAYMENT_PENDING");
            statement.setString(4, fixture.toString());
            statement.executeUpdate();
        }

        var orchestrator = new OrderOrchestrator(first, new FakeOrderClients(), OrderSettings.defaults(), "java", Clock.systemUTC());
        try (var reconciler = new OrderReconciler(orchestrator)) {
            var results = reconciler.runOnce(0, 20);
            assertEquals(1, results.size());
            assertEquals(OrderState.COMPLETED, results.getFirst().state);
            assertEquals("ord_legacy_javascript", results.getFirst().orderId);
            var replay = orchestrator.create(TestOrders.command(), "legacy-key");
            assertTrue(replay.replayed());
            assertEquals("ord_legacy_javascript", replay.order().orderId);
            assertEquals(OrderState.COMPLETED, second.get(replay.order().orderId).state);
        }
    }
}
