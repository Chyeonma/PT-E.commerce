'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsoleServer } = require('../services/demo-console/server');
const { Registry } = require('../services/registry/registry');

async function setup(t) {
  const server = createConsoleServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/internal/events';
  const original = process.env.DEMO_EVENTS_URL;
  process.env.DEMO_EVENTS_URL = url;
  t.after(() => {
    if (original === undefined) delete process.env.DEMO_EVENTS_URL;
    else process.env.DEMO_EVENTS_URL = original;
    server.close();
    server.closeAllConnections();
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
  assert.deepEqual(event, { ...order, at: event.at });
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
