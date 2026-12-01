'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { OrderState, TRANSITIONS } = require('./order-states');

class OrderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function normalizeInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new OrderError('bad_request', 'body must be an object');
  }
  const { customerId, items, payment } = body;
  if (typeof customerId !== 'string' || !customerId) {
    throw new OrderError('bad_request', 'customerId is required');
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new OrderError('bad_request', 'items must be a non-empty array (max 50)');
  }
  const seen = new Set();
  const cleanItems = items.map((item) => {
    if (!item || typeof item.sku !== 'string' || !item.sku || seen.has(item.sku)) {
      throw new OrderError('bad_request', 'each item must have a unique, non-empty sku');
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new OrderError('bad_request', 'item.quantity must be a positive safe integer');
    }
    seen.add(item.sku);
    return { sku: item.sku, quantity: item.quantity };
  });
  if (!payment || typeof payment.token !== 'string') {
    throw new OrderError('bad_request', 'payment.token is required');
  }
  const type = payment.type || 'card';
  if (typeof type !== 'string') throw new OrderError('bad_request', 'payment.type must be a string');
  return { customerId, items: cleanItems, method: { type, token: payment.token } };
}

function fingerprint(input) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function createOrder(body, clientKey) {
  const input = normalizeInput(body);
  const now = new Date().toISOString();
  return {
    orderId: `ord_${randomBytes(8).toString('hex')}`, clientKey: clientKey || null,
    requestHash: fingerprint(input), customerId: input.customerId,
    state: OrderState.CREATED, failureReason: null, items: input.items,
    totalAmount: null, currency: null, reservation: null,
    payment: { method: input.method, paymentId: null, status: null },
    lastError: null, history: [{ at: now, state: OrderState.CREATED }],
    createdAt: now, updatedAt: now,
  };
}

function assertSameRequest(existing, incoming) {
  // Older persisted orders have no hash. Rebuild it from the original business input.
  const hash = existing.requestHash || fingerprint(normalizeInput({
    customerId: existing.customerId, items: existing.items, payment: existing.payment.method,
  }));
  if (hash !== incoming.requestHash) {
    throw new OrderError('idempotency_key_mismatch', 'Idempotency-Key was used with a different order');
  }
}

function totalFor(items) {
  let total = 0;
  for (const item of items) {
    const lineTotal = item.unitPrice * item.quantity;
    if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0 || !Number.isSafeInteger(total + lineTotal)) {
      throw new OrderError('invalid_total_amount', 'order total must be a positive safe integer');
    }
    total += lineTotal;
  }
  return total;
}

function move(order, state, patch = {}, note) {
  if (!TRANSITIONS[order.state]?.includes(state)) {
    throw new Error(`Invalid order transition: ${order.state} -> ${state}`);
  }
  const at = new Date().toISOString();
  const entry = note ? { at, state, note: String(note) } : { at, state };
  return {
    next: { ...order, ...patch, state, lastError: null, updatedAt: at, history: [...order.history, entry] },
    wait: false,
  };
}

function wait(order, lastError) {
  return { next: { ...order, lastError, updatedAt: new Date().toISOString() }, wait: true };
}

function paymentMatches(order, payment, expectedStatus) {
  return Boolean(payment && typeof payment.paymentId === 'string' && payment.paymentId
    && payment.orderId === order.orderId && payment.amount === order.totalAmount
    && payment.currency === order.currency && payment.status === expectedStatus);
}

module.exports = { OrderError, createOrder, assertSameRequest, totalFor, move, wait, paymentMatches };
