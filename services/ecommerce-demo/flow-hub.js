'use strict';

const { ACTION_CATALOG, buildFlowSteps } = require('./step-mapper');

const ALLOWED_EVENT_TYPES = new Set([
  'registry.registered', 'registry.deregistered', 'registry.expired',
  'gateway.started', 'gateway.routing', 'gateway.routed', 'gateway.failed',
  'pricing.updated', 'inventory.updated', 'inventory.reserved', 'inventory.released',
  'inventory.confirmed', 'inventory.expired',
  'order.created', 'order.priced', 'order.reserved', 'order.payment_pending', 'order.paid',
  'order.completed', 'order.failed', 'order.refund_pending', 'order.refunded',
  'payment.succeeded', 'payment.failed', 'payment.refunded',
]);

const SAFE_FLOW_STRINGS = [
  'actionType', 'label', 'actor', 'method', 'path', 'requestId',
  'orderId', 'reservationId', 'sku', 'servedBy', 'pricingServedBy',
  'inventoryServedBy', 'gatewayService', 'errorCode', 'orderState',
  'failureReason', 'summary', 'raceGroupId',
];

const SAFE_FLOW_INTS = [
  'quantity', 'ttlSeconds', 'expiresAt', 'gatewayAttempts',
  'httpStatus', 'durationMs', 'startedAt', 'completedAt',
];

function sanitizeBackendEvent(input) {
  if (!input || typeof input !== 'object' || !ALLOWED_EVENT_TYPES.has(input.type)) {
    return null;
  }
  const event = {
    type: input.type,
    at: Number.isSafeInteger(input.at) ? input.at : Date.now(),
  };
  for (const key of ['service', 'instanceId', 'sku', 'method', 'operation', 'requestId', 'callId', 'error', 'reservationId']) {
    const val = input[key];
    if (typeof val === 'string' && val.length > 0 && val.length <= 160) {
      event[key] = val;
    }
  }
  if (typeof input.orderId === 'string' && /^[\w-]{1,160}$/.test(input.orderId)) {
    event.orderId = input.orderId;
  }
  for (const key of ['status', 'count', 'attempt', 'durationMs', 'startedAt']) {
    if (Number.isSafeInteger(input[key]) && input[key] >= 0) {
      event[key] = input[key];
    }
  }
  if (input.replayed === true) event.replayed = true;
  return event;
}

function sanitizeFlowPatch(input = {}) {
  const out = {};
  for (const key of SAFE_FLOW_STRINGS) {
    if (typeof input[key] === 'string' && input[key].length <= 240) {
      out[key] = input[key];
    }
  }
  for (const key of SAFE_FLOW_INTS) {
    if (Number.isSafeInteger(input[key]) && input[key] >= 0) {
      out[key] = input[key];
    }
  }
  if (typeof input.replayed === 'boolean') out.replayed = input.replayed;
  if (input.hasIdempotencyKey === true || (typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0)) {
    out.hasIdempotencyKey = true;
  }
  return out;
}

