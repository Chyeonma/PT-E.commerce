'use strict';

// Kiểm thử người 3: Payment lũy đẳng + Order Orchestrator, chạy qua Registry/Gateway thật của người 1.
// Chạy: node --test tests/
const test = require('node:test');
const assert = require('node:assert');

const { createRegistryServer, Registry } = require('../services/registry/registry');
const { createGatewayServer } = require('../services/gateway/gateway');
const { RegistryClient } = require('../packages/registry-client');
const { startJavaPayment } = require('./helpers/java-payment');
const { OrderOrchestrator, Downstream } = require('../services/order/orchestrator');
const { MemoryOrderStore } = require('../services/order/store-memory');
const { createOrderServer } = require('../services/order/order');
const { createStubServer } = require('../services/dev-stubs/stubs');

const quiet = { log() {}, warn() {} };
const ROUTES = [
  { prefix: '/orders', service: 'order-service' },
  { prefix: '/inventory', service: 'inventory-service' },
  { prefix: '/pricing', service: 'pricing-service' },
  { prefix: '/payments', service: 'payment-service' },
];

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

async function setup(t, { paymentReplicas = 2, payment = {}, order = {}, stub = {} } = {}) {
  const closers = [];
  t.after(() => closers.forEach((c) => c()));

  const registryServer = createRegistryServer({ registry: new Registry({ logger: quiet }), sweepIntervalMs: 50 });
  const registryUrl = `http://127.0.0.1:${await listen(registryServer)}`;
  closers.push(() => registryServer.close());

  async function register(serviceName, instanceId, server) {
    const port = await listen(server);
    closers.push(() => server.close());
    const c = new RegistryClient({
      registryUrl, serviceName, instanceId, host: '127.0.0.1', port, handleSignals: false, logger: quiet,
    });
    await c.register();
    return c;
  }

  const stubServer = createStubServer({ logger: quiet, ...stub });
  const stubPort = await listen(stubServer);
  closers.push(() => stubServer.close());
  for (const name of ['inventory-service', 'pricing-service']) {
    await new RegistryClient({
      registryUrl, serviceName: name, instanceId: `stub-${name}`, host: '127.0.0.1', port: stubPort,
      handleSignals: false, logger: quiet,
    }).register();
  }

  // HTTP Payment thật bằng Java; các server test dùng chung kho bộ nhớ trong một JVM.
  const paymentStore = await startJavaPayment(t, payment);
  const addPayment = async (id) => {
    const port = await paymentStore.addServer(id);
    const client = new RegistryClient({
      registryUrl, serviceName: 'payment-service', instanceId: id, host: '127.0.0.1', port,
      handleSignals: false, logger: quiet,
    });
    await client.register();
    return client;
  };
  for (let i = 1; i <= paymentReplicas; i++) await addPayment(`pay-${i}`);

  const gateway = createGatewayServer({
    registryUrl, routes: ROUTES, cacheTtlMs: 0, upstreamTimeoutMs: 2000, quarantineMs: 0, logger: quiet,
  });
  const gwUrl = `http://127.0.0.1:${await listen(gateway)}`;
  closers.push(() => gateway.close());

  const orchestrator = new OrderOrchestrator({
    store: new MemoryOrderStore(),
    downstream: new Downstream({ baseUrl: gwUrl, timeoutMs: 3000 }),
    instanceId: 'order-1', retryDelayMs: 20, logger: quiet, ...order,
  });
  await register('order-service', 'order-1', createOrderServer({ orchestrator, instanceId: 'order-1', logger: quiet }));

  return { gwUrl, paymentStore, orchestrator, stub: stubServer.stub, addPayment };
}

async function post(url, body, key) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers['idempotency-key'] = key;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, headers: res.headers, data: await res.json() };
}

const charge = (over = {}) => ({
  orderId: 'ord_test', amount: 300000, currency: 'VND', method: { type: 'card', token: 'tok_ok' }, ...over,
});
const newOrder = (over = {}) => ({
  customerId: 'c1', items: [{ sku: 'P1', quantity: 2 }], payment: { type: 'card', token: 'tok_ok' }, ...over,
});
const charges = async (store, orderId) => (await store.ledgerFor(orderId)).filter((e) => e.kind === 'charge').length;

