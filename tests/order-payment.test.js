'use strict';

// Kiểm thử người 3: Payment lũy đẳng + Order Orchestrator, chạy qua Registry/Gateway thật của người 1.
// Chạy: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createRegistryServer, Registry } = require('../services/registry/registry');
const { createGatewayServer } = require('../services/gateway/gateway');
const { createConsoleServer } = require('../services/demo-console/server');
const { RegistryClient } = require('../packages/registry-client');
const { startJavaPayment } = require('./helpers/java-payment');
const { startJavaOrder } = require('./helpers/java-order');
const { InventoryStore, createInventoryServer } = require('../services/inventory/inventory');
const { PricingStore, createPricingServer } = require('../services/pricing/pricing');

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

async function setup(t, { paymentReplicas = 2, payment = {}, order = {}, Inventory = InventoryStore } = {}) {
  const closers = [];
  const registrations = [];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-order-integration-'));
  t.after(async () => {
    await Promise.all(registrations.map((client) => client.stop()));
    await Promise.all(closers.map((close) => close()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const closeServer = (server) => () => new Promise((resolve) => server.close(resolve));

  const registryServer = createRegistryServer({ registry: new Registry({ logger: quiet }), sweepIntervalMs: 50 });
  const registryUrl = `http://127.0.0.1:${await listen(registryServer)}`;
  closers.push(closeServer(registryServer));

  // Hai JVM có thể khởi động lâu hơn TTL. Duy trì heartbeat đến khi bài kiểm thử kết thúc.
  async function register(serviceName, instanceId, port) {
    const client = new RegistryClient({
      registryUrl, serviceName, instanceId, host: '127.0.0.1', port, handleSignals: false, logger: quiet,
    });
    await client.start();
    registrations.push(client);
  }

  async function startReplica(serviceName, instanceId, server) {
    const port = await listen(server);
    closers.push(closeServer(server));
    await register(serviceName, instanceId, port);
  }

  // Real Inventory/Pricing replicas share files, just as they share a volume in Compose.
  let inventoryStore;
  for (let i = 1; i <= 2; i++) {
    const inventory = new Inventory({
      filePath: path.join(dataDir, 'inventory.json'),
      seedStock: { P1: { totalStock: 10 }, P2: { totalStock: 5 }, P3: { totalStock: 1 } },
    });
    inventoryStore ||= inventory;
    await startReplica('inventory-service', `inventory-${i}`, createInventoryServer({ store: inventory, logger: quiet }));
    const pricing = new PricingStore({
      filePath: path.join(dataDir, 'pricing.json'),
      seedProducts: { P1: { unitPrice: 150000 }, P2: { unitPrice: 50000 }, P3: { unitPrice: 990000 } },
    });
    await startReplica('pricing-service', `pricing-${i}`, createPricingServer({ store: pricing, logger: quiet }));
  }

  // HTTP Payment thật bằng Java; các server test dùng chung kho bộ nhớ trong một JVM.
  const paymentStore = await startJavaPayment(t, payment);
  const addPayment = async (id) => register('payment-service', id, await paymentStore.addServer(id));
  for (let i = 1; i <= paymentReplicas; i++) await addPayment(`pay-${i}`);

  const gateway = createGatewayServer({
    registryUrl, routes: ROUTES, cacheTtlMs: 0, upstreamTimeoutMs: 2000, quarantineMs: 0, logger: quiet,
  });
  const gwUrl = `http://127.0.0.1:${await listen(gateway)}`;
  closers.push(closeServer(gateway));

  const orderHost = await startJavaOrder(t, { gatewayUrl: gwUrl, ...order });
  for (let index = 1; index <= 2; index++) {
    const instanceId = `order-${index}`;
    await register('order-service', instanceId, await orderHost.addServer(instanceId));
  }
  const reconciler = { runOnce: () => orderHost.reconcileOnce() };
  return { gwUrl, registryUrl, paymentStore, reconciler, inventoryStore, addPayment };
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

test('console: mất phản hồi ở client, gửi lại cùng khóa lấy đúng đơn và sổ cái qua Gateway', async (t) => {
  const { gwUrl, registryUrl, inventoryStore } = await setup(t);
  const server = createConsoleServer({ gateway: gwUrl, registry: registryUrl });
  const url = `http://127.0.0.1:${await listen(server)}/api`;
  t.after(() => server.close());
  const directory = await (await fetch(`${url}/services`)).json();
  assert.strictEqual(directory['order-service'].length, 2);
  const first = await fetch(`${url}/orders`, {
    method: 'POST', body: JSON.stringify(newOrder()),
    headers: { 'content-type': 'application/json', 'idempotency-key': 'console-1', 'x-demo-drop-response': '1' },
  });
  assert.strictEqual(first.status, 502);
  assert.deepStrictEqual(await first.json(), { error: 'demo_response_lost' });
  const retry = await post(`${url}/orders`, newOrder(), 'console-1');
  assert.strictEqual(retry.status, 200);
  assert.strictEqual(retry.headers.get('idempotent-replayed'), 'true');
  assert.ok(retry.headers.get('x-served-by'));
  assert.strictEqual(retry.data.state, 'COMPLETED');
  const ledger = await (await fetch(`${url}/payments/_ledger?orderId=${retry.data.orderId}`)).json();
  assert.strictEqual(ledger.charges, 1);
  assert.strictEqual((await inventoryStore.getStock('P1')).onHand, 8);
});

test('order: thiếu khóa tạo đơn -> 400, không giữ hàng hay tính tiền', async (t) => {
  const { gwUrl, inventoryStore, paymentStore } = await setup(t);
  const result = await post(`${gwUrl}/orders`, newOrder());
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.data.error, 'idempotency_key_required');
  assert.deepStrictEqual(await inventoryStore.listReservations(), []);
  assert.deepStrictEqual(await paymentStore.ledgerFor(), []);
});

test('order: mất phản hồi CreateOrder sau khi tính tiền -> gửi lại chỉ trừ kho và tính tiền một lần', async (t) => {
  const { gwUrl, inventoryStore, paymentStore } = await setup(t);
  // Chuyển yêu cầu đến Gateway rồi ngắt kết nối trước khi client nhận kết quả.
  const proxy = http.createServer((req, res) => {
    const upstream = http.request(`${gwUrl}/orders`, { method: 'POST', headers: req.headers }, (response) => {
      response.on('end', () => res.destroy());
      response.resume();
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  const port = await listen(proxy);
  t.after(() => proxy.close());
  const body = newOrder();
  await assert.rejects(post(`http://127.0.0.1:${port}/orders`, body, 'client-lost'), TypeError);
  const ledger = await paymentStore.ledgerFor();
  assert.strictEqual(ledger.length, 1);
  assert.strictEqual(ledger[0].kind, 'charge');

  const retry = await post(`${gwUrl}/orders`, body, 'client-lost');
  assert.strictEqual(retry.status, 200);
  assert.strictEqual(retry.headers.get('idempotent-replayed'), 'true');
  assert.strictEqual(retry.data.orderId, ledger[0].orderId);
  assert.strictEqual(retry.data.state, 'COMPLETED');
  assert.deepStrictEqual(await paymentStore.ledgerFor(), ledger);
  assert.strictEqual((await inventoryStore.getStock('P1')).onHand, 8);
});

test('order: luồng thành công lấy giá -> giữ hàng -> thanh toán -> xác nhận -> COMPLETED', async (t) => {
  const { gwUrl, paymentStore, inventoryStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder(), 'client-1');
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.state, 'COMPLETED');
  assert.strictEqual(r.data.totalAmount, 300000);
  assert.deepStrictEqual(r.data.history.map((h) => h.state),
    ['CREATED', 'PRICED', 'RESERVED', 'PAYMENT_PENDING', 'PAID', 'COMPLETED']);
  assert.strictEqual(r.data.payment.token, undefined, 'không lộ token');
  assert.strictEqual((await inventoryStore.getStock('P1')).onHand, 8);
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
  assert.notStrictEqual(a.headers.get('x-served-by'), b.headers.get('x-served-by'), 'gửi lại qua bản sao Java Order khác');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 1);
  const mismatch = await post(`${gwUrl}/orders`, newOrder({ customerId: 'other' }), 'client-dup');
  assert.strictEqual(mismatch.status, 422);
  assert.strictEqual(mismatch.data.error, 'idempotency_key_mismatch');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 1);
  for (const internal of ['requestHash', 'clientKey', 'leaseToken']) {
    assert.strictEqual(a.data[internal], undefined);
  }
});

test('order: giỏ nhiều SKU được giữ và xác nhận qua các bản sao Inventory thật', async (t) => {
  const { gwUrl, inventoryStore, paymentStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ items: [{ sku: 'P1', quantity: 2 }, { sku: 'P2', quantity: 3 }] }), 'multi-sku');
  assert.strictEqual(r.data.state, 'COMPLETED');
  assert.strictEqual(r.data.totalAmount, 450000);
  assert.strictEqual((await inventoryStore.getStock('P1')).onHand, 8);
  assert.strictEqual((await inventoryStore.getStock('P2')).onHand, 2);
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);
});

test('order: giỏ thiếu một SKU không giữ một phần và không tính tiền', async (t) => {
  const { gwUrl, inventoryStore, paymentStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ items: [{ sku: 'P1', quantity: 2 }, { sku: 'P3', quantity: 2 }] }), 'cart-shortage');
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'out_of_stock');
  assert.strictEqual((await inventoryStore.getStock('P1')).available, 10);
  assert.strictEqual((await inventoryStore.listReservations()).length, 0);
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 0);
});

