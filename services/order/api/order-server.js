'use strict';

const http = require('node:http');
const { sendJson, sendError, readJson, jsonHandler } = require('../../../packages/service-kit');
const { OrderError } = require('../domain/order');
const { TERMINAL } = require('../domain/order-states');

function publicOrder(order) {
  const { orderId, customerId, state, failureReason, items, totalAmount, currency,
    reservation, lastError, history, createdAt, updatedAt } = order;
  return { orderId, customerId, state, failureReason, items, totalAmount, currency, reservation,
    payment: { type: order.payment.method.type, paymentId: order.payment.paymentId, status: order.payment.status },
    lastError, history, createdAt, updatedAt };
}

function createOrderServer({ orchestrator, instanceId = 'order', logger = console }) {
  const handler = jsonHandler(async (request, response) => {
    response.setHeader('x-instance-id', instanceId);
    try {
      const url = new URL(request.url, 'http://local');
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.pathname === '/health') return sendJson(response, 200, { status: 'ok', instanceId });
      if (parts[0] === 'orders' && parts.length === 1 && request.method === 'POST') {
        const { order, replayed } = await orchestrator.create(await readJson(request), request.headers['idempotency-key']);
        const status = !TERMINAL.has(order.state) ? 202 : replayed ? 200 : 201;
        return sendJson(response, status, publicOrder(order), replayed ? { 'idempotent-replayed': 'true' } : {});
      }
      if (parts[0] === 'orders' && parts.length === 2 && request.method === 'GET') {
        return sendJson(response, 200, publicOrder(await orchestrator.get(parts[1])));
      }
      return sendError(response, 404, 'not_found', 'unknown path');
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
      const status = { bad_request: 400, idempotency_key_mismatch: 422, not_found: 404 }[error.code] || 500;
      return sendError(response, status, error.code, error.message);
    }
  }, logger);
  return http.createServer(handler);
}

module.exports = { createOrderServer, publicOrder };