// ---------------------------------------------------------------------------------------------
// Payment

test('payment: thiếu Idempotency-Key -> 400', async (t) => {
  const { gwUrl } = await setup(t);
  const r = await post(`${gwUrl}/payments`, charge());
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.data.error, 'idempotency_key_required');
});

test('payment: gửi lại cùng khóa (qua bản sao khác) -> trả kết quả cũ, chỉ 1 lần tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const a = await post(`${gwUrl}/payments`, charge(), 'k1');
  const b = await post(`${gwUrl}/payments`, charge(), 'k1');
  assert.strictEqual(a.status, 201);
  assert.strictEqual(b.status, 201);
  assert.strictEqual(b.headers.get('idempotent-replayed'), 'true');
  assert.strictEqual(b.data.paymentId, a.data.paymentId);
  assert.notStrictEqual(a.headers.get('x-served-by'), b.headers.get('x-served-by'), 'round-robin sang bản sao khác');
  assert.strictEqual(await charges(paymentStore, 'ord_test'), 1);
});

test('payment: 10 yêu cầu trùng đồng thời trên 2 bản sao -> đúng 1 lần tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { payment: { processingDelayMs: 200 } });
  const results = await Promise.all(Array.from({ length: 10 }, () => post(`${gwUrl}/payments`, charge(), 'k-conc')));
  const statuses = results.map((r) => r.status);
  assert.strictEqual(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses}`);
  assert.ok(statuses.every((s) => s === 201 || s === 409), `statuses: ${statuses}`);
  assert.strictEqual(await charges(paymentStore, 'ord_test'), 1);

  const after = await post(`${gwUrl}/payments`, charge(), 'k-conc');
  assert.strictEqual(after.status, 201);
  assert.strictEqual(after.headers.get('idempotent-replayed'), 'true');
});

test('payment: mất phản hồi sau khi đã tính tiền -> gửi lại nhận đúng kết quả, 1 lần tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { paymentReplicas: 1, payment: { enableFaults: true } });
  const body = charge({ method: { type: 'card', token: 'tok_lost_response' } });

  const first = await post(`${gwUrl}/payments`, body, 'k-lost');
  assert.strictEqual(first.status, 502, 'lần đầu client không nhận được kết quả');
  assert.strictEqual(await charges(paymentStore, 'ord_test'), 1, 'nhưng tiền ĐÃ bị tính');

  const retry = await post(`${gwUrl}/payments`, body, 'k-lost');
  assert.strictEqual(retry.status, 201);
  assert.strictEqual(retry.data.status, 'SUCCEEDED');
  assert.strictEqual(retry.headers.get('idempotent-replayed'), 'true');
  assert.strictEqual(await charges(paymentStore, 'ord_test'), 1, 'gửi lại không tính tiền lần 2');
});

test('payment: cùng khóa nhưng khác nội dung -> 422; thẻ bị từ chối -> 402 và replay vẫn 402', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  await post(`${gwUrl}/payments`, charge(), 'k-mm');
  const mm = await post(`${gwUrl}/payments`, charge({ amount: 1 }), 'k-mm');
  assert.strictEqual(mm.status, 422);

  const declined = charge({ orderId: 'ord_d', method: { token: 'tok_declined' } });
  const d1 = await post(`${gwUrl}/payments`, declined, 'k-dec');
  const d2 = await post(`${gwUrl}/payments`, declined, 'k-dec');
  assert.strictEqual(d1.status, 402);
  assert.strictEqual(d2.status, 402);
  assert.strictEqual(d2.data.payment.paymentId, d1.data.payment.paymentId);
  assert.strictEqual(await charges(paymentStore, 'ord_d'), 0);
});

test('payment: hoàn tiền lũy đẳng', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const p = await post(`${gwUrl}/payments`, charge(), 'k-ref');
  const r1 = await post(`${gwUrl}/payments/${p.data.paymentId}/refund`, {});
  const r2 = await post(`${gwUrl}/payments/${p.data.paymentId}/refund`, {});
  assert.strictEqual(r1.status, 200);
  assert.strictEqual(r2.status, 200);
  assert.strictEqual(r2.data.status, 'REFUNDED');
  const ledger = await paymentStore.ledgerFor('ord_test');
  assert.strictEqual(ledger.filter((e) => e.kind === 'refund').length, 1);
});

// ---------------------------------------------------------------------------------------------
// Order Orchestrator

test('order: luồng thành công lấy giá -> giữ hàng -> thanh toán -> xác nhận -> COMPLETED', async (t) => {
  const { gwUrl, paymentStore, stub } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder(), 'client-1');
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.state, 'COMPLETED');
  assert.strictEqual(r.data.totalAmount, 300000);
  assert.deepStrictEqual(r.data.history.map((h) => h.state),
    ['CREATED', 'PRICED', 'RESERVED', 'PAYMENT_PENDING', 'PAID', 'COMPLETED']);
  assert.strictEqual(r.data.payment.token, undefined, 'không lộ token');
  assert.strictEqual(stub.onHand.get('P1'), 8);
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);

  const g = await fetch(`${gwUrl}/orders/${r.data.orderId}`);
  assert.strictEqual((await g.json()).state, 'COMPLETED');
});

test('order: CreateOrder gửi lại cùng Idempotency-Key -> cùng đơn, không tính tiền lại', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const a = await post(`${gwUrl}/orders`, newOrder(), 'client-dup');
  const b = await post(`${gwUrl}/orders`, newOrder(), 'client-dup');
  assert.strictEqual(b.status, 200);
  assert.strictEqual(b.data.orderId, a.data.orderId);
  assert.strictEqual((await paymentStore.ledgerFor()).length, 1);
});

test('order: hết hàng -> FAILED out_of_stock, không tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ items: [{ sku: 'P3', quantity: 2 }] }));
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'out_of_stock');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 0);
});

test('order: thanh toán bị từ chối -> FAILED payment_declined, hàng được giải phóng', async (t) => {
  const { gwUrl, stub } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ payment: { token: 'tok_declined' } }));
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'payment_declined');
  assert.strictEqual(stub.available('P1'), 10);
});

test('order: Payment mất phản hồi -> Gateway/Order gửi lại cùng khóa -> COMPLETED, 1 lần tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { payment: { enableFaults: true } });
  const r = await post(`${gwUrl}/orders`, newOrder({ payment: { token: 'tok_lost_response' } }));
  assert.strictEqual(r.data.state, 'COMPLETED');
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);
});

test('order: giữ hàng hết hạn trước khi thanh toán -> FAILED, không tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { order: { reservationTtlSeconds: 0.5, paymentSafetyMarginMs: 1000 } });
  const r = await post(`${gwUrl}/orders`, newOrder());
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'reservation_expired');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 0);
});

test('order: đã thanh toán nhưng giữ hàng hết hạn khi xác nhận -> hoàn tiền (REFUNDED)', async (t) => {
  const { gwUrl, paymentStore, stub } = await setup(t, {
    payment: { processingDelayMs: 600 },
    order: { reservationTtlSeconds: 0.3, paymentSafetyMarginMs: 0 },
  });
  const r = await post(`${gwUrl}/orders`, newOrder());
  assert.strictEqual(r.data.state, 'REFUNDED');
  assert.strictEqual(r.data.failureReason, 'reservation_expired');
  const ledger = await paymentStore.ledgerFor(r.data.orderId);
  assert.deepStrictEqual(ledger.map((e) => e.kind), ['charge', 'refund']);
  assert.strictEqual(stub.onHand.get('P1'), 10, 'không trừ kho');
});

test('order: Payment chưa có bản sao nào -> 202 PAYMENT_PENDING, đối soát hoàn tất khi Payment lên lại', async (t) => {
  const { gwUrl, paymentStore, orchestrator, addPayment } = await setup(t, { paymentReplicas: 0 });
  const r = await post(`${gwUrl}/orders`, newOrder());
  assert.strictEqual(r.status, 202);
  assert.strictEqual(r.data.state, 'PAYMENT_PENDING');
  assert.match(r.data.lastError, /payment outcome unknown/);

  await addPayment('pay-late');
  const [done] = await orchestrator.reconcileOnce();
  assert.strictEqual(done.state, 'COMPLETED');
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);
});
