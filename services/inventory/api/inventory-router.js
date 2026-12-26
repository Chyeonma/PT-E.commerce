'use strict';

const { sendJson, readJson } = require('../../../packages/service-kit');
const {
  publishStockUpdated,
  reportReservationEvent,
} = require('../infrastructure/demo-events-publisher');
const { InventoryService } = require('../application/inventory-service');

function createInventoryHandler({
  store = new InventoryService(),
  instanceId = 'inventory-service-local',
  logger = console,
} = {}) {
  return async function handleInventoryRequest(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { status: 'ok', service: 'inventory-service', instanceId });
      }

      // Hỗ trợ cả tiền tố /inventory/... (qua Gateway) hoặc gọi trực tiếp /stock/...
      const normalized = parts[0] === 'inventory' ? parts.slice(1) : parts;

      // GET /inventory/stock
      if (req.method === 'GET' && (normalized.length === 0 || (normalized.length === 1 && normalized[0] === 'stock'))) {
        const products = await store.listStock();
        return sendJson(res, 200, { service: 'inventory-service', instanceId, products });
      }

      // GET /inventory/stock/:productId
      if (req.method === 'GET' && normalized.length === 2 && normalized[0] === 'stock') {
        const stock = await store.getStock(normalized[1]);
        return sendJson(res, 200, { service: 'inventory-service', instanceId, ...stock });
      }

      // PUT /inventory/stock/:productId
      if (req.method === 'PUT' && normalized.length === 2 && normalized[0] === 'stock') {
        const body = await readJson(req);
        const stock = await store.setStock(normalized[1], body);
        publishStockUpdated({ instanceId, sku: stock.productId, requestId: req.headers['x-request-id'] });
        logger.log(`[${instanceId}] updated stock ${stock.productId} -> total=${stock.totalStock}`);
        return sendJson(res, 200, { service: 'inventory-service', instanceId, ...stock });
      }

      // POST /inventory/reserve (hoặc POST /inventory/reservations)
      if (
        req.method === 'POST' &&
        normalized.length === 1 &&
        (normalized[0] === 'reserve' || normalized[0] === 'reservations')
      ) {
        const body = await readJson(req);
        const idempotencyKey = req.headers['idempotency-key'] || body.idempotencyKey || null;
        if (normalized[0] === 'reservations' && ('items' in body || !('productId' in body || 'sku' in body))) {
          const result = await store.reserveItems({ ...body, idempotencyKey });
          reportReservationEvent('inventory.reserved', instanceId, result);
          return sendJson(
            res,
            result.replayed ? 200 : 201,
            { service: 'inventory-service', instanceId, ...result.reservation },
            result.replayed ? { 'idempotent-replayed': 'true' } : {}
          );
        }
        const result = await store.reserve({
          orderId: body.orderId,
          productId: body.productId || body.sku,
          quantity: body.quantity,
          ttlSeconds: body.ttlSeconds,
          reservationId: body.reservationId,
          idempotencyKey,
        });
        reportReservationEvent('inventory.reserved', instanceId, result);
        logger.log(
          `[${instanceId}] ${result.replayed ? 'replayed' : 'reserved'} ${result.reservation.reservationId} (${result.reservation.productId} x${result.reservation.quantity}, ttl=${result.reservation.ttlSeconds}s)`
        );
        return sendJson(res, result.replayed ? 200 : 201, {
          service: 'inventory-service',
          instanceId,
          replayed: result.replayed,
          ...result.reservation,
          stock: result.stock,
        });
      }

      // GET /inventory/reservations
      if (req.method === 'GET' && normalized.length === 1 && normalized[0] === 'reservations') {
        const reservations = await store.listReservations({
          orderId: url.searchParams.get('orderId') || undefined,
          productId: url.searchParams.get('productId') || undefined,
          status: url.searchParams.get('status') || undefined,
        });
        return sendJson(res, 200, { service: 'inventory-service', instanceId, reservations });
      }

      // GET /inventory/reservations/:id
      if (req.method === 'GET' && normalized.length === 2 && normalized[0] === 'reservations') {
        const reservation = await store.getReservation(normalized[1]);
        return sendJson(res, 200, { service: 'inventory-service', instanceId, ...reservation });
      }

      // POST /inventory/reservations/:id/confirm (hoặc POST /inventory/confirm)
      if (
        req.method === 'POST' &&
        ((normalized.length === 3 && normalized[0] === 'reservations' && normalized[2] === 'confirm') ||
          (normalized.length === 1 && normalized[0] === 'confirm'))
      ) {
        const body = normalized.length === 1 ? await readJson(req) : {};
        const reservationId = normalized.length === 3 ? normalized[1] : body.reservationId;
        const result = await store.confirm(reservationId);
        reportReservationEvent('inventory.confirmed', instanceId, result);
        logger.log(`[${instanceId}] confirmed ${reservationId}`);
        return sendJson(res, 200, {
          service: 'inventory-service',
          instanceId,
          replayed: result.replayed,
          ...result.reservation,
          stock: result.stock,
        });
      }

      // POST /inventory/reservations/:id/release (hoặc POST /inventory/release hoặc DELETE /inventory/reservations/:id)
      if (
        (req.method === 'POST' &&
          ((normalized.length === 3 && normalized[0] === 'reservations' && normalized[2] === 'release') ||
            (normalized.length === 1 && normalized[0] === 'release'))) ||
        (req.method === 'DELETE' && normalized.length === 2 && normalized[0] === 'reservations')
      ) {
        const body = req.method === 'POST' && normalized.length === 1 ? await readJson(req) : {};
        const reservationId = normalized.length >= 2 ? normalized[1] : body.reservationId;
        const result = await store.release(reservationId);
        reportReservationEvent('inventory.released', instanceId, result);
        logger.log(`[${instanceId}] released ${reservationId}`);
        return sendJson(res, 200, {
          service: 'inventory-service',
          instanceId,
          replayed: result.replayed,
          ...result.reservation,
          stock: result.stock,
        });
      }

      return sendJson(res, 404, { error: 'not_found', path: url.pathname, instanceId });
    } catch (err) {
      const status = err.status || 500;
      return sendJson(res, status, {
        error: err.code || err.error || (status === 400 ? 'bad_request' : 'internal_error'),
        message: err.message,
        ...(err.extra || {}),
        instanceId,
        requestId: req.headers['x-request-id'] || null,
      });
    }
  };
}

module.exports = { createInventoryHandler };
