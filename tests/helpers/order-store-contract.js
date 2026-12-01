'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrder } = require('../../services/order/domain/order');

const body = (over = {}) => ({ customerId: 'c1', items: [{ sku: 'P1', quantity: 2 }],
  payment: { token: 'tok_ok' }, ...over });

function orderStoreContract(name, fixture, options = {}) {
  test(`${name}: order storage contract`, options, async (t) => {
    await t.test('concurrent dedup validates input and keeps one lease', async (t) => {
      const { first, second } = await fixture(t);
      const results = await Promise.all([
        first.create(createOrder(body(), 'same-key'), 'A', 60000),
        second.create(createOrder(body(), 'same-key'), 'B', 60000),
      ]);
      assert.equal(results.filter((r) => r.created).length, 1);
      assert.equal(results[0].order.orderId, results[1].order.orderId);
      for (const change of [{ customerId: 'c2' }, { items: [{ sku: 'P1', quantity: 1 }] },
        { payment: { token: 'different' } }]) {
        await assert.rejects(second.create(createOrder(body(change), 'same-key'), 'B', 60000),
          { code: 'idempotency_key_mismatch' });
      }
      assert.equal(await second.claimNext('C', 60000), null);
    });

    await t.test('expired token cannot save, renew or release a new lease with the same owner', async (t) => {
      const { first, second, expire } = await fixture(t);
      const order = createOrder(body(), 'fencing');
      const old = await first.create(order, 'same-instance', 60000);
      await expire(order.orderId);
      assert.equal(await first.save(order, old.leaseToken, 60000), false);
      assert.equal(await first.renewLease(order.orderId, old.leaseToken, 60000), false);
      const current = await second.claimNext('same-instance', 60000);
      assert.notEqual(current.leaseToken, old.leaseToken);
      assert.equal(await second.save({ ...order, state: 'PAID' }, current.leaseToken, 60000), true);
      assert.equal(await first.save(order, old.leaseToken, 60000), false);
      await first.release(order.orderId, old.leaseToken);
      assert.equal(await first.claimNext('other', 60000), null);
      assert.equal((await first.get(order.orderId)).state, 'PAID');
      assert.equal(await second.renewLease(order.orderId, current.leaseToken, 60000), true);
      await second.release(order.orderId, current.leaseToken);
      assert.ok(await first.claimNext('other', 60000));
    });

    await t.test('old orders without hashes remain replayable after pricing', async (t) => {
      const { first, second } = await fixture(t);
      const old = createOrder(body(), 'legacy');
      delete old.requestHash;
      old.items[0].unitPrice = 150000;
      old.state = 'COMPLETED';
      await first.create(old, 'A', 60000);
      const replay = await second.create(createOrder(body(), 'legacy'), 'B', 60000);
      assert.equal(replay.created, false);
      assert.equal(replay.order.orderId, old.orderId);
      await assert.rejects(second.create(createOrder(body({ customerId: 'changed' }), 'legacy'), 'B', 60000),
        { code: 'idempotency_key_mismatch' });
    });

    await t.test('claims honor age, exclusions, terminal state and concurrent ownership', async (t) => {
      const { first, second } = await fixture(t);
      const orders = [createOrder(body()), createOrder(body()), { ...createOrder(body()), state: 'FAILED' }];
      for (const order of orders) {
        const created = await first.create(order, 'A', 60000);
        await first.release(order.orderId, created.leaseToken);
      }
      assert.equal(await first.claimNext('A', 60000, 60000), null);
      const [a, b] = await Promise.all([first.claimNext('A', 60000), second.claimNext('B', 60000)]);
      assert.notEqual(a.order.orderId, b.order.orderId);
      assert.equal(await first.claimNext('C', 60000), null);
      await first.release(a.order.orderId, a.leaseToken);
      assert.equal(await first.claimNext('C', 60000, 0, [a.order.orderId]), null);
    });
  });
}

module.exports = { orderStoreContract };
