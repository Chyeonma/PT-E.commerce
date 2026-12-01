'use strict';

const { randomUUID } = require('node:crypto');
const { orderStoreContract } = require('./helpers/order-store-contract');

orderStoreContract('PostgreSQL', async (t) => {
  const { Pool } = require('../services/order/node_modules/pg');
  const { PgOrderStore } = require('../services/order/infrastructure/persistence/postgres-order-store');
  const admin = new Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `order_test_${randomUUID().replaceAll('-', '')}`;
  const config = { connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` };
  const first = new PgOrderStore({ pool: new Pool(config) });
  const second = new PgOrderStore({ pool: new Pool(config) });
  t.after(async () => {
    await Promise.all([first.close(), second.close()]);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  // Exercise migration from the previous schema alongside concurrent initialization.
  await first.pool.query(`CREATE TABLE orders (
    order_id TEXT PRIMARY KEY, client_key TEXT UNIQUE, state TEXT NOT NULL, data JSONB NOT NULL,
    locked_by TEXT, locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await Promise.all([first.init(), second.init()]);
  return { first, second, expire: (id) => first.pool.query(
    "UPDATE orders SET locked_until = now() - interval '1 second' WHERE order_id = $1", [id]) };
}, { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL not set' });
