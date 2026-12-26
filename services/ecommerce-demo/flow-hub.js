'use strict';

const { ACTION_CATALOG, buildFlowSteps } = require('./step-mapper');
const { randomUUID } = require('node:crypto');
const { createHistory } = require('./history');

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
  'currency', 'intent', 'filter', 'paymentStatus', 'groupId',
];

const SAFE_FLOW_INTS = [
  'quantity', 'ttlSeconds', 'expiresAt', 'gatewayAttempts',
  'httpStatus', 'durationMs', 'startedAt', 'completedAt',
  'totalAmount', 'unitPrice', 'totalStock', 'availableStock', 'previousQuantity',
  'resultCount', 'charges', 'refunds', 'clientStatus', 'ledgerAt',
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
  if (Array.isArray(input.items)) {
    out.items = input.items.slice(0, 50).flatMap((item) => {
      const sku = item?.sku ?? item?.productId;
      if (typeof sku !== 'string' || !/^[\w-]{1,64}$/.test(sku)) return [];
      const quantity = Number.isSafeInteger(item.quantity) ? item.quantity : 1;
      const line = { sku, quantity };
      if (Number.isFinite(item.unitPrice) && item.unitPrice >= 0) line.unitPrice = item.unitPrice;
      return [line];
    });
  }
  if (Array.isArray(input.history)) {
    out.history = input.history.flatMap((entry) => {
      const at = Date.parse(entry?.at);
      if (!Number.isFinite(at) || !/^[A-Z_]{1,40}$/.test(entry?.state)) return [];
      return [{ at, state: entry.state }];
    });
  }
  if (input.hasIdempotencyKey === true || (typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0)) {
    out.hasIdempotencyKey = true;
  }
  return out;
}

