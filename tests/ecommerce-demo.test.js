'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { buildFlowSteps, ACTION_CATALOG } = require('../services/ecommerce-demo/step-mapper');
const { createFlowHub } = require('../services/ecommerce-demo/flow-hub');
const { createDemoServers } = require('../services/ecommerce-demo/server');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Registry, createRegistryServer } = require('../services/registry/registry');
const { createGatewayServer } = require('../services/gateway/gateway');
const routes = require('../services/gateway/routes.json');
const { PricingStore, createPricingServer } = require('../services/pricing/pricing');
const { InventoryStore, createInventoryServer } = require('../services/inventory/inventory');

test('step-mapper: maps Người 2 TTL reservation flow through Gateway, replica, 5 layers, and FileStore', () => {
  assert.ok(ACTION_CATALOG.ttl_reserve);
  const runningSteps = buildFlowSteps({
    flowId: 'flow_1',
    actionType: 'ttl_reserve',
    status: 'running',
    method: 'POST',
    path: '/inventory/reservations',
    sku: 'P1',
  });
  assert.deepEqual(
    runningSteps.map((s) => s.id),
    ['client', 'gateway', 'inventory', 'layers-inventory', 'filestore']
  );
  assert.equal(runningSteps[0].state, 'done');
  assert.equal(runningSteps[1].state, 'active');

  const completedSteps = buildFlowSteps({
    flowId: 'flow_1',
    actionType: 'ttl_reserve',
    status: 'completed',
    httpStatus: 201,
    method: 'POST',
    path: '/inventory/reservations',
    servedBy: 'inventory-service-replica-2',
    gatewayAttempts: 1,
    reservationId: 'res_abc123',
    replayed: false,
  });
  assert.ok(completedSteps.every((s) => s.state === 'done'));
  assert.equal(completedSteps[2].instanceId, 'inventory-service-replica-2');
  assert.equal(completedSteps[3].layers.length, 5);
  assert.match(completedSteps[4].detail, /FileStore/);
});

test('step-mapper: marks idempotent replay and 409 stock conflict accurately', () => {
  const replayedSteps = buildFlowSteps({
    flowId: 'flow_replay',
    actionType: 'ttl_reserve',
    status: 'completed',
    httpStatus: 200,
    replayed: true,
    servedBy: 'inventory-service-1',
  });
  assert.equal(replayedSteps.find((s) => s.id === 'filestore').state, 'replayed');

  const conflictSteps = buildFlowSteps({
    flowId: 'flow_conflict',
    actionType: 'race_reserve',
    status: 'failed',
    httpStatus: 409,
    errorCode: 'insufficient_stock',
    servedBy: 'inventory-service-2',
  });
  assert.equal(conflictSteps.find((s) => s.id === 'client').state, 'done');
  assert.equal(conflictSteps.find((s) => s.id === 'gateway').state, 'done');
  assert.equal(conflictSteps.find((s) => s.id === 'filestore').state, 'error');
});

test('step-mapper: maps full Order Saga checkout and enriches downstream replicas from backend events', () => {
  const sagaSteps = buildFlowSteps({
    flowId: 'flow_order_1',
    actionType: 'order_checkout',
    status: 'completed',
    httpStatus: 201,
    orderId: 'ord_999',
    orderState: 'COMPLETED',
    servedBy: 'order-service-1',
    backendEvents: [
      { type: 'gateway.routed', service: 'pricing-service', operation: 'price', instanceId: 'pricing-2', status: 200 },
      { type: 'gateway.routed', service: 'inventory-service', operation: 'reserve', instanceId: 'inventory-1', status: 201 },
      { type: 'gateway.routed', service: 'payment-service', operation: 'charge', instanceId: 'payment-2', status: 201 },
      { type: 'gateway.routed', service: 'inventory-service', operation: 'confirm', instanceId: 'inventory-2', status: 200 },
    ],
  });
  assert.equal(sagaSteps.find((s) => s.id === 'order').instanceId, 'order-service-1');
  assert.equal(sagaSteps.find((s) => s.id === 'pricing').instanceId, 'pricing-2');
  assert.equal(sagaSteps.find((s) => s.id === 'payment').instanceId, 'payment-2');
  assert.ok(sagaSteps.every((s) => s.state === 'done'));
});