function createFlowHub({ maxFlows = 80, maxEvents = 300 } = {}) {
  const subscribers = new Set();
  const flows = [];
  const events = [];
  let flowSeq = 0;
  let eventSeq = 0;
  let keepAliveTimer = null;
  let upstreamAbort = null;
  let reconnectTimer = null;
  let closed = false;

  function broadcast(eventName, payload) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of subscribers) {
      if (!res.write(frame)) {
        res.destroy();
        subscribers.delete(res);
      }
    }
  }

  function serializeFlow(flow) {
    return {
      ...flow,
      steps: buildFlowSteps(flow),
    };
  }

  function startFlow(meta = {}) {
    const clean = sanitizeFlowPatch(meta);
    const actionType = ACTION_CATALOG[clean.actionType] ? clean.actionType : 'catalog_load';
    const flow = {
      flowId: `flow_${++flowSeq}`,
      actionType,
      label: clean.label || ACTION_CATALOG[actionType].title,
      focus: ACTION_CATALOG[actionType].focus,
      status: 'running',
      startedAt: clean.startedAt || Date.now(),
      replayed: false,
      hasIdempotencyKey: Boolean(clean.hasIdempotencyKey),
      backendEvents: [],
      ...clean,
    };
    flows.push(flow);
    if (flows.length > maxFlows) flows.shift();
    const view = serializeFlow(flow);
    broadcast('flow', view);
    return view;
  }

  function findFlow(flowId) {
    return flows.find((f) => f.flowId === flowId) || null;
  }

  function updateFlow(flowId, patch = {}) {
    const flow = findFlow(flowId);
    if (!flow) return null;
    Object.assign(flow, sanitizeFlowPatch(patch));
    const view = serializeFlow(flow);
    broadcast('flow', view);
    return view;
  }

  function completeFlow(flowId, result = {}) {
    const flow = findFlow(flowId);
    if (!flow) return null;
    const clean = sanitizeFlowPatch(result);
    Object.assign(flow, clean);
    const now = clean.completedAt || Date.now();
    flow.completedAt = now;
    flow.durationMs = clean.durationMs ?? Math.max(0, now - flow.startedAt);
    const isError =
      result.failed === true ||
      (typeof flow.httpStatus === 'number' && flow.httpStatus >= 400) ||
      flow.orderState === 'FAILED';
    flow.status = isError ? 'failed' : 'completed';
    const view = serializeFlow(flow);
    broadcast('flow', view);
    return view;
  }

  function correlateEventToFlow(event) {
    for (let i = flows.length - 1; i >= 0; i -= 1) {
      const f = flows[i];
      const byReq = event.requestId && f.requestId && event.requestId === f.requestId;
      const byOrder = event.orderId && f.orderId && event.orderId === f.orderId;
      const byRes = event.reservationId && f.reservationId && event.reservationId === f.reservationId;
      const activeSaga =
        f.actionType === 'order_checkout' &&
        f.status === 'running' &&
        (event.orderId || ['pricing-service', 'inventory-service', 'payment-service', 'order-service'].includes(event.service));
      if (byReq || byOrder || byRes || activeSaga) {
        if (!f.orderId && event.orderId && f.actionType === 'order_checkout') {
          f.orderId = event.orderId;
        }
        if (!f.reservationId && event.reservationId) {
          f.reservationId = event.reservationId;
        }
        f.backendEvents.push(event);
        if (f.backendEvents.length > 40) f.backendEvents.shift();
        return f;
      }
    }
    return null;
  }

  function ingestBackendEvent(rawEvent) {
    const event = sanitizeBackendEvent(rawEvent);
    if (!event) return null;
    event.id = ++eventSeq;
    events.push(event);
    if (events.length > maxEvents) events.shift();
    broadcast('backend_event', event);

    const matchedFlow = correlateEventToFlow(event);
    if (matchedFlow) {
      broadcast('flow', serializeFlow(matchedFlow));
    }
    return event;
  }

  function subscribeSse(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const snapshot = {
      flows: flows.map(serializeFlow),
      events: events.slice(-100),
    };
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    subscribers.add(res);
    if (subscribers.size === 1 && !keepAliveTimer) {
      keepAliveTimer = setInterval(() => {
        for (const sub of subscribers) sub.write(': keep-alive\n\n');
      }, 15000);
      keepAliveTimer.unref();
    }
    res.once('close', () => {
      subscribers.delete(res);
      if (subscribers.size === 0 && keepAliveTimer) {
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
      }
    });
  }

  function listFlows() {
    return flows.map(serializeFlow);
  }

  function listEvents() {
    return events.slice();
  }

  async function connectUpstreamSse(upstreamUrl) {
    if (!upstreamUrl || closed) return;
    upstreamAbort = new AbortController();
    try {
      const res = await fetch(upstreamUrl, {
        headers: { accept: 'text/event-stream' },
        signal: upstreamAbort.signal,
      });
      if (!res.ok || !res.body) throw new Error(`Upstream SSE HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        while (buffer.includes('\n\n')) {
          const idx = buffer.indexOf('\n\n');
          const raw = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const eventLine = raw.split('\n').find((l) => l.startsWith('event: '));
          const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          const eventType = eventLine ? eventLine.slice(7).trim() : 'message';
          const parsed = JSON.parse(dataLine.slice(6));
          if (eventType === 'history' && Array.isArray(parsed)) {
            for (const item of parsed.slice(-50)) ingestBackendEvent(item);
          } else if (parsed && typeof parsed === 'object') {
            ingestBackendEvent(parsed);
          }
        }
      }
    } catch {
      // Upstream demo-console may still be starting; retry quietly unless closed.
    } finally {
      if (!closed) {
        reconnectTimer = setTimeout(() => connectUpstreamSse(upstreamUrl), 2500);
        reconnectTimer.unref();
      }
    }
  }

  function close() {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (upstreamAbort) upstreamAbort.abort();
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    for (const sub of subscribers) sub.end();
    subscribers.clear();
  }

  return {
    startFlow,
    updateFlow,
    completeFlow,
    ingestBackendEvent,
    subscribeSse,
    listFlows,
    listEvents,
    connectUpstreamSse,
    close,
  };
}

module.exports = {
  ALLOWED_EVENT_TYPES,
  sanitizeBackendEvent,
  createFlowHub,
};
