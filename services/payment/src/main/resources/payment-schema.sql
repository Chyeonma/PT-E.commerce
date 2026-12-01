-- Compatible with the previous Node.js service; existing payments and keys remain valid.
CREATE TABLE IF NOT EXISTS payments (
    payment_id TEXT PRIMARY KEY,
    idempotency_key TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL,
    order_id TEXT NOT NULL,
    amount BIGINT NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PROCESSING','SUCCEEDED','FAILED','REFUNDED')),
    failure_code TEXT,
    owner TEXT,
    lease_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);
CREATE TABLE IF NOT EXISTS payment_ledger (
    id BIGSERIAL PRIMARY KEY,
    payment_id TEXT NOT NULL REFERENCES payments (payment_id),
    order_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('charge','refund')),
    amount BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (payment_id, kind)
);

-- Keep the charge completion time separate from later changes such as refunds.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
UPDATE payments AS payment
SET completed_at = COALESCE(
    (SELECT entry.created_at FROM payment_ledger AS entry
     WHERE entry.payment_id = payment.payment_id AND entry.kind = 'charge'),
    payment.updated_at
)
WHERE payment.completed_at IS NULL AND payment.status <> 'PROCESSING';
