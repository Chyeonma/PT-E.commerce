package vn.ptecommerce.payment.infrastructure.persistence;

import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.postgresql.ds.PGSimpleDataSource;

import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

public final class PostgresPaymentStore implements PaymentStore {
    private final DataSource dataSource;

    public PostgresPaymentStore(String databaseUrl) {
        PGSimpleDataSource source = new PGSimpleDataSource();
        if (databaseUrl.startsWith("jdbc:postgresql:")) {
            source.setUrl(databaseUrl);
        } else {
            URI uri = URI.create(databaseUrl);
            if (!List.of("postgres", "postgresql").contains(uri.getScheme()) || uri.getHost() == null) {
                throw new IllegalArgumentException("DATABASE_URL must be a PostgreSQL URL");
            }
            String authority = uri.getRawAuthority();
            authority = authority.substring(authority.lastIndexOf('@') + 1);
            source.setUrl("jdbc:postgresql://" + authority + uri.getRawPath()
                    + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery()));
            if (uri.getRawUserInfo() != null) {
                String[] credentials = uri.getRawUserInfo().split(":", 2);
                source.setUser(decode(credentials[0]));
                if (credentials.length == 2) {
                    source.setPassword(decode(credentials[1]));
                }
            }
        }
        source.setConnectTimeout(3);
        source.setSocketTimeout(10);
        dataSource = source;
    }

    private static String decode(String value) {
        return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
    }

    @Override
    public void init() {
        String schema;
        try (var in = PostgresPaymentStore.class.getResourceAsStream("/payment-schema.sql")) {
            if (in == null) {
                throw new IOException("Missing payment-schema.sql");
            }
            schema = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new StorageException("Cannot load payment schema", e);
        }
        transaction(connection -> {
            try (var statement = connection.createStatement()) {
                statement.execute("SELECT pg_advisory_xact_lock(735001)");
                statement.execute(schema);
            }
            return null;
        });
    }

    @Override
    public ClaimResult claimPayment(NewPayment payment) {
        return withConnection(connection -> {
            PaymentRecord inserted = queryPayment(connection, """
                    INSERT INTO payments (payment_id, idempotency_key, request_hash, order_id, amount,
                                          currency, status, owner, lease_until)
                    SELECT ?, ?, ?, ?, ?, ?, 'PROCESSING', ?, now() + ? * interval '1 millisecond'
                    WHERE ?::timestamptz IS NULL OR now() < ?::timestamptz
                    ON CONFLICT (idempotency_key) DO NOTHING RETURNING *
                    """, payment.paymentId(), payment.idempotencyKey(), payment.requestHash(), payment.orderId(), payment.amount(), payment.currency(),
                    payment.owner(), payment.leaseMs(),
                    payment.chargeBefore() == null ? null : Timestamp.from(payment.chargeBefore()),
                    payment.chargeBefore() == null ? null : Timestamp.from(payment.chargeBefore()));
            if (inserted != null) {
                return new ClaimResult(inserted, true);
            }
            PaymentRecord takeover = queryPayment(connection, """
                    UPDATE payments SET owner = ?, lease_until = now() + ? * interval '1 millisecond', updated_at = now()
                    WHERE idempotency_key = ? AND status = 'PROCESSING' AND lease_until < now() AND request_hash = ?
                    RETURNING *
                    """, payment.owner(), payment.leaseMs(), payment.idempotencyKey(), payment.requestHash());
            if (takeover != null) {
                return new ClaimResult(takeover, true);
            }
            PaymentRecord existing = queryPayment(connection,
                    "SELECT * FROM payments WHERE idempotency_key = ?", payment.idempotencyKey());
            return new ClaimResult(existing, false);
        });
    }

    @Override
    public PaymentRecord completeCharge(String paymentId, boolean succeeded, String failureCode) {
        return transaction(connection -> {
            PaymentRecord payment = queryPayment(connection, "SELECT * FROM payments WHERE payment_id = ? FOR UPDATE", paymentId);
            if (payment == null) {
                throw new SQLException("payment not found");
            }
            if (payment.status() != PaymentStatus.PROCESSING) {
                return payment;
            }
            if (succeeded) {
                addLedger(connection, payment, "charge");
            }
            PaymentStatus nextStatus = succeeded ? PaymentStatus.SUCCEEDED : PaymentStatus.FAILED;
            return queryPayment(connection, """
                    UPDATE payments SET status = ?, failure_code = ?, lease_until = NULL,
                                        updated_at = now(), completed_at = now()
                    WHERE payment_id = ? RETURNING *
                    """, nextStatus.name(), failureCode, paymentId);
        });
    }

    @Override
    public RefundResult refund(String paymentId) {
        return transaction(connection -> {
            PaymentRecord payment = queryPayment(connection, "SELECT * FROM payments WHERE payment_id = ? FOR UPDATE", paymentId);
            if (payment == null || payment.status() != PaymentStatus.SUCCEEDED) {
                return new RefundResult(payment, false);
            }
            addLedger(connection, payment, "refund");
            return new RefundResult(queryPayment(connection, """
                    UPDATE payments SET status = 'REFUNDED', updated_at = now() WHERE payment_id = ? RETURNING *
                    """, paymentId), true);
        });
    }

    @Override
    public PaymentRecord get(String paymentId) {
        return withConnection(connection ->
                queryPayment(connection, "SELECT * FROM payments WHERE payment_id = ?", paymentId));
    }

    @Override
    public List<PaymentRecord> listByOrder(String orderId) {
        return withConnection(connection -> {
            String sql = "SELECT * FROM payments WHERE order_id = ? ORDER BY created_at";
            try (PreparedStatement statement = prepare(connection, sql, orderId);
                 ResultSet rows = statement.executeQuery()) {
                List<PaymentRecord> result = new ArrayList<>();
                while (rows.next()) {
                    result.add(readPayment(rows));
                }
                return result;
            }
        });
    }

    @Override
    public List<LedgerEntry> ledgerFor(String orderId) {
        String sql = "SELECT * FROM payment_ledger" + (orderId == null ? "" : " WHERE order_id = ?") + " ORDER BY id";
        Object[] args = orderId == null ? new Object[0] : new Object[]{orderId};
        return withConnection(connection -> {
            try (PreparedStatement statement = prepare(connection, sql, args);
                 ResultSet rows = statement.executeQuery()) {
                List<LedgerEntry> result = new ArrayList<>();
                while (rows.next()) {
                    result.add(new LedgerEntry(
                            rows.getString("payment_id"),
                            rows.getString("order_id"),
                            rows.getString("kind"),
                            rows.getLong("amount"),
                            rows.getTimestamp("created_at").toInstant().toString()
                    ));
                }
                return result;
            }
        });
    }

    private static void addLedger(Connection connection, PaymentRecord payment, String kind) throws SQLException {
        try (var statement = prepare(connection, """
                INSERT INTO payment_ledger (payment_id, order_id, kind, amount) VALUES (?, ?, ?, ?)
                ON CONFLICT (payment_id, kind) DO NOTHING
                """, payment.paymentId(), payment.orderId(), kind, payment.amount())) {
            statement.executeUpdate();
        }
    }

    private static PreparedStatement prepare(Connection connection, String sql, Object... args) throws SQLException {
        PreparedStatement statement = connection.prepareStatement(sql);
        for (int index = 0; index < args.length; index++) {
            statement.setObject(index + 1, args[index]);
        }
        return statement;
    }

    private static PaymentRecord queryPayment(Connection connection, String sql, Object... args) throws SQLException {
        try (var statement = prepare(connection, sql, args); var rows = statement.executeQuery()) {
            return rows.next() ? readPayment(rows) : null;
        }
    }

    private static PaymentRecord readPayment(ResultSet rows) throws SQLException {
        Timestamp leaseUntil = rows.getTimestamp("lease_until");
        Timestamp completedAt = rows.getTimestamp("completed_at");
        return new PaymentRecord(
                rows.getString("payment_id"),
                rows.getString("idempotency_key"),
                rows.getString("request_hash"),
                rows.getString("order_id"),
                rows.getLong("amount"),
                rows.getString("currency"),
                PaymentStatus.valueOf(rows.getString("status")),
                rows.getString("failure_code"),
                rows.getString("owner"),
                leaseUntil == null ? null : leaseUntil.toInstant(),
                rows.getTimestamp("created_at").toInstant(),
                rows.getTimestamp("updated_at").toInstant(),
                completedAt == null ? null : completedAt.toInstant()
        );
    }

    @FunctionalInterface
    private interface SqlWork<T> {
        T run(Connection connection) throws SQLException;
    }

    private <T> T withConnection(SqlWork<T> work) {
        try (Connection connection = dataSource.getConnection()) {
            return work.run(connection);
        } catch (SQLException exception) {
            throw new StorageException("Payment database operation failed", exception);
        }
    }

    private <T> T transaction(SqlWork<T> work) {
        return withConnection(connection -> {
            connection.setAutoCommit(false);
            try {
                T result = work.run(connection);
                connection.commit();
                return result;
            } catch (SQLException | RuntimeException e) {
                try {
                    connection.rollback();
                } catch (SQLException rollbackError) {
                    e.addSuppressed(rollbackError);
                }
                throw e;
            }
        });
    }
}
