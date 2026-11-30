'use strict';

/** Kho đơn hàng trên PostgreSQL, dùng chung cho mọi bản sao order-service. Xem store-memory.js. */

const { Pool } = require('pg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  order_id     TEXT PRIMARY KEY,
  client_key   TEXT UNIQUE,
  state        TEXT NOT NULL,
  data         JSONB NOT NULL,
  locked_by    TEXT,
  locked_until TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_pending_idx ON orders (state, updated_at);
`;

const TERMINAL_SQL = `('COMPLETED','FAILED','REFUNDED')`;

class PgOrderStore {
  constructor({ connectionString, pool } = {}) {
    this.pool = pool || new Pool({ connectionString });
  }

  async init() {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(735002)');
      await c.query(SCHEMA);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      c.release();
    }
  }

  async close() {
    await this.pool.end();
  }

  async create(order, owner, leaseMs) {
    const ins = await this.pool.query(
      `INSERT INTO orders (order_id, client_key, state, data, locked_by, locked_until)
       VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 millisecond')
       ON CONFLICT (client_key) DO NOTHING
       RETURNING data`,
      [order.orderId, order.clientKey || null, order.state, order, owner, leaseMs],
    );
    if (ins.rows[0]) return { order: ins.rows[0].data, created: true };
    const cur = await this.pool.query('SELECT data FROM orders WHERE client_key = $1', [order.clientKey]);
    return { order: cur.rows[0].data, created: false };
  }

  async save(order, owner, leaseMs) {
    const r = await this.pool.query(
      `UPDATE orders SET state = $3, data = $4, updated_at = now(),
              locked_until = now() + $5 * interval '1 millisecond'
       WHERE order_id = $1 AND locked_by = $2`,
      [order.orderId, owner, order.state, order, leaseMs],
    );
    return r.rowCount > 0;
  }

  async release(orderId, owner) {
    await this.pool.query(
      'UPDATE orders SET locked_by = NULL, locked_until = NULL WHERE order_id = $1 AND locked_by = $2',
      [orderId, owner]);
  }

  async get(orderId) {
    const { rows } = await this.pool.query('SELECT data FROM orders WHERE order_id = $1', [orderId]);
    return rows[0] ? rows[0].data : null;
  }

  async claimStale(owner, leaseMs, minAgeMs, limit) {
    const { rows } = await this.pool.query(
      `UPDATE orders SET locked_by = $1, locked_until = now() + $2 * interval '1 millisecond'
       WHERE order_id IN (
         SELECT order_id FROM orders
         WHERE state NOT IN ${TERMINAL_SQL}
           AND (locked_until IS NULL OR locked_until < now())
           AND updated_at < now() - $3 * interval '1 millisecond'
         ORDER BY updated_at
         LIMIT $4
         FOR UPDATE SKIP LOCKED)
       RETURNING data`,
      [owner, leaseMs, minAgeMs, limit],
    );
    return rows.map((r) => r.data);
  }
}

module.exports = { PgOrderStore };