test('order: Pricing thật không tìm thấy SKU -> FAILED unknown_product', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ items: [{ sku: 'UNKNOWN', quantity: 1 }] }), 'unknown-sku');
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'unknown_product');
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 0);
});

test('order: hết hàng -> FAILED out_of_stock, không tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ items: [{ sku: 'P3', quantity: 2 }] }), 'out-of-stock');
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'out_of_stock');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 0);
});

test('order: thanh toán bị từ chối -> FAILED payment_declined, hàng được giải phóng', async (t) => {
  const { gwUrl, inventoryStore } = await setup(t);
  const r = await post(`${gwUrl}/orders`, newOrder({ payment: { token: 'tok_declined' } }), 'declined');
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'payment_declined');
  assert.strictEqual((await inventoryStore.getStock('P1')).available, 10);
});

test('order: Payment mất phản hồi -> Gateway/Order gửi lại cùng khóa -> COMPLETED, 1 lần tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { payment: { enableFaults: true } });
  const r = await post(`${gwUrl}/orders`, newOrder({ payment: { token: 'tok_lost_response' } }), 'lost-payment');
  assert.strictEqual(r.data.state, 'COMPLETED');
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);
});

test('order: giữ hàng hết hạn trước khi thanh toán -> FAILED, không tính tiền', async (t) => {
  const { gwUrl, paymentStore } = await setup(t, { order: { reservationTtlSeconds: 0.5, paymentSafetyMarginMs: 1000 } });
  const r = await post(`${gwUrl}/orders`, newOrder(), 'expired-before-pay');
  assert.strictEqual(r.data.state, 'FAILED');
  assert.strictEqual(r.data.failureReason, 'reservation_expired');
  assert.strictEqual((await paymentStore.ledgerFor()).length, 0);
});

