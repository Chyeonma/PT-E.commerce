package vn.ptecommerce.order.infrastructure.persistence;

final class OrderQueries {
    private OrderQueries() {}

    static final String CREATE = """
            INSERT INTO orders (order_id, client_key, state, data, locked_by, locked_until, lease_token)
            VALUES (?, ?, ?, ?::jsonb, ?, now() + ? * interval '1 millisecond', ?)
            ON CONFLICT (client_key) DO NOTHING
            RETURNING data
            """;

    static final String GET = "SELECT data FROM orders WHERE order_id = ?";
    static final String GET_BY_KEY = "SELECT data FROM orders WHERE client_key = ?";

    // Replica mất quyền xử lý không thể ghi đè kết quả của replica mới.
    static final String SAVE = """
            UPDATE orders
            SET state = ?, data = ?::jsonb, updated_at = now(),
                locked_until = now() + ? * interval '1 millisecond'
            WHERE order_id = ? AND lease_token = ? AND locked_until > now()
            """;

    static final String RENEW = """
            UPDATE orders
            SET locked_until = now() + ? * interval '1 millisecond'
            WHERE order_id = ? AND lease_token = ? AND locked_until > now()
            """;

    static final String RELEASE = """
            UPDATE orders
            SET locked_by = NULL, locked_until = NULL, lease_token = NULL
            WHERE order_id = ? AND lease_token = ?
            """;

    // SKIP LOCKED giúp các replica bỏ qua đơn đang được replica khác chọn.
    static final String CLAIM_NEXT = """
            WITH candidate AS (
                SELECT order_id
                FROM orders
                WHERE state NOT IN ('COMPLETED', 'FAILED', 'REFUNDED')
                  AND (locked_until IS NULL OR locked_until <= now())
                  AND updated_at <= now() - ? * interval '1 millisecond'
                  AND NOT (order_id = ANY(?::text[]))
                ORDER BY updated_at, order_id
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            )
            UPDATE orders
            SET locked_by = ?, locked_until = now() + ? * interval '1 millisecond', lease_token = ?
            FROM candidate
            WHERE orders.order_id = candidate.order_id
            RETURNING orders.data
            """;
}
