'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const guide = import('../services/demo-console/lessons.mjs');

function completed() {
  return {
    scenario: 'lost_response', calls: [{ status: 201 }],
    order: { orderId: 'ord_a', state: 'COMPLETED', totalAmount: 20, currency: 'VND',
      history: [{ state: 'PRICED' }, { state: 'RESERVED' }, { state: 'PAID' }],
      items: [{ sku: 'P1', quantity: 2, unitPrice: 10 }] },
    ledger: { charges: 1, refunds: 0, entries: [{ kind: 'charge', paymentId: 'pay_a', amount: 20 }] },
  };
}

test('demo guide: prepare from available inventory, including a deliberate shortage', async () => {
  const { sampleFor } = await guide;
  const state = { prices: [{ productId: 'P1', unitPrice: 10 }, { productId: 'P_LAST', unitPrice: 5 }],
    stock: [{ productId: 'P1', available: 1 }, { productId: 'P_LAST', available: 3 }] };
  assert.equal(sampleFor(state, 'ok').quantity, 2);
  assert.equal(sampleFor(state, 'shortage').quantity, 4);
  state.stock[1].available = 0;
  assert.equal(sampleFor(state, 'ok').productId, 'P1');
  assert.equal(sampleFor(state, 'shortage').quantity, 1);
  assert.equal(sampleFor({}, 'ok'), null);
});

test('demo guide: only correlated gateway attempts and ledger can substantiate a retry', async () => {
  const { explain } = await guide;
  const entry = completed();
  const first = { orderId: 'ord_a', operation: 'charge', attempt: 1, callId: 'gw1', instanceId: 'a', error: 'ECONNRESET' };
  const second = { ...first, instanceId: 'b', attempt: 2, error: null, replayed: true, status: 201 };
  const rows = [first, { ...second, orderId: 'ord_b' }];
  assert.match(explain(entry, rows, String).headline, /chưa xác minh/);
  rows.push(second);
  const result = explain(entry, rows, String);
  assert.match(result.headline, /2 lượt gọi Payment, một lần thu/);
  assert.match(result.proof, /đổi bản sao/);
  assert.equal(result.focus, 3);
  entry.ledger = null;
  assert.match(explain(entry, rows, String).headline, /Chưa xác minh/);
  entry.ledger = { charges: 2, refunds: 0, entries: [] };
  assert.match(explain(entry, rows, String).headline, /nhiều dòng thu/);
});

test('demo guide: no inferred stock release, no invented order on missing response', async () => {
  const { explain } = await guide;
  assert.match(explain({ calls: [{}] }, [], String).headline, /chưa biết/);
  const entry = completed();
  entry.order.state = 'FAILED';
  entry.order.failureReason = 'payment_declined';
  entry.ledger = { charges: 0, refunds: 0, entries: [] };
  assert.doesNotMatch(explain(entry, [], String).headline, /đã nhả/);
  const rows = [{ orderId: 'ord_a', type: 'inventory.released' }];
  assert.match(explain(entry, rows, String).headline, /đã nhả/);
});
