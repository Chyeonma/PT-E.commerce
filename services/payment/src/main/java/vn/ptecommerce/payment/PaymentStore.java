package vn.ptecommerce.payment;

import java.sql.SQLException;
import java.util.List;

interface PaymentStore extends AutoCloseable {
    record NewPayment(String key, String requestHash, String paymentId, String orderId, long amount,
                      String currency, String owner, long leaseMs) {}
    record Begin(PaymentRecord payment, boolean acquired) {}
    record Refund(PaymentRecord payment, String error, boolean changed) {}
    record LedgerEntry(String paymentId, String orderId, String kind, long amount, String createdAt) {}

    default void init() throws SQLException {}
    Begin begin(NewPayment payment) throws SQLException;
    PaymentRecord complete(String paymentId, boolean succeeded, String failureCode) throws SQLException;
    Refund refund(String paymentId) throws SQLException;
    PaymentRecord get(String paymentId) throws SQLException;
    List<PaymentRecord> listByOrder(String orderId) throws SQLException;
    List<LedgerEntry> ledgerFor(String orderId) throws SQLException;
    @Override default void close() throws SQLException {}
}
