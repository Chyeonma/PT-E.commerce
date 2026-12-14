'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsoleServer } = require('../services/demo-console/server');
const { Registry, createRegistryServer } = require('../services/registry/registry');
const { createInventoryServer } = require('../services/inventory/inventory');
const { createGatewayServer } = require('../services/gateway/gateway');
const http = require('node:http');

async function listen(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function setup(t) {
  const server = createConsoleServer();
  const base = await listen(t, server);
  const url = base + '/internal/events';
  const original = process.env.DEMO_EVENTS_URL;
  process.env.DEMO_EVENTS_URL = url;
  t.after(() => {
    if (original === undefined) delete process.env.DEMO_EVENTS_URL;
    else process.env.DEMO_EVENTS_URL = original;
  });

  async function subscribe() {
    const res = await fetch(base + '/api/events', { signal: AbortSignal.timeout(4000) });
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    return async () => {
      while (true) {
        while (!buffer.includes('\n\n')) {
          const { done, value } = await reader.read();
          assert.ok(!done);
          buffer += value;
        }
        const end = buffer.indexOf('\n\n');
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame.split('\n').find(line => line.startsWith('data: '));
        if (data) return JSON.parse(data.slice(6));
      }
    };
  }

  const post = (body, headers = {}) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { subscribe, post };
}

test('demo events: two tabs receive only approved fields and types', async t => {
  const { subscribe, post } = await setup(t);
  const first = await subscribe();
  const second = await subscribe();
  const order = { type: 'order.completed', orderId: 'ord_123', instanceId: 'order-1' };
  assert.equal((await post({ type: 'order.unknown' })).status, 400);
  assert.equal((await post(order, { origin: 'http://example.org' })).status, 403);
  assert.equal((await post({ ...order, token: 'secret', body: { key: 'secret' } })).status, 204);
  const event = await first();
  assert.deepEqual(event, await second());
  assert.ok(Number.isInteger(event.at));
  assert.deepEqual(event, { ...order, at: event.at, id: 1 });
  const reconnected = await subscribe();
  assert.deepEqual(await reconnected(), [event]);
  await post({ type: 'order.failed', orderId: 'ord_other' });
  assert.equal((await reconnected()).id, 2);
});

test('demo events: Registry reports registration and expiry, skips heartbeats', async t => {
  const { subscribe } = await setup(t);
  const next = await subscribe();
  let now = 0;
  const registry = new Registry({ now: () => now, logger: { log() {}, warn() {} } });
  registry.register({ serviceName: 'inventory-service', instanceId: 'i1', host: 'host', port: 8000, ttlSeconds: 1 });
  assert.equal((await next()).type, 'registry.registered');
  registry.heartbeat('inventory-service', 'i1');
  now = 1100;
  assert.equal(registry.lookup('inventory-service').length, 0);
  const event = await next();
  assert.equal(event.type, 'registry.expired');
  assert.equal(event.instanceId, 'i1');
});

test('demo events: gateway preserves both attempts but never publishes the key or body', async t => {
  const quiet = { log() {}, warn() {} };
  const registry = new Registry({ logger: quiet });
  const registryUrl = await listen(t, createRegistryServer({ registry }));
  const broken = await listen(t, http.createServer(req => req.socket.destroy()));
  const healthy = await listen(t, http.createServer((req, res) => {
    res.writeHead(201, { 'idempotent-replayed': 'true' }).end('{}');
  }));
  for (const [instanceId, endpoint] of [['a', broken], ['b', healthy]]) {
    registry.register({ serviceName: 'payment-service', instanceId, endpoint });
  }
  const gateway = await listen(t, createGatewayServer({
    registryUrl, logger: quiet, routes: [{ prefix: '/payments', service: 'payment-service' }],
  }));
  const { subscribe } = await setup(t);
  const next = await subscribe();
  const response = await fetch(gateway + '/payments', {
    method: 'POST', headers: { 'x-order-id': 'ord_1', 'idempotency-key': 'private-key' },
    body: JSON.stringify({ token: 'private-token' }),
  });
  assert.equal(response.status, 201);
  const events = [];
  for (let i = 0; i < 4; i++) events.push(await next());
  assert.ok(!JSON.stringify(events).includes('private-'));
  assert.ok(events.every(e => e.callId === events[0].callId && e.orderId === 'ord_1' &&
    e.requestId === response.headers.get('x-request-id') && e.operation === 'charge'));
  const failed = events.find(e => e.type === 'gateway.failed');
  const retried = events.find(e => e.type === 'gateway.routed');
  assert.equal(failed.attempt, 1);
  assert.equal(failed.instanceId, 'a');
  assert.ok(failed.error && failed.durationMs >= 0);
  assert.equal(retried.attempt, 2);
  assert.equal(retried.instanceId, 'b');
  assert.equal(retried.replayed, true);
});

test('demo events: legacy inventory fallback never broadcasts the key as an order id', async t => {
  const { subscribe } = await setup(t);
  const next = await subscribe();
  const store = {
    sweep: async () => [],
    release: async () => ({ reservation: { reservationId: 'r1', orderId: 'secret', idempotencyKey: 'secret' } }),
  };
  const inventory = await listen(t, createInventoryServer({ store, logger: { log() {} } }));
  const res = await fetch(inventory + '/inventory/reservations/r1/release', { method: 'POST' });
  assert.equal(res.status, 200);
  const event = await next();
  assert.equal(event.type, 'inventory.released');
  assert.equal(event.reservationId, 'r1');
  assert.equal(event.orderId, undefined);
  assert.ok(!JSON.stringify(event).includes('secret'));
});