test('flow-hub: streams live flows over SSE, correlates backend events, and strips sensitive fields', async (t) => {
  const hub = createFlowHub({ maxFlows: 10, maxEvents: 20 });
  const server = http.createServer((req, res) => {
    if (req.url === '/stream') return hub.subscribeSse(res);
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    hub.close();
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/stream`, { signal: AbortSignal.timeout(4000) });
  assert.match(res.headers.get('content-type'), /^text\/event-stream/);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  async function nextFrame() {
    while (true) {
      while (!buffer.includes('\n\n')) {
        const { done, value } = await reader.read();
        assert.ok(!done);
        buffer += value;
      }
      const idx = buffer.indexOf('\n\n');
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const eventLine = raw.split('\n').find((l) => l.startsWith('event: '));
      const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
      if (dataLine) {
        return {
          event: eventLine ? eventLine.slice(7) : 'message',
          data: JSON.parse(dataLine.slice(6)),
        };
      }
    }
  }

  // Initial snapshot frame on connect
  const initial = await nextFrame();
  assert.equal(initial.event, 'snapshot');
  assert.deepEqual(initial.data.flows, []);

  // Start flow
  const started = hub.startFlow({
    actionType: 'ttl_reserve',
    method: 'POST',
    path: '/inventory/reservations',
    requestId: 'req_secret_test',
    sku: 'P1',
    idempotencyKey: 'MUST_NOT_LEAK_KEY',
    token: 'tok_secret_card',
  });
  const frame1 = await nextFrame();
  assert.equal(frame1.event, 'flow');
  assert.equal(frame1.data.flowId, started.flowId);
  assert.ok(!JSON.stringify(frame1).includes('MUST_NOT_LEAK_KEY'));
  assert.ok(!JSON.stringify(frame1).includes('tok_secret_card'));

  // Correlate backend event and reject unknown event types
  assert.equal(hub.ingestBackendEvent({ type: 'unknown.hack', requestId: 'req_secret_test' }), null);
  const cleanEvent = hub.ingestBackendEvent({
    type: 'gateway.routed',
    service: 'inventory-service',
    instanceId: 'inventory-replica-a',
    requestId: 'req_secret_test',
    status: 201,
    token: 'tok_should_strip',
    idempotencyKey: 'key_should_strip',
  });
  assert.ok(cleanEvent);
  const frame2 = await nextFrame(); // backend_event
  const frame3 = await nextFrame(); // updated flow
  const serialized = JSON.stringify([frame2, frame3]);
  assert.ok(!serialized.includes('tok_should_strip'));
  assert.ok(!serialized.includes('key_should_strip'));

  // Complete flow
  hub.completeFlow(started.flowId, {
    httpStatus: 201,
    servedBy: 'inventory-replica-a',
    reservationId: 'res_01',
    summary: 'Đã giữ 1 × P1',
  });
  const frame4 = await nextFrame();
  assert.equal(frame4.event, 'flow');
  assert.equal(frame4.data.status, 'completed');
  assert.equal(frame4.data.servedBy, 'inventory-replica-a');
});

async function listenLocal(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function setupReplicatedBackend(t) {
  const quiet = { log() {}, warn() {}, error() {} };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-ecom-demo-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const pricingFile = path.join(tmpDir, 'pricing.json');
  const inventoryFile = path.join(tmpDir, 'inventory.json');

  const registry = new Registry({ logger: quiet });
  const registryUrl = await listenLocal(t, createRegistryServer({ registry, logger: quiet }));
  const gatewayUrl = await listenLocal(
    t,
    createGatewayServer({ registryUrl, routes, cacheTtlMs: 50, logger: quiet })
  );

  for (const idx of [1, 2]) {
    const pStore = new PricingStore({ filePath: pricingFile, logger: quiet });
    const pUrl = await listenLocal(
      t,
      createPricingServer({ store: pStore, instanceId: `pricing-replica-${idx}`, logger: quiet })
    );
    registry.register({
      serviceName: 'pricing-service',
      instanceId: `pricing-replica-${idx}`,
      endpoint: pUrl,
    });

    const iStore = new InventoryStore({ filePath: inventoryFile, logger: quiet });
    const iUrl = await listenLocal(
      t,
      createInventoryServer({ store: iStore, instanceId: `inventory-replica-${idx}`, logger: quiet })
    );
    registry.register({
      serviceName: 'inventory-service',
      instanceId: `inventory-replica-${idx}`,
      endpoint: iUrl,
    });
  }

  const demo = createDemoServers({ gatewayUrl, registryUrl });
  const storefrontUrl = await listenLocal(t, demo.storefrontServer);
  const monitorUrl = await listenLocal(t, demo.monitorServer);
  t.after(() => demo.hub.close());

  const prevEventsUrl = process.env.DEMO_EVENTS_URL;
  process.env.DEMO_EVENTS_URL = `${monitorUrl}/internal/events`;
  t.after(() => {
    if (prevEventsUrl === undefined) delete process.env.DEMO_EVENTS_URL;
    else process.env.DEMO_EVENTS_URL = prevEventsUrl;
  });

  return { storefrontUrl, monitorUrl, gatewayUrl, registryUrl, hub: demo.hub };
}

test('server integration: Web 1 catalog, quote, TTL reserve + replay + confirm, race on P_LAST, and seller updates appear live on Web 2', async (t) => {
  const { storefrontUrl, monitorUrl } = await setupReplicatedBackend(t);

  // 1. Reject browser Origin on /internal/events
  const spoofRes = await fetch(`${monitorUrl}/internal/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: JSON.stringify({ type: 'pricing.updated', sku: 'P1' }),
  });
  assert.equal(spoofRes.status, 403);

  // 2. Load merged catalog from Web 1
  const catRes = await fetch(`${storefrontUrl}/api/catalog`);
  assert.equal(catRes.status, 200);
  const catalog = await catRes.json();
  assert.ok(catalog.products.length >= 5);
  const p1 = catalog.products.find((p) => p.sku === 'P1');
  assert.equal(p1.unitPrice, 1500000);
  assert.ok(p1.availableStock > 0);

  // 3. Cart quote via Pricing replicas
  const quoteRes = await fetch(`${storefrontUrl}/api/pricing/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items: [{ productId: 'P1', quantity: 2 }] }),
  });
  assert.equal(quoteRes.status, 200);
  const quote = await quoteRes.json();
  assert.equal(quote.totalAmount, 3000000);
  assert.match(quoteRes.headers.get('x-served-by'), /^pricing-replica-[12]$/);

  // 4. Missing Idempotency-Key on cart reservation returns 400 and logs failed flow on Web 2
  const missingKeyRes = await fetch(`${storefrontUrl}/api/inventory/reservations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'ord_demo_1', items: [{ sku: 'P1', quantity: 2 }], ttlSeconds: 20 }),
  });
  assert.equal(missingKeyRes.status, 400);

  // 5. Valid TTL reservation + Idempotent Replay + Confirm
  const holdKey = 'hold-key-demo-1';
  const holdBody = { orderId: 'ord_demo_1', items: [{ sku: 'P1', quantity: 2 }], ttlSeconds: 20 };
  const holdRes1 = await fetch(`${storefrontUrl}/api/inventory/reservations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': holdKey },
    body: JSON.stringify(holdBody),
  });
  assert.equal(holdRes1.status, 201);
  const holdData1 = await holdRes1.json();
  assert.ok(holdData1.reservationId);

  const holdRes2 = await fetch(`${storefrontUrl}/api/inventory/reservations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': holdKey },
    body: JSON.stringify(holdBody),
  });
  assert.equal(holdRes2.status, 200);
  assert.equal(holdRes2.headers.get('idempotent-replayed'), 'true');

  const confirmRes = await fetch(`${storefrontUrl}/api/inventory/reservations/${holdData1.reservationId}/confirm`, {
    method: 'POST',
  });
  assert.equal(confirmRes.status, 200);
  const confirmData = await confirmRes.json();
  assert.equal(confirmData.status, 'CONFIRMED');

  // 6. Concurrent race on P_LAST (totalStock = 1): exactly 1 succeeds (201), 1 conflicts (409)
  const raceRes = await fetch(`${storefrontUrl}/api/demo/race`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sku: 'P_LAST', quantity: 1, ttlSeconds: 15 }),
  });
  assert.equal(raceRes.status, 200);
  const raceData = await raceRes.json();
  assert.equal(raceData.results.length, 2);
  const statuses = raceData.results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);

  // 7. Seller Center price & stock updates
  const priceUpd = await fetch(`${storefrontUrl}/api/pricing/prices/P2`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unitPrice: 920000 }),
  });
  assert.equal(priceUpd.status, 200);

  const stockUpd = await fetch(`${storefrontUrl}/api/inventory/stock/P_LAST`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ totalStock: 3 }),
  });
  assert.equal(stockUpd.status, 200);

  // 8. Verify Web 2 topology and recorded flows
  const topoRes = await fetch(`${monitorUrl}/api/topology`);
  assert.equal(topoRes.status, 200);
  const topo = await topoRes.json();
  assert.equal(topo.gatewayOk, true);
  assert.equal(topo.registry['pricing-service'].length, 2);
  assert.equal(topo.registry['inventory-service'].length, 2);

  const flowsRes = await fetch(`${monitorUrl}/api/flows`);
  assert.equal(flowsRes.status, 200);
  const { flows } = await flowsRes.json();
  assert.ok(flows.some((f) => f.actionType === 'cart_quote' && f.status === 'completed'));
  assert.ok(flows.some((f) => f.actionType === 'ttl_reserve' && f.replayed === true));
  assert.ok(flows.some((f) => f.actionType === 'ttl_confirm' && f.status === 'completed'));
  assert.equal(flows.filter((f) => f.actionType === 'race_reserve').length, 2);
  assert.ok(flows.some((f) => f.actionType === 'seller_update_price' && f.sku === 'P2'));
  assert.ok(flows.some((f) => f.actionType === 'seller_update_stock' && f.sku === 'P_LAST'));
  assert.ok(!JSON.stringify(flows).includes(holdKey));
});

