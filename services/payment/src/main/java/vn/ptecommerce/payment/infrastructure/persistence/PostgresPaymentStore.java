package vn.ptecommerce.payment.infrastructure.persistence;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;
import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

public final class PostgresPaymentStore implements PaymentStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public PostgresPaymentStore(DataSource dataSource) {
        jdbc = new JdbcTemplate(dataSource);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    @Override
    public void init() {
        try {
            String schema = new ClassPathResource("payment-schema.sql").getContentAsString(StandardCharsets.UTF_8);
            transactions.executeWithoutResult(status -> {
                jdbc.execute("SELECT pg_advisory_xact_lock(735001)");
                jdbc.execute(schema);
            });
        } catch (IOException | DataAccessException | TransactionException error) {
            throw new StorageException("Cannot initialize Payment schema", error);
        }
    }

    @Override
    public ClaimResult claimPayment(NewPayment payment) {
        Timestamp deadline = payment.chargeBefore() == null ? null : Timestamp.from(payment.chargeBefore());
        PaymentRecord inserted = queryPayment(PaymentQueries.INSERT_PAYMENT,
                payment.paymentId(), payment.idempotencyKey(), payment.requestHash(),
                payment.orderId(), payment.amount(), payment.currency(),
                payment.owner(), payment.leaseMs(), deadline, deadline);
        if (inserted != null) {
            return new ClaimResult(inserted, true);
        }
        PaymentRecord takeover = queryPayment(PaymentQueries.TAKE_OVER,
                payment.owner(), payment.leaseMs(), payment.idempotencyKey(), payment.requestHash());
        if (takeover != null) {
            return new ClaimResult(takeover, true);
        }
        PaymentRecord existing = queryPayment(PaymentQueries.GET_BY_KEY, payment.idempotencyKey());
        return new ClaimResult(existing, false);
    }

    @Override
    public PaymentRecord completeCharge(String paymentId, boolean succeeded, String failureCode) {
        // Khóa dòng, ghi sổ và cập nhật kết quả trong cùng một giao dịch.
        return transactions.execute(status -> {
            PaymentRecord payment = queryPayment(PaymentQueries.LOCK, paymentId);
            if (payment == null) {
                throw new StorageException("Payment not found", null);
            }
            if (payment.status() != PaymentStatus.PROCESSING) {
                return payment;
            }
            if (succeeded) {
                addLedger(payment, "charge");
            }
            PaymentStatus nextStatus = succeeded ? PaymentStatus.SUCCEEDED : PaymentStatus.FAILED;
            return queryPayment(PaymentQueries.COMPLETE_CHARGE, nextStatus.name(), failureCode, paymentId);
        });
    }

    @Override
    public RefundResult refund(String paymentId) {
        return transactions.execute(status -> {
            PaymentRecord payment = queryPayment(PaymentQueries.LOCK, paymentId);
            if (payment == null || payment.status() != PaymentStatus.SUCCEEDED) {
                return new RefundResult(payment, false);
            }
            addLedger(payment, "refund");
            return new RefundResult(queryPayment(PaymentQueries.REFUND, paymentId), true);
        });
    }

    @Override
    public PaymentRecord get(String paymentId) {
        return queryPayment(PaymentQueries.GET, paymentId);
    }

    @Override
    public List<PaymentRecord> listByOrder(String orderId) {
        return jdbc.query(PaymentQueries.BY_ORDER,
                (rows, index) -> readPayment(rows), orderId);
    }

    @Override
    public List<LedgerEntry> ledgerFor(String orderId) {
        String sql = orderId == null ? PaymentQueries.LEDGER : PaymentQueries.LEDGER_BY_ORDER;
        Object[] args = orderId == null ? new Object[0] : new Object[]{orderId};
        return jdbc.query(sql, (rows, index) -> new LedgerEntry(
                rows.getString("payment_id"), rows.getString("order_id"), rows.getString("kind"),
                rows.getLong("amount"), rows.getTimestamp("created_at").toInstant().toString()), args);
    }

    private void addLedger(PaymentRecord payment, String kind) {
        jdbc.update(PaymentQueries.ADD_LEDGER, payment.paymentId(), payment.orderId(), kind, payment.amount());
    }

    private PaymentRecord queryPayment(String sql, Object... args) {
        return jdbc.query(sql, rows -> rows.next() ? readPayment(rows) : null, args);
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
}
