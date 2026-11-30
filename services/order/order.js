'use strict';

const http = require('http');
const { sendJson, sendError, HttpError, readJson, jsonHandler } = require('../../packages/service-kit');
const { publicOrder, TERMINAL } = require('./orchestrator');

/**
 * HTTP API của Order:
 *   POST /orders      CreateOrder (Idempotency-Key tùy chọn, khuyến nghị)
 *   GET  /orders/:id  GetOrder
 */
function createOrderServer({ orchestrator, instanceId = 'order', logger = console }) {
  const handler = jsonHandler(async (req, res) => {
    res.setHeader('x-instance-id', instanceId);
    const url = new URL(req.url, 'http://local');
    const parts = url.pathname.split('/').filter(Boolean);

    if (url.pathname === '/health') return sendJson(res, 200, { status: 'ok', instanceId });
    if (parts[0] !== 'orders') return sendError(res, 404, 'not_found', 'unknown path');

    if (parts.length === 1 && req.method === 'POST') {
      const body = await readJson(req);
      const { order, replayed } = await orchestrator.create(body, req.headers['idempotency-key']);
      const finished = TERMINAL.has(order.state);
      const status = !finished ? 202 : replayed ? 200 : 201;
      return sendJson(res, status, publicOrder(order), replayed ? { 'idempotent-replayed': 'true' } : {});
    }
    if (parts.length === 2 && req.method === 'GET') {
      const order = await orchestrator.get(parts[1]);
      if (!order) throw new HttpError(404, 'not_found', `order ${parts[1]} not found`);
      return sendJson(res, 200, publicOrder(order));
    }
    return sendError(res, 404, 'not_found', 'unknown path');
  }, logger);

  return http.createServer(handler);
}

module.exports = { createOrderServer };