test('static UIs: Web 1 Storefront and Web 2 System Visualizer serve HTML, CSS, and JS bundles', async (t) => {
  const { storefrontUrl, monitorUrl } = await setupReplicatedBackend(t);

  for (const asset of ['/', '/styles.css', '/app.js']) {
    const sRes = await fetch(`${storefrontUrl}${asset}`);
    assert.equal(sRes.status, 200, `Storefront ${asset} should be 200`);
    const mRes = await fetch(`${monitorUrl}${asset}`);
    assert.equal(mRes.status, 200, `Monitor ${asset} should be 200`);
  }

  const storefrontHtml = await (await fetch(`${storefrontUrl}/`)).text();
  assert.match(storefrontHtml, /PT-Mall/);
  assert.match(storefrontHtml, /Kênh Người Bán/);

  for (const [type, assets] of [
    ['image/jpeg', ['gpu.jpg', 'keyboard.jpg', 'mouse.jpg', 'monitor.jpg', 'dock.jpg']],
    ['font/woff2', ['inter-latin.woff2', 'inter-vietnamese.woff2']],
    ['image/svg+xml', ['icons.svg']],
  ]) {
    for (const asset of assets) {
      const response = await fetch(`${storefrontUrl}/assets/${asset}`);
      assert.equal(response.status, 200, asset);
      assert.equal(response.headers.get('content-type'), type);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
  }

  const monitorHtml = await (await fetch(`${monitorUrl}/`)).text();
  assert.match(monitorHtml, /System Step Visualizer/);
  assert.match(monitorHtml, /FileStore/);
});

test('history: concurrent orders keep the correct events, survive restart and omit private data', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-mall-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const historyFile = path.join(dir, 'history.jsonl');
  const hub = createFlowHub({ maxFlows: 2, historyFile });
  const a = hub.startFlow({ actionType: 'order_checkout', requestId: 'req_a', idempotencyKey: 'secret-key' });
  const b = hub.startFlow({ actionType: 'order_checkout', requestId: 'req_b' });
  for (const orderId of ['ord_a', 'ord_b', 'ord_a']) {
    hub.ingestBackendEvent({ type: 'gateway.routed', service: 'pricing-service', orderId, token: 'secret-token' });
  }
  hub.ingestBackendEvent({ type: 'gateway.routing', requestId: 'req_a', instanceId: 'order-a' });
  hub.completeFlow(b.flowId, { orderId: 'ord_b', orderState: 'FAILED', failureReason: 'payment_declined', httpStatus: 201 });
  hub.completeFlow(a.flowId, {
    orderId: 'ord_a', orderState: 'COMPLETED', httpStatus: 201, totalAmount: 1500000,
    items: [{ sku: 'P1', quantity: 1, unitPrice: 1500000, token: 'secret-item' }],
    history: [{ state: 'CREATED', at: new Date().toISOString(), note: 'secret-note' }],
    customerId: 'secret-customer', payment: { token: 'secret-card' },
  });
  hub.ingestBackendEvent({ type: 'order.completed', orderId: 'ord_a' });
  const extra = hub.startFlow({ actionType: 'catalog_load' });
  hub.completeFlow(extra.flowId, { httpStatus: 200 });
  await hub.close();

  assert.doesNotMatch(fs.readFileSync(historyFile, 'utf8'), /secret-/);
  const restored = createFlowHub({ historyFile });
  const first = restored.getFlow(a.flowId);
  assert.equal(first.backendEvents.length, 4);
  assert.ok(first.backendEvents.every((e) => e.orderId === 'ord_a' || e.requestId === 'req_a'));
  assert.equal(first.history[0].state, 'CREATED');
  assert.deepEqual(first.items, [{ sku: 'P1', quantity: 1, unitPrice: 1500000 }]);
  assert.equal(restored.getFlow(b.flowId).status, 'failed');
  assert.equal(restored.getFlow(b.flowId).backendEvents.length, 1);
  assert.equal(restored.archive.list().length, 3);
  await restored.close();
});