test('order: đã thanh toán nhưng giữ hàng hết hạn khi xác nhận -> hoàn tiền (REFUNDED)', async (t) => {
  // Chỉ đưa đồng hồ kho tới hạn khi Order đã trả tiền và gọi xác nhận.
  class ExpiringInventory extends InventoryStore {
    async confirm(id) {
      const { expiresAt } = await this.getReservation(id);
      this.now = () => Date.parse(expiresAt);
      return super.confirm(id);
    }
  }
  const { gwUrl, paymentStore, inventoryStore } = await setup(t, { Inventory: ExpiringInventory });
  const r = await post(`${gwUrl}/orders`, newOrder(), 'expired-after-pay');
  assert.strictEqual(r.data.state, 'REFUNDED');
  assert.deepStrictEqual(r.data.history.slice(-3).map((h) => h.state), ['PAID', 'REFUND_PENDING', 'REFUNDED']);
  assert.strictEqual(r.data.failureReason, 'reservation_expired');
  const ledger = await paymentStore.ledgerFor(r.data.orderId);
  assert.deepStrictEqual(ledger.map((e) => e.kind), ['charge', 'refund']);
  assert.strictEqual((await inventoryStore.getStock('P1')).onHand, 10, 'không trừ kho');
});

test('order: Payment chưa có bản sao nào -> 202 PAYMENT_PENDING, đối soát hoàn tất khi Payment lên lại', async (t) => {
  const { gwUrl, paymentStore, reconciler, addPayment } = await setup(t, { paymentReplicas: 0 });
  const r = await post(`${gwUrl}/orders`, newOrder(), 'payment-down');
  assert.strictEqual(r.status, 202);
  assert.strictEqual(r.data.state, 'PAYMENT_PENDING');
  assert.match(r.data.lastError, /payment outcome unknown/);

  await addPayment('pay-late');
  const [done] = await reconciler.runOnce();
  assert.strictEqual(done.state, 'COMPLETED');
  assert.strictEqual(await charges(paymentStore, r.data.orderId), 1);
});

