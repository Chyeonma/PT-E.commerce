'use strict';

const { sendJson, readJson } = require('../../../packages/service-kit');
const { validateProductId } = require('../domain/price-rules');
const { publishPriceUpdated } = require('../infrastructure/demo-events-publisher');
const { PricingService } = require('../application/pricing-service');

function createPricingHandler({
  store = new PricingService(),
  instanceId = 'pricing-service-local',
  logger = console,
} = {}) {
  return async function handlePricingRequest(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { status: 'ok', service: 'pricing-service', instanceId });
      }

      // Cho phép cả tiền tố /pricing/... (qua Gateway) hoặc gọi trực tiếp /prices/...
      const normalized = parts[0] === 'pricing' ? parts.slice(1) : parts;

      // GET /pricing/prices
      if (req.method === 'GET' && (normalized.length === 0 || (normalized.length === 1 && normalized[0] === 'prices'))) {
        const products = await store.listPrices();
        return sendJson(res, 200, { service: 'pricing-service', instanceId, products });
      }

      // GET /pricing/prices/:productId hoặc GET /pricing/:productId
      if (
        req.method === 'GET' &&
        ((normalized.length === 2 && normalized[0] === 'prices') ||
          (normalized.length === 1 && normalized[0] !== 'prices' && normalized[0] !== 'quote'))
      ) {
        const productId = normalized.length === 2 ? normalized[1] : normalized[0];
        const qtyParam = url.searchParams.get('quantity');
        const quantity = qtyParam != null ? Number(qtyParam) : 1;
        const quote = await store.getPrice(productId, quantity);
        return sendJson(res, 200, { service: 'pricing-service', instanceId, ...quote });
      }

      // PUT /pricing/prices/:productId
      if (req.method === 'PUT' && normalized.length === 2 && normalized[0] === 'prices') {
        const body = await readJson(req);
        const updated = await store.upsertPrice(normalized[1], body);
        publishPriceUpdated({ instanceId, sku: updated.productId, requestId: req.headers['x-request-id'] });
        logger.log(`[${instanceId}] updated price ${updated.productId} -> ${updated.unitPrice} ${updated.currency}`);
        return sendJson(res, 200, { service: 'pricing-service', instanceId, ...updated });
      }

      // POST /pricing/quote
      if (req.method === 'POST' && normalized.length === 1 && normalized[0] === 'quote') {
        const body = await readJson(req);
        if (Array.isArray(body.items)) {
          const cartQuote = await store.quoteCart(body.items);
          return sendJson(res, 200, { service: 'pricing-service', instanceId, ...cartQuote });
        }
        const productId = validateProductId(body.productId || body.sku);
        const quote = await store.getPrice(productId, body.quantity ?? 1);
        return sendJson(res, 200, { service: 'pricing-service', instanceId, ...quote });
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

module.exports = { createPricingHandler };
