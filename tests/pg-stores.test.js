'use strict';

// Kiểm thử kho PostgreSQL của Order. Payment đã chuyển sang JUnit trong services/payment.
// Bỏ qua nếu không có DATABASE_URL.
//   DATABASE_URL=postgres://... node --test tests/pg-stores.test.js
// Cần `npm install` trong services/order (để có thư viện pg).
const test = require('node:test');
const assert = require('node:assert');

const DB = process.env.DATABASE_URL;
const opts = { skip: DB ? false : 'DATABASE_URL not set' };

test('pg order: dedup theo client key, lease và claimStale', opts, async (t) => {
  const { PgOrderStore } = require('../services/order/store-pg');
  const s1 = new PgOrderStore({ connectionString: DB });
  const s2 = new PgOrderStore({ connectionString: DB });
  await Promise.all([s1.init(), s2.init()]);
  t.after(() => Promise.all([s1.close(), s2.close()]));

  const id = `ord_pgo_${Date.now()}`;
  const order = { orderId: id, clientKey: `ck_${id}`, state: 'PAYMENT_PENDING', history: [] };
  const [c1, c2] = await Promise.all([
    s1.create(order, 'o1', 60000),
    s2.create({ ...order, orderId: `${id}_dup` }, 'o2', 60000),
  ]);
  assert.strictEqual([c1.created, c2.created].filter(Boolean).length, 1);
  const winner = c1.created ? 'o1' : 'o2';
  const loser = c1.created ? 'o2' : 'o1';
  const winId = c1.created ? c1.order.orderId : c2.order.orderId;

  assert.strictEqual(await s1.save({ ...order, orderId: winId }, loser, 1000), false, 'không giữ lease thì không được lưu');
  assert.strictEqual(await s1.save({ ...order, orderId: winId }, winner, 1000), true);
  await s1.release(winId, winner);
  const claimed = await s2.claimStale('o3', 1000, 0, 50);
  assert.ok(claimed.some((o) => o.orderId === winId));
  const again = await s1.claimStale('o4', 1000, 0, 50);
  assert.ok(!again.some((o) => o.orderId === winId), 'đã có người giữ lease');
});
