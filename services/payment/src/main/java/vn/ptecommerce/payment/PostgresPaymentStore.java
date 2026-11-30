package vn.ptecommerce.payment;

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

final class PostgresPaymentStore implements PaymentStore {
    private final DataSource dataSource;

    PostgresPaymentStore(String databaseUrl) {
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
                if (credentials.length == 2) source.setPassword(decode(credentials[1]));
            }
        }
        source.setConnectTimeout(3);
        source.setSocketTimeout(10);
        dataSource = source;
    }

    private static String decode(String value) {
        return URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8);
    }

    @Override public void init() throws SQLException {
        String schema;
        try (var in = PostgresPaymentStore.class.getResourceAsStream("/payment-schema.sql")) {
            if (in == null) throw new IOException("Missing payment-schema.sql");
            schema = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new SQLException("Cannot load payment schema", e);
        }
        transaction(c -> {
            try (var statement = c.createStatement()) {
                statement.execute("SELECT pg_advisory_xact_lock(735001)");
                statement.execute(schema);
            }
            return null;
        });
    }

    @Override public Begin begin(NewPayment p) throws SQLException {
        try (Connection c = dataSource.getConnection()) {
            PaymentRecord inserted = one(c, """
                    INSERT INTO payments (payment_id, idempotency_key, request_hash, order_id, amount,
                                          currency, status, owner, lease_until)
                    VALUES (?, ?, ?, ?, ?, ?, 'PROCESSING', ?, now() + ? * interval '1 millisecond')
                    ON CONFLICT (idempotency_key) DO NOTHING RETURNING *
                    """, p.paymentId(), p.key(), p.requestHash(), p.orderId(), p.amount(), p.currency(),
                    p.owner(), p.leaseMs());
            if (inserted != null) return new Begin(inserted, true);
            PaymentRecord takeover = one(c, """
                    UPDATE payments SET owner = ?, lease_until = now() + ? * interval '1 millisecond', updated_at = now()
                    WHERE idempotency_key = ? AND status = 'PROCESSING' AND lease_until < now() AND request_hash = ?
                    RETURNING *
                    """, p.owner(), p.leaseMs(), p.key(), p.requestHash());
            if (takeover != null) return new Begin(takeover, true);
            return new Begin(one(c, "SELECT * FROM payments WHERE idempotency_key = ?", p.key()), false);
        }
    }

    @Override public PaymentRecord complete(String paymentId, boolean succeeded, String failureCode) throws SQLException {
        return transaction(c -> {
            PaymentRecord p = one(c, "SELECT * FROM payments WHERE payment_id = ? FOR UPDATE", paymentId);
            if (p == null) throw new SQLException("payment not found");
            if (!p.status().equals("PROCESSING")) return p;
            if (succeeded) addLedger(c, p, "charge");
            return one(c, """
                    UPDATE payments SET status = ?, failure_code = ?, lease_until = NULL, updated_at = now()
                    WHERE payment_id = ? RETURNING *
                    """, succeeded ? "SUCCEEDED" : "FAILED", failureCode, paymentId);
        });
    }

    @Override public Refund refund(String paymentId) throws SQLException {
        return transaction(c -> {
            PaymentRecord p = one(c, "SELECT * FROM payments WHERE payment_id = ? FOR UPDATE", paymentId);
            if (p == null) return new Refund(null, null, false);
            if (p.status().equals("REFUNDED")) return new Refund(p, null, false);
            if (!p.status().equals("SUCCEEDED")) return new Refund(p, "not_refundable", false);
            addLedger(c, p, "refund");
            return new Refund(one(c, """
                    UPDATE payments SET status = 'REFUNDED', updated_at = now() WHERE payment_id = ? RETURNING *
                    """, paymentId), null, true);
        });
    }

    @Override public PaymentRecord get(String paymentId) throws SQLException {
        try (Connection c = dataSource.getConnection()) {
            return one(c, "SELECT * FROM payments WHERE payment_id = ?", paymentId);
        }
    }

    @Override public List<PaymentRecord> listByOrder(String orderId) throws SQLException {
        try (Connection c = dataSource.getConnection();
             PreparedStatement s = prepare(c, "SELECT * FROM payments WHERE order_id = ? ORDER BY created_at", orderId);
             ResultSet rs = s.executeQuery()) {
            List<PaymentRecord> result = new ArrayList<>();
            while (rs.next()) result.add(record(rs));
            return result;
        }
    }

    @Override public List<LedgerEntry> ledgerFor(String orderId) throws SQLException {
        String sql = "SELECT * FROM payment_ledger" + (orderId == null ? "" : " WHERE order_id = ?") + " ORDER BY id";
        Object[] args = orderId == null ? new Object[0] : new Object[]{orderId};
        try (Connection c = dataSource.getConnection(); PreparedStatement s = prepare(c, sql, args);
             ResultSet rs = s.executeQuery()) {
            List<LedgerEntry> result = new ArrayList<>();
            while (rs.next()) result.add(new LedgerEntry(rs.getString("payment_id"), rs.getString("order_id"),
                    rs.getString("kind"), rs.getLong("amount"), rs.getTimestamp("created_at").toInstant().toString()));
            return result;
        }
    }

    private static void addLedger(Connection c, PaymentRecord p, String kind) throws SQLException {
        try (var s = prepare(c, """
                INSERT INTO payment_ledger (payment_id, order_id, kind, amount) VALUES (?, ?, ?, ?)
                ON CONFLICT (payment_id, kind) DO NOTHING
                """, p.paymentId(), p.orderId(), kind, p.amount())) {
            s.executeUpdate();
        }
    }

    private static PreparedStatement prepare(Connection c, String sql, Object... args) throws SQLException {
        PreparedStatement s = c.prepareStatement(sql);
        for (int i = 0; i < args.length; i++) s.setObject(i + 1, args[i]);
        return s;
    }

    private static PaymentRecord one(Connection c, String sql, Object... args) throws SQLException {
        try (var s = prepare(c, sql, args); var rs = s.executeQuery()) {
            return rs.next() ? record(rs) : null;
        }
    }

    private static PaymentRecord record(ResultSet rs) throws SQLException {
        Timestamp lease = rs.getTimestamp("lease_until");
        return new PaymentRecord(rs.getString("payment_id"), rs.getString("idempotency_key"),
                rs.getString("request_hash"), rs.getString("order_id"), rs.getLong("amount"),
                rs.getString("currency"), rs.getString("status"), rs.getString("failure_code"),
                rs.getString("owner"), lease == null ? null : lease.toInstant(),
                rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("updated_at").toInstant());
    }

    @FunctionalInterface private interface Work<T> { T run(Connection c) throws SQLException; }

    private <T> T transaction(Work<T> work) throws SQLException {
        try (Connection c = dataSource.getConnection()) {
            c.setAutoCommit(false);
            try {
                T result = work.run(c);
                c.commit();
                return result;
            } catch (SQLException | RuntimeException e) {
                try { c.rollback(); } catch (SQLException rollback) { e.addSuppressed(rollback); }
                throw e;
            }
        }
    }
}