function createFlowHub({ maxFlows = 80, maxEvents = 300, historyFile } = {}) {
  const archive = createHistory(historyFile);
  const subscribers = new Set();
  const flows = [];
  const events = [];
  const unmatched = new Set();
  let eventSeq = 0;
  let keepAliveTimer = null;
  let upstreamAbort = null;
  let reconnectTimer = null;
  let closed = false;

  function broadcast(eventName, payload) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of subscribers) {
      if (res.writableLength > 1024 * 1024) {
        res.destroy();
        subscribers.delete(res);
      } else res.write(frame);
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
    const actionType = Object.hasOwn(ACTION_CATALOG, clean.actionType) ? clean.actionType : 'catalog_load';
    const flow = {
      flowId: `flow_${randomUUID()}`,
      label: clean.label || ACTION_CATALOG[actionType].title,
      focus: ACTION_CATALOG[actionType].focus,
      status: 'running',
      startedAt: clean.startedAt || Date.now(),
      replayed: false,
      hasIdempotencyKey: Boolean(clean.hasIdempotencyKey),
      backendEvents: [],
      ...clean,
      actionType,
    };
    flows.push(flow);
    if (flows.length > maxFlows) {
      const index = flows.findIndex((f) => f.status !== 'running');
      if (index !== -1) flows.splice(index, 1);
    }
    const view = serializeFlow(flow);
    broadcast('flow', view);
    return view;
  }

  function findFlow(flowId) {
    return flows.find((f) => f.flowId === flowId) || archive.get(flowId) || null;
  }

  function updateFlow(flowId, patch = {}) {
    const flow = findFlow(flowId);
    if (!flow) return null;
    Object.assign(flow, sanitizeFlowPatch(patch));
    if (flow.completedAt) archive.save(flow);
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
    attachPending(flow);
    if (flow.httpStatus === 202) reconcileOrder(flow);
    archive.save(flow);
    const view = serializeFlow(flow);
    broadcast('flow', view);
    return view;
  }

  // Order's downstream requests carry X-Order-Id, but the outer HTTP response
  // may be the first time we learn that ID. Never guess from a running checkout.
  function related(f, e) {
    if (f.replayed || e.at < f.startedAt) return false;
    if (e.reservationId && e.reservationId === f.reservationId && !e.requestId) return true;
    if (!e.orderId || e.orderId !== f.orderId) return false;
    if (f.actionType === 'order_checkout') return e.operation !== 'create' && e.operation !== 'lookup';
    return !e.requestId && e.type.startsWith('inventory.');
  }

  function attachPending(flow) {
    if (!flow.orderId && !flow.reservationId) return;
    for (const event of unmatched) {
      if (!related(flow, event)) continue;
      unmatched.delete(event);
      flow.backendEvents.push(event);
    }
    flow.backendEvents.sort((a, b) => a.id - b.id);
  }

  // A 202 closes the HTTP call, not the order. Keep the original HTTP result
  // and advance the displayed state only when the order service emits it.
  function reconcileOrder(flow) {
    if (flow.actionType !== 'order_checkout') return;
    const progress = ['CREATED', 'PRICED', 'RESERVED', 'PAYMENT_PENDING', 'PAID', 'REFUND_PENDING'];
    const terminal = ['FAILED', 'COMPLETED', 'REFUNDED'];
    for (const event of flow.backendEvents) {
      if (!event.type.startsWith('order.') || terminal.includes(flow.orderState)) continue;
      const next = event.type.slice(6).toUpperCase();
      if (!terminal.includes(next) && progress.indexOf(next) <= progress.indexOf(flow.orderState)) continue;
      flow.orderState = next;
      if (next === 'FAILED') flow.status = 'failed';
    }
  }

  function correlateEventToFlow(event) {
    const match = (event.requestId && flows.find((f) => f.requestId === event.requestId))
      || flows.findLast((f) => related(f, event));
    if (!match) {
      if (event.orderId || event.reservationId) unmatched.add(event);
      return null;
    }
    if (match.actionType === 'order_checkout' && event.orderId) match.orderId = event.orderId;
    if (event.reservationId) match.reservationId = event.reservationId;
    match.backendEvents.push(event);
    attachPending(match);
    if (match.httpStatus === 202) reconcileOrder(match);
    if (match.completedAt) archive.save(match);
    return match;
  }

  function ingestBackendEvent(rawEvent) {
    const event = sanitizeBackendEvent(rawEvent);
    if (!event) return null;
    event.id = ++eventSeq;
    events.push(event);
    if (events.length > maxEvents) unmatched.delete(events.shift());
    broadcast('backend_event', event);

    if (event.type === 'inventory.expired') {
      const source = event.reservationId && flows.findLast((f) => f.reservationId === event.reservationId);
      if (source?.actionType === 'ttl_expired') return event;
      const expiry = startFlow({
        actionType: 'ttl_expired', reservationId: event.reservationId, startedAt: event.at,
        orderId: source?.orderId, items: source?.items, sku: source?.sku, quantity: source?.quantity,
        resultCount: event.count, ttlSeconds: source?.ttlSeconds,
      });
      findFlow(expiry.flowId).backendEvents.push(event);
      completeFlow(expiry.flowId, { completedAt: event.at, summary: 'Kho đã trả hàng hết hạn về số lượng khả dụng.' });
      return event;
    }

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
            const previous = events.at(-1)?.at ?? 0;
            for (const item of parsed.slice(-50)) {
              if (item.at > previous) ingestBackendEvent(item);
            }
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
    return archive.flush();
  }

  return {
    startFlow,
    updateFlow,
    completeFlow,
    ingestBackendEvent,
    subscribeSse,
    listFlows,
    listEvents,
    archive,
    getFlow: (id) => {
      const flow = findFlow(id);
      return flow ? serializeFlow(flow) : null;
    },
    connectUpstreamSse,
    close,
  };
}

module.exports = {
  ALLOWED_EVENT_TYPES,
  sanitizeBackendEvent,
  createFlowHub,
};
