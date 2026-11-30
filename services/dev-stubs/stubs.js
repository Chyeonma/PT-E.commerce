'use strict';

/**
 * Stub Inventory + Pricing theo docs/HopDongAPI.md, chỉ để người 3 phát triển/kiểm thử
 * trước khi có module thật của người 2. Trạng thái nằm trong bộ nhớ -> chỉ chạy 1 bản sao.
 */

const http = require('http');
const { sendJson, sendError, readJson, jsonHandler, newId } = require('../../packages/service-kit');

function createStubServer({
  stock = { P1: 10, P2: 5, P3: 1 },
  prices = { P1: 150000, P2: 50000, P3: 990000 },
  currency = 'VND',
  instanceId = 'dev-stub',
  logger = console,
} = {}) {
  const onHand = new Map(Object.entries(stock));
  const reservations = new Map();
  const byKey = new Map(); // Idempotency-Key của ReserveStock -> { status, body }

  function refresh() {
    const now = Date.now();
    for (const r of reservations.values()) if (r.status === 'ACTIVE' && r.expiresAtMs <= now) r.status = 'EXPIRED';
  }
  function reserved(sku) {
    let n = 0;
    for (const r of reservations.values()) {
      if (r.status !== 'ACTIVE') continue;
      for (const it of r.items) if (it.sku === sku) n += it.quantity;
    }
    return n;
  }
  const available = (sku) => (onHand.get(sku) || 0) - reserved(sku);
  const view = (r) => ({
    reservationId: r.reservationId, orderId: r.orderId, items: r.items, status: r.status,
    expiresAt: new Date(r.expiresAtMs).toISOString(),
  });

  const handler = jsonHandler(async (req, res) => {
    res.setHeader('x-instance-id', instanceId);
    const url = new URL(req.url, 'http://local');
    const p = url.pathname.split('/').filter(Boolean);
    refresh();

    if (url.pathname === '/health') return sendJson(res, 200, { status: 'ok', instanceId });

    if (p[0] === 'pricing' && p[1] === 'prices' && p.length === 3 && req.method === 'GET') {
      if (!(p[2] in prices)) return sendError(res, 404, 'unknown_product', `sku ${p[2]}`);
      return sendJson(res, 200, { sku: p[2], unitPrice: prices[p[2]], currency });
    }

    if (p[0] !== 'inventory') return sendError(res, 404, 'not_found', 'unknown path');

    if (p[1] === 'stock' && p.length === 3 && req.method === 'GET') {
      if (!onHand.has(p[2])) return sendError(res, 404, 'unknown_product', `sku ${p[2]}`);
      return sendJson(res, 200, { sku: p[2], onHand: onHand.get(p[2]), reserved: reserved(p[2]), available: available(p[2]) });
    }

    if (p[1] === 'reservations' && p.length === 2 && req.method === 'POST') {
      const key = req.headers['idempotency-key'];
      const body = await readJson(req);
      if (key && byKey.has(key)) {
        const prev = byKey.get(key);
        return sendJson(res, prev.status, prev.body, { 'idempotent-replayed': 'true' });
      }
      let status;
      let out;
      const lack = (body.items || []).find((it) => available(it.sku) < it.quantity);
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return sendError(res, 400, 'bad_request', 'items required');
      } else if (lack) {
        status = 409;
        out = { error: 'out_of_stock', sku: lack.sku, requested: lack.quantity, available: Math.max(0, available(lack.sku)) };
      } else {
        const r = {
          reservationId: newId('res'), orderId: body.orderId, items: body.items, status: 'ACTIVE',
          expiresAtMs: Date.now() + Number(body.ttlSeconds || 30) * 1000,
        };
        reservations.set(r.reservationId, r);
        status = 201;
        out = view(r);
      }
      if (key) byKey.set(key, { status, body: out });
      logger.log(`[${instanceId}] reserve ${body.orderId} -> ${status}`);
      return sendJson(res, status, out);
    }

    if (p[1] === 'reservations' && p.length === 4 && req.method === 'POST') {
      const r = reservations.get(p[2]);
      if (!r) return sendError(res, 404, 'not_found', `reservation ${p[2]}`);
      if (p[3] === 'confirm') {
        if (r.status === 'EXPIRED') return sendError(res, 409, 'reservation_expired', r.reservationId);
        if (r.status === 'RELEASED') return sendError(res, 409, 'reservation_released', r.reservationId);
        if (r.status === 'ACTIVE') {
          for (const it of r.items) onHand.set(it.sku, onHand.get(it.sku) - it.quantity);
          r.status = 'CONFIRMED';
        }
        return sendJson(res, 200, view(r));
      }
      if (p[3] === 'release') {
        if (r.status === 'CONFIRMED') return sendError(res, 409, 'reservation_confirmed', r.reservationId);
        if (r.status === 'ACTIVE') r.status = 'RELEASED';
        return sendJson(res, 200, view(r));
      }
    }
    return sendError(res, 404, 'not_found', 'unknown path');
  }, logger);

  const server = http.createServer(handler);
  server.stub = { onHand, reservations, available };
  return server;
}

module.exports = { createStubServer };
