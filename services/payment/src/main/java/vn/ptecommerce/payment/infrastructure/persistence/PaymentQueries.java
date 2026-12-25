package vn.ptecommerce.payment.infrastructure.persistence;

final class PaymentQueries {
    private PaymentQueries() {}

    // Khóa mới chỉ được nhận trước hạn giữ hàng. Hai replica tranh cùng khóa, chỉ một bên chèn được.
    static final String INSERT_PAYMENT = """
            INSERT INTO payments (payment_id, idempotency_key, request_hash, order_id, amount,
                                  currency, status, owner, lease_until)
            SELECT ?, ?, ?, ?, ?, ?, 'PROCESSING', ?, now() + ? * interval '1 millisecond'
            WHERE ?::timestamptz IS NULL OR now() < ?::timestamptz
            ON CONFLICT (idempotency_key) DO NOTHING RETURNING *
            """;

    // Nếu replica cũ ngừng hoạt động, chỉ yêu cầu cùng nội dung mới được tiếp quản sau khi hết lease.
    static final String TAKE_OVER = """
            UPDATE payments SET owner = ?, lease_until = now() + ? * interval '1 millisecond', updated_at = now()
            WHERE idempotency_key = ? AND status = 'PROCESSING' AND lease_until < now() AND request_hash = ?
            RETURNING *
            """;

    static final String GET_BY_KEY = "SELECT * FROM payments WHERE idempotency_key = ?";
    static final String GET = "SELECT * FROM payments WHERE payment_id = ?";
    static final String LOCK = GET + " FOR UPDATE";
    static final String BY_ORDER = "SELECT * FROM payments WHERE order_id = ? ORDER BY created_at";

    static final String COMPLETE_CHARGE = """
            UPDATE payments SET status = ?, failure_code = ?, lease_until = NULL,
                                updated_at = now(), completed_at = now()
            WHERE payment_id = ? RETURNING *
            """;

    static final String REFUND = """
            UPDATE payments SET status = 'REFUNDED', updated_at = now() WHERE payment_id = ? RETURNING *
            """;

    // Mỗi payment chỉ có tối đa một dòng thu tiền và một dòng hoàn tiền.
    static final String ADD_LEDGER = """
            INSERT INTO payment_ledger (payment_id, order_id, kind, amount) VALUES (?, ?, ?, ?)
            ON CONFLICT (payment_id, kind) DO NOTHING
            """;

    static final String LEDGER = "SELECT * FROM payment_ledger ORDER BY id";
    static final String LEDGER_BY_ORDER = "SELECT * FROM payment_ledger WHERE order_id = ? ORDER BY id";
}
