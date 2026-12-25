package vn.ptecommerce.order.infrastructure.persistence;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;
import vn.ptecommerce.order.domain.Order;
import vn.ptecommerce.order.domain.OrderStore;
import vn.ptecommerce.order.infrastructure.json.Json;

public final class PostgresOrderStore implements OrderStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public PostgresOrderStore(DataSource dataSource) {
        jdbc = new JdbcTemplate(dataSource);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    @Override
    public void init() {
        try {
            String schema = new ClassPathResource("order-schema.sql").getContentAsString(StandardCharsets.UTF_8);
            transactions.executeWithoutResult(status -> {
                jdbc.execute("SELECT pg_advisory_xact_lock(735002)");
                jdbc.execute(schema);
            });
        } catch (IOException | DataAccessException | TransactionException error) {
            throw new StorageException("Cannot initialize Order schema", error);
        }
    }

    @Override
    public CreatedOrder create(Order order, String owner, long leaseMs) {
        String token = UUID.randomUUID().toString();
        String key = order.clientKey == null || order.clientKey.isEmpty() ? null : order.clientKey;
        Order inserted = query(OrderQueries.CREATE, order.orderId, key, order.state.name(),
                Json.write(order), owner, leaseMs, token);
        if (inserted != null) return new CreatedOrder(inserted, true, token);

        Order existing = query(OrderQueries.GET_BY_KEY, key);
        if (existing == null) throw new StorageException("Conflicting order disappeared", null);
        existing.assertSameRequest(order);
        return new CreatedOrder(existing, false, null);
    }

    @Override
    public Order get(String orderId) {
        return query(OrderQueries.GET, orderId);
    }

    @Override
    public boolean save(Order order, String leaseToken, long leaseMs) {
        return jdbc.update(OrderQueries.SAVE, order.state.name(), Json.write(order),
                leaseMs, order.orderId, leaseToken) == 1;
    }

    @Override
    public boolean renewLease(String orderId, String leaseToken, long leaseMs) {
        return jdbc.update(OrderQueries.RENEW, leaseMs, orderId, leaseToken) == 1;
    }

    @Override
    public void release(String orderId, String leaseToken) {
        jdbc.update(OrderQueries.RELEASE, orderId, leaseToken);
    }

    @Override
    public ClaimedOrder claimNext(String owner, long leaseMs, long minAgeMs, Set<String> excludedIds) {
        String token = UUID.randomUUID().toString();
        var excluded = new SqlArrayValue("text", excludedIds.toArray());
        Order order = query(OrderQueries.CLAIM_NEXT, minAgeMs, excluded, owner, leaseMs, token);
        return order == null ? null : new ClaimedOrder(order, token);
    }

    private Order query(String sql, Object... args) {
        return jdbc.query(sql, rows -> rows.next()
                ? Json.MAPPER.readValue(rows.getString("data"), Order.class) : null, args);
    }
}
