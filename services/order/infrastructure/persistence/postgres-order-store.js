'use strict';

const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { assertSameRequest } = require('../../domain/order');

const SCHEMA = `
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
`;

class PgOrderStore {
  constructor({ connectionString, pool } = {}) {
    this.pool = pool || new Pool({ connectionString });
  }

  async init() {
    const connection = await this.pool.connect();
    try {
      await connection.query('BEGIN');
      await connection.query('SELECT pg_advisory_xact_lock(735002)');
      await connection.query(SCHEMA);
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  async close() { await this.pool.end(); }

  async create(order, owner, leaseMs) {
    const token = randomUUID();
    const inserted = await this.pool.query(
      `INSERT INTO orders (order_id, client_key, state, data, locked_by, locked_until, lease_token)
       VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 millisecond', $7)
       ON CONFLICT (client_key) DO NOTHING RETURNING data`,
      [order.orderId, order.clientKey || null, order.state, order, owner, leaseMs, token],
    );
    if (inserted.rows[0]) return { order: inserted.rows[0].data, created: true, leaseToken: token };
    const existing = await this.pool.query('SELECT data FROM orders WHERE client_key = $1', [order.clientKey]);
    assertSameRequest(existing.rows[0].data, order);
    return { order: existing.rows[0].data, created: false };
  }

  async renewLease(orderId, token, leaseMs) {
    const result = await this.pool.query(
      `UPDATE orders SET locked_until = now() + $3 * interval '1 millisecond'
       WHERE order_id = $1 AND lease_token = $2 AND locked_until > now()`,
      [orderId, token, leaseMs],
    );
    return result.rowCount === 1;
  }

  async save(order, token, leaseMs) {
    const result = await this.pool.query(
      `UPDATE orders SET state = $3, data = $4, updated_at = now(),
                         locked_until = now() + $5 * interval '1 millisecond'
       WHERE order_id = $1 AND lease_token = $2 AND locked_until > now()`,
      [order.orderId, token, order.state, order, leaseMs],
    );
    return result.rowCount === 1;
  }

  async release(orderId, token) {
    await this.pool.query(
      `UPDATE orders SET locked_by = NULL, locked_until = NULL, lease_token = NULL
       WHERE order_id = $1 AND lease_token = $2`, [orderId, token],
    );
  }

  async get(orderId) {
    const result = await this.pool.query('SELECT data FROM orders WHERE order_id = $1', [orderId]);
    return result.rows[0]?.data || null;
  }

  async claimNext(owner, leaseMs, minAgeMs = 0, excludeIds = []) {
    const token = randomUUID();
    const result = await this.pool.query(
      `WITH candidate AS (
         SELECT order_id FROM orders
         WHERE state NOT IN ('COMPLETED', 'FAILED', 'REFUNDED')
           AND (locked_until IS NULL OR locked_until <= now())
           AND updated_at <= now() - $3 * interval '1 millisecond'
           AND NOT (order_id = ANY($4::text[]))
         ORDER BY updated_at, order_id LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE orders SET locked_by = $1, locked_until = now() + $2 * interval '1 millisecond',
                         lease_token = $5
       FROM candidate WHERE orders.order_id = candidate.order_id RETURNING orders.data`,
      [owner, leaseMs, minAgeMs, excludeIds, token],
    );
    return result.rows[0] ? { order: result.rows[0].data, leaseToken: token } : null;
  }
}

module.exports = { PgOrderStore };