test('monitor: client-only actions, confirmed totals, expiry and history detail', async (t) => {
  const { storefrontUrl, monitorUrl, hub } = await setupReplicatedBackend(t);
  const post = (path, body) => fetch(storefrontUrl + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await post('/api/actions', { actionType: 'order_checkout' })).status, 400);
  assert.equal((await post('/api/actions', {
    actionType: 'search_filter', query: 'secret-search', filter: 'low', resultCount: 1,
  })).status, 204);
  assert.equal((await post('/api/actions', {
    actionType: 'cart_edit', sku: 'P1', quantity: 1, previousQuantity: 0, totalAmount: 1500000,
  })).status, 204);
  const quote = await post('/api/pricing/quote', { items: [{ productId: 'P1', quantity: 1 }, { productId: 'P2', quantity: 1 }] });
  const id = quote.headers.get('x-flow-id');
  const detail = await (await fetch(monitorUrl + '/api/flows/' + id)).json();
  assert.equal(detail.totalAmount, 2350000);
  assert.deepEqual(detail.items.map((i) => i.unitPrice), [1500000, 850000]);
  assert.equal(detail.steps.length, 5);
  hub.ingestBackendEvent({ type: 'inventory.expired', reservationId: 'rsv_test', count: 1 });
  const { flows } = await (await fetch(monitorUrl + '/api/history')).json();
  assert.doesNotMatch(JSON.stringify(flows), /secret-search/);
  assert.deepEqual(flows.map((f) => f.actionType), ['search_filter', 'cart_edit', 'cart_quote', 'ttl_expired']);
  assert.equal(flows[3].reservationId, 'rsv_test');
  for (const asset of ['/system', '/trace.js', '/trace.css', '/assets/icons.svg', '/assets/inter-vietnamese.woff2']) {
    assert.equal((await fetch(monitorUrl + asset)).status, 200, asset);
  }
});

test('monitor: a pending checkout follows reconciliation without changing its HTTP response', async () => {
  const hub = createFlowHub();
  const flow = hub.startFlow({ actionType: 'order_checkout' });
  hub.completeFlow(flow.flowId, { httpStatus: 202, orderId: 'ord_pending', orderState: 'PAYMENT_PENDING' });
  hub.ingestBackendEvent({ type: 'order.paid', orderId: 'ord_pending' });
  hub.ingestBackendEvent({ type: 'order.completed', orderId: 'ord_pending' });
  hub.ingestBackendEvent({ type: 'order.priced', orderId: 'ord_pending' });
  assert.equal(hub.getFlow(flow.flowId).orderState, 'COMPLETED');
  assert.equal(hub.getFlow(flow.flowId).httpStatus, 202);
  await hub.close();
});
