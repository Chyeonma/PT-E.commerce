package vn.ptecommerce.payment.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.*;

import java.net.URI;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import vn.ptecommerce.payment.domain.PaymentRecord;
import vn.ptecommerce.payment.domain.PaymentStatus;
import vn.ptecommerce.payment.domain.PaymentStore;

@EnabledIfEnvironmentVariable(named = "PAYMENT_TEST_DATABASE_URL", matches = ".+")
class PostgresPaymentStoreTest extends PaymentStoreContract {
    @Override PaymentStore[] stores() {
        String url = System.getenv("PAYMENT_TEST_DATABASE_URL");
        return new PaymentStore[]{new PostgresPaymentStore(url), new PostgresPaymentStore(url)};
    }

    @Test void legacyRefundedPaymentRecoversItsOriginalCompletionTime() throws Exception {
        String paymentId = "pay_legacy_" + UUID.randomUUID();
        Instant chargedAt = Instant.parse("2025-01-01T00:00:00Z");
        Instant refundedAt = chargedAt.plusSeconds(10);

        // An old service wrote no completed_at column. Seed that shape without changing existing data.
        try (Connection connection = openTestConnection()) {
            try (var insert = connection.prepareStatement("""
                    INSERT INTO payments (payment_id, idempotency_key, request_hash, order_id, amount,
                                          currency, status, created_at, updated_at)
                    VALUES (?, ?, 'legacy-hash', ?, 300000, 'VND', 'REFUNDED', ?, ?)
                    """)) {
                insert.setString(1, paymentId);
                insert.setString(2, paymentId + ":pay");
                insert.setString(3, orderId);
                insert.setTimestamp(4, Timestamp.from(chargedAt.minusSeconds(1)));
                insert.setTimestamp(5, Timestamp.from(refundedAt));
                insert.executeUpdate();
            }
            try (var insert = connection.prepareStatement("""
                    INSERT INTO payment_ledger (payment_id, order_id, kind, amount, created_at)
                    VALUES (?, ?, 'charge', 300000, ?), (?, ?, 'refund', 300000, ?)
                    """)) {
                insert.setString(1, paymentId);
                insert.setString(2, orderId);
                insert.setTimestamp(3, Timestamp.from(chargedAt));
                insert.setString(4, paymentId);
                insert.setString(5, orderId);
                insert.setTimestamp(6, Timestamp.from(refundedAt));
                insert.executeUpdate();
            }
        }

        first.init();
        PaymentRecord payment = first.get(paymentId);
        assertEquals(PaymentStatus.REFUNDED, payment.status());
        assertEquals(refundedAt, payment.updatedAt());
        assertEquals(chargedAt, payment.completedAt());
        assertEquals(PaymentStatus.SUCCEEDED, payment.originalChargeResult().status());
        assertEquals(chargedAt, payment.originalChargeResult().updatedAt());
    }

    private Connection openTestConnection() throws SQLException {
        String databaseUrl = System.getenv("PAYMENT_TEST_DATABASE_URL");
        if (databaseUrl.startsWith("jdbc:")) {
            return DriverManager.getConnection(databaseUrl);
        }

        URI uri = URI.create(databaseUrl);
        String authority = uri.getRawAuthority();
        authority = authority.substring(authority.lastIndexOf('@') + 1);
        String jdbcUrl = "jdbc:postgresql://" + authority + uri.getRawPath();
        if (uri.getRawQuery() != null) {
            jdbcUrl += "?" + uri.getRawQuery();
        }
        Properties credentials = new Properties();
        if (uri.getUserInfo() != null) {
            String[] parts = uri.getUserInfo().split(":", 2);
            credentials.setProperty("user", parts[0]);
            if (parts.length == 2) {
                credentials.setProperty("password", parts[1]);
            }
        }
        return DriverManager.getConnection(jdbcUrl, credentials);
    }
}