test('order: Payment lên sau hạn giữ hàng -> FAILED, không tạo charge rồi refund', async (t) => {
  const { gwUrl, paymentStore, reconciler, addPayment } = await setup(t, {
    paymentReplicas: 0, order: { reservationTtlSeconds: 0.5, paymentSafetyMarginMs: 0 },
  });
  const created = await post(`${gwUrl}/orders`, newOrder(), 'late-payment');
  assert.strictEqual(created.data.state, 'PAYMENT_PENDING');
  const remaining = Date.parse(created.data.reservation.expiresAt) - Date.now();
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, remaining) + 100));
  await addPayment('pay-after-expiry');
  const [done] = await reconciler.runOnce();
  assert.strictEqual(done.state, 'FAILED');
  assert.strictEqual(done.failureReason, 'reservation_expired');
  assert.deepStrictEqual(await paymentStore.ledgerFor(done.orderId), []);
});

test('order: mất kết quả charge trước hạn -> đối soát sau hạn vẫn refund đúng một lần', async (t) => {
  const { gwUrl, paymentStore, reconciler } = await setup(t, {
    paymentReplicas: 1, payment: { enableFaults: true },
    order: { attempts: 1, reservationTtlSeconds: 2, paymentSafetyMarginMs: 0 },
  });
  const created = await post(`${gwUrl}/orders`, newOrder({ payment: { token: 'tok_lost_response' } }), 'late-replay');
  assert.strictEqual(created.data.state, 'PAYMENT_PENDING');
  assert.strictEqual(await charges(paymentStore, created.data.orderId), 1);
  await new Promise((resolve) => setTimeout(resolve,
    Math.max(0, Date.parse(created.data.reservation.expiresAt) - Date.now()) + 100));
  const [done] = await reconciler.runOnce();
  assert.strictEqual(done.state, 'REFUNDED');
  assert.deepStrictEqual((await paymentStore.ledgerFor(done.orderId)).map((e) => e.kind), ['charge', 'refund']);
  assert.deepStrictEqual(await reconciler.runOnce(), []);
});
