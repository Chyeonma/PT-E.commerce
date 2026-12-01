CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    client_key TEXT UNIQUE,
    state TEXT NOT NULL,
    data JSONB NOT NULL,
    locked_by TEXT,
    locked_until TIMESTAMPTZ,
    lease_token TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS lease_token TEXT;
CREATE INDEX IF NOT EXISTS orders_pending_idx ON orders (state, updated_at);
