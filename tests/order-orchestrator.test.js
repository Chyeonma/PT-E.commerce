'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { OrderOrchestrator } = require('../services/order/application/order-orchestrator');
const { OrderReconciler } = require('../services/order/application/order-reconciler');
const { MemoryOrderStore } = require('../services/order/infrastructure/persistence/memory-order-store');
const { createOrder } = require('../services/order/domain/order');

const quiet = { warn() {} };
const body = (items = [{ sku: 'P1', quantity: 2 }]) => ({ customerId: 'c1', items, payment: { token: 'tok_ok' } });
const ok = (data, status = 200) => ({ status, data, transient: false });

function fixture(override = () => {}, options = {}) {
  const calls = [];
  const store = options.store || new MemoryOrderStore();
  const downstream = { async call(method, path, options = {}) {
    calls.push({ method, path, ...options });
    const result = await override(method, path, options);
    if (result) return result;
    if (path.startsWith('/pricing/')) return ok({ unitPrice: 10, currency: 'VND' });
    if (path === '/inventory/reservations') return ok({ reservationId: 'res_test',
      orderId: options.body.orderId, expiresAt: new Date(Date.now() + 30000).toISOString() }, 201);
    if (path.endsWith('/confirm')) return ok({ reservationId: 'res_test', status: 'CONFIRMED' });
    if (path === '/payments') return ok({ ...options.body, paymentId: 'pay_test', status: 'SUCCEEDED' }, 201);
    if (path.endsWith('/release')) return ok({ status: 'RELEASED' });
    throw new Error(`Unexpected request: ${method} ${path}`);
  } };
  const orchestrator = new OrderOrchestrator({ store, downstream, logger: quiet, ...options });
  return { store, calls, orchestrator };
}

test('order: malformed payment success stays pending without confirming inventory', async (t) => {
  for (const change of [{ status: 'FAILED' }, { paymentId: null }, { orderId: 'another-order' },
    { amount: 999 }, { currency: 'USD' }]) {
    await t.test(JSON.stringify(change), async () => {
      const { orchestrator, calls } = fixture((method, path, { body }) => path === '/payments'
        ? ok({ ...body, paymentId: 'pay_test', status: 'SUCCEEDED', ...change }, 201) : undefined);
      const { order } = await orchestrator.create(body());
      assert.equal(order.state, 'PAYMENT_PENDING');
      assert.match(order.lastError, /invalid payment success/);
      assert.equal(calls.some((c) => c.path.endsWith('/confirm')), false);
      assert.equal(calls.find((c) => c.path === '/payments').body.chargeBefore, order.reservation.expiresAt);
    });
  }
});

test('order: unsafe multiplication or addition fails before reserving stock or charging', async () => {
  for (const items of [[{ sku: 'P1', quantity: 2 }], [{ sku: 'P1', quantity: 1 }, { sku: 'P2', quantity: 1 }]]) {
    const { orchestrator, calls } = fixture((method, path) => path.startsWith('/pricing/')
      ? ok({ unitPrice: Number.MAX_SAFE_INTEGER, currency: 'VND' }) : undefined);
    const { order } = await orchestrator.create(body(items));
    assert.equal(order.state, 'FAILED');
    assert.equal(order.failureReason, 'invalid_total_amount');
    assert.ok(calls.every((c) => c.path.startsWith('/pricing/')));
  }
});

test('order: zero price is rejected before reserving stock', async () => {
  const { orchestrator, calls } = fixture(() => ok({ unitPrice: 0, currency: 'VND' }));
  const { order } = await orchestrator.create(body());
  assert.equal(order.failureReason, 'pricing_error');
  assert.equal(calls.length, 1);
});

test('order: malformed confirmation or refund cannot finish an order', async () => {
  const confirm = fixture((method, path) => path.endsWith('/confirm') ? ok({ status: 'CONFIRMED' }) : undefined);
  assert.equal((await confirm.orchestrator.create(body())).order.state, 'PAID');
  const refund = fixture((method, path) => {
    if (path.endsWith('/confirm')) return { status: 409, data: { error: 'reservation_expired' } };
    if (path.endsWith('/refund')) return ok({ paymentId: 'pay_test', status: 'REFUNDED' });
  });
  assert.equal((await refund.orchestrator.create(body())).order.state, 'REFUND_PENDING');
});

test('order: heartbeat keeps the lease during a slow downstream call', async () => {
  let store;
  const setup = fixture(async (method, path) => {
    if (path !== '/payments') return;
    await delay(500);
    assert.equal(await store.claimNext('other-replica', 300), null);
    await delay(300);
  }, { leaseMs: 300 });
  store = setup.store;
  assert.equal((await setup.orchestrator.create(body())).order.state, 'COMPLETED');
});

test('order: a stale driver cannot overwrite or release a newer lease on the same instance', async () => {
  let now = Date.now();
  const store = new MemoryOrderStore({ now: () => now });
  let current;
  const { orchestrator, calls } = fixture(async () => {
    now += 60001;
    current = await store.claimNext('same-instance', 60000);
    await store.save({ ...current.order, state: 'FAILED', failureReason: 'handled_elsewhere' }, current.leaseToken, 60000);
  }, { store, instanceId: 'same-instance', leaseMs: 60000 });
  const { order } = await orchestrator.create(body());
  assert.equal(order.failureReason, 'handled_elsewhere');
  assert.equal(calls.length, 1);
  assert.equal(await store.renewLease(order.orderId, current.leaseToken, 60000), true);
});

test('reconciler: claims just before each drive and visits waiting orders once per batch', async () => {
  const store = new MemoryOrderStore();
  const orders = [createOrder(body()), createOrder(body())];
  for (const order of orders) {
    const created = await store.create(order, 'request', 60000);
    await store.release(order.orderId, created.leaseToken);
  }
  const visited = [];
  const orchestrator = { store, instanceId: 'worker', leaseMs: 60000, async drive(order, token) {
    visited.push(order.orderId);
    assert.equal([...store.rows.values()].filter((row) => row.token).length, 1);
    await store.release(order.orderId, token);
    return order;
  } };
  const worker = new OrderReconciler({ orchestrator, minAgeMs: 0, logger: quiet });
  const first = worker.runOnce();
  assert.equal(first, worker.runOnce());
  assert.equal((await first).length, 2);
  assert.equal(new Set(visited).size, 2);
  await worker.stop();
  assert.deepEqual(await worker.runOnce(), []);
});
