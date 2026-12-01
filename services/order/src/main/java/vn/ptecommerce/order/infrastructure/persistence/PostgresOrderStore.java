package vn.ptecommerce.order.infrastructure.persistence;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Array;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;

import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderStore;
import vn.ptecommerce.order.infrastructure.json.Json;

public final class PostgresOrderStore implements OrderStore {
    private final DataSource dataSource;

    public PostgresOrderStore(String databaseUrl) {
        this(DatabaseConnections.create(databaseUrl));
    }

    public PostgresOrderStore(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @Override
    public void init() {
        String schema = readSchema();
        try (Connection connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (Statement statement = connection.createStatement()) {
                statement.execute("SELECT pg_advisory_xact_lock(735002)");
                statement.execute(schema);
                connection.commit();
            } catch (SQLException exception) {
                connection.rollback();
                throw exception;
            }
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public CreatedOrder create(Order order, String owner, long leaseMs) {
        String leaseToken = UUID.randomUUID().toString();
        String orderJson = Json.write(order);

        try (Connection connection = dataSource.getConnection()) {
            try (PreparedStatement statement = connection.prepareStatement(OrderQueries.CREATE)) {
                statement.setString(1, order.orderId);
                statement.setString(2, emptyToNull(order.clientKey));
                statement.setString(3, order.state.name());
                statement.setString(4, orderJson);
                statement.setString(5, owner);
                statement.setLong(6, leaseMs);
                statement.setString(7, leaseToken);

                Order inserted = readOrder(statement);
                if (inserted != null) {
                    return new CreatedOrder(inserted, true, leaseToken);
                }
            }

            try (PreparedStatement statement = connection.prepareStatement(OrderQueries.GET_BY_KEY)) {
                statement.setString(1, order.clientKey);
                Order existing = readOrder(statement);
                if (existing == null) {
                    throw new SQLException("Conflicting order disappeared");
                }
                existing.assertSameRequest(order);
                return new CreatedOrder(existing, false, null);
            }
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public Order get(String orderId) {
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(OrderQueries.GET)) {
            statement.setString(1, orderId);
            return readOrder(statement);
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public boolean save(Order order, String leaseToken, long leaseMs) {
        String orderJson = Json.write(order);
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(OrderQueries.SAVE)) {
            statement.setString(1, order.state.name());
            statement.setString(2, orderJson);
            statement.setLong(3, leaseMs);
            statement.setString(4, order.orderId);
            statement.setString(5, leaseToken);

            int changedRows = statement.executeUpdate();
            return changedRows == 1;
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public boolean renewLease(String orderId, String leaseToken, long leaseMs) {
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(OrderQueries.RENEW)) {
            statement.setLong(1, leaseMs);
            statement.setString(2, orderId);
            statement.setString(3, leaseToken);

            int changedRows = statement.executeUpdate();
            return changedRows == 1;
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public void release(String orderId, String leaseToken) {
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(OrderQueries.RELEASE)) {
            statement.setString(1, orderId);
            statement.setString(2, leaseToken);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    @Override
    public ClaimedOrder claimNext(String owner, long leaseMs, long minAgeMs, Set<String> excludedIds) {
        String leaseToken = UUID.randomUUID().toString();
        try (Connection connection = dataSource.getConnection();
             PreparedStatement statement = connection.prepareStatement(OrderQueries.CLAIM_NEXT)) {
            Array excluded = connection.createArrayOf("text", excludedIds.toArray(String[]::new));
            try {
                statement.setLong(1, minAgeMs);
                statement.setArray(2, excluded);
                statement.setString(3, owner);
                statement.setLong(4, leaseMs);
                statement.setString(5, leaseToken);

                Order order = readOrder(statement);
                if (order == null) {
                    return null;
                }
                return new ClaimedOrder(order, leaseToken);
            } finally {
                excluded.free();
            }
        } catch (SQLException exception) {
            throw databaseFailure(exception);
        }
    }

    private Order readOrder(PreparedStatement statement) throws SQLException {
        try (ResultSet rows = statement.executeQuery()) {
            if (!rows.next()) {
                return null;
            }

            String orderJson = rows.getString("data");
            try {
                return Json.MAPPER.readValue(orderJson, Order.class);
            } catch (IOException exception) {
                throw new StorageException("Cannot read persisted order", exception);
            }
        }
    }

    private String readSchema() {
        try (InputStream stream = PostgresOrderStore.class.getResourceAsStream("/order-schema.sql")) {
            if (stream == null) {
                throw new IOException("Missing order-schema.sql");
            }
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new StorageException("Cannot load Order schema", exception);
        }
    }

    private String emptyToNull(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        return value;
    }

    private StorageException databaseFailure(SQLException exception) {
        return new StorageException("Order database operation failed", exception);
    }
}
