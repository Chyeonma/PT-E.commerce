'use strict';

const { readJson, sendJson } = require('../../packages/service-kit');

const types = new Set([
  'registry.registered', 'registry.deregistered', 'registry.expired',
  'gateway.started', 'gateway.routing', 'gateway.routed', 'gateway.failed',
  'pricing.updated', 'inventory.updated', 'inventory.reserved', 'inventory.released',
  'inventory.confirmed', 'inventory.expired',
  'order.created', 'order.priced', 'order.reserved', 'order.payment_pending', 'order.paid',
  'order.completed', 'order.failed', 'order.refund_pending', 'order.refunded',
  'payment.succeeded', 'payment.failed', 'payment.refunded',
]);

// Never forward original request bodies, keys, credentials or arbitrary nested fields.
function project(input) {
  if (!types.has(input.type)) return null;
  const event = { type: input.type, at: Date.now() };
  for (const key of ['service', 'instanceId', 'orderId', 'sku', 'method']) {
    const value = input[key];
    if (typeof value === 'string' && value.length <= 160) event[key] = value;
  }
  if (Number.isInteger(input.status)) event.status = input.status;
  if (Number.isInteger(input.count)) event.count = input.count;
  return event;
}

function createEventHub() {
  const subscribers = new Set();
  let sequence = 0;
  let keepAlive;

  function broadcast(message) {
    for (const stream of subscribers) {
      // A slow tab can reconnect and reload its snapshot rather than buffering indefinitely.
      if (!stream.write(message)) stream.destroy();
    }
  }

  function subscribe(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache, no-transform',
    });
    res.write('retry: 2000\n\n');
    subscribers.add(res);
    if (subscribers.size === 1) {
      keepAlive = setInterval(() => broadcast(': keep-alive\n\n'), 15000);
      keepAlive.unref();
    }
    res.once('close', () => {
      subscribers.delete(res);
      if (!subscribers.size) clearInterval(keepAlive);
    });
  }

  async function collect(req, res) {
    if (req.headers.origin || !req.headers['content-type']?.startsWith('application/json')) {
      return sendJson(res, 403, { error: 'internal_only' });
    }
    const event = project(await readJson(req));
    if (!event) return sendJson(res, 400, { error: 'invalid_event' });
    broadcast(`id: ${++sequence}\ndata: ${JSON.stringify(event)}\n\n`);
    res.writeHead(204).end();
  }

  return { subscribe, collect };
}

module.exports = { createEventHub };
