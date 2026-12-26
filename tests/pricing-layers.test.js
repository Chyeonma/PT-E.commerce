'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const { loadPricingConfig } = require('../services/pricing/config/pricing-config');
const { DEFAULT_PRODUCTS } = require('../services/pricing/config/seed-products');
const {
  validateProductId,
  validateQuantity,
  validateUnitPrice,
  buildProductRecord,
  calculateProductQuote,
} = require('../services/pricing/domain/price-rules');
const { FilePricingRepository } = require('../services/pricing/infrastructure/file-pricing-repository');
const { PricingService } = require('../services/pricing/application/pricing-service');
const { createPricingHandler } = require('../services/pricing/api/pricing-router');
const { createPricingServer } = require('../services/pricing/api/pricing-server');
const pricingBarrel = require('../services/pricing/pricing');

const quiet = { log() {}, warn() {}, error() {} };

function makeTempFile(t, filename = 'pricing.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-pricing-layers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, filename);
}

function invokeHandler(handler, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const raw = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const req = Readable.from(raw ? [Buffer.from(raw)] : []);
    req.method = method;
    req.url = url;
    req.headers = {};
    for (const [k, v] of Object.entries(headers)) req.headers[k.toLowerCase()] = v;

    let statusCode = 200;
    const resHeaders = {};
    const chunks = [];
    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = v;
      },
      end(data) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: statusCode, headers: resHeaders, body: text ? JSON.parse(text) : null });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test('pricing config: parses environment defaults and overrides cleanly', () => {
  const defaults = loadPricingConfig({}, '/workspace');
  assert.equal(defaults.serviceName, 'pricing-service');
  assert.equal(defaults.port, 3002);
  assert.equal(defaults.registryUrl, 'http://localhost:4000');
  assert.equal(defaults.registryTtlSeconds, 10);
  assert.equal(defaults.dataFile, path.join('/workspace', 'data', 'pricing.json'));
  assert.ok(defaults.instanceId.startsWith('pricing-service-'));
  assert.ok(DEFAULT_PRODUCTS.P1.unitPrice > 0);

  const custom = loadPricingConfig({
    SERVICE_NAME: 'custom-pricing',
    PORT: '4500',
    REGISTRY_URL: 'http://registry:4000',
    REGISTRY_TTL_SECONDS: '15',
    INSTANCE_ID: 'pricing-node-1',
    PRICING_DATA_FILE: '/data/custom-pricing.json',
  });
  assert.equal(custom.serviceName, 'custom-pricing');
  assert.equal(custom.port, 4500);
  assert.equal(custom.registryUrl, 'http://registry:4000');
  assert.equal(custom.registryTtlSeconds, 15);
  assert.equal(custom.instanceId, 'pricing-node-1');
  assert.equal(custom.dataFile, '/data/custom-pricing.json');
});

test('pricing domain: validates inputs and computes product quotes purely', () => {
  assert.equal(validateProductId('P1'), 'P1');
  assert.throws(() => validateProductId(''), { status: 400, code: 'invalid_product_id' });
  assert.equal(validateQuantity('3'), 3);
  assert.throws(() => validateQuantity(0), { status: 400, code: 'invalid_quantity' });
  assert.throws(() => validateQuantity(1.5), { status: 400, code: 'invalid_quantity' });
  assert.equal(validateUnitPrice('250000'), 250000);
  assert.throws(() => validateUnitPrice(-1), { status: 400, code: 'invalid_unit_price' });

  const record = buildProductRecord(
    'P9',
    { name: 'Webcam', unitPrice: 900000 },
    {},
    '2026-12-26T00:00:00.000Z'
  );
  assert.deepEqual(record, {
    productId: 'P9',
    name: 'Webcam',
    unitPrice: 900000,
    currency: 'VND',
    updatedAt: '2026-12-26T00:00:00.000Z',
  });

  const quote = calculateProductQuote(record, 2);
  assert.equal(quote.sku, 'P9');
  assert.equal(quote.quantity, 2);
  assert.equal(quote.totalPrice, 1800000);
});

test('pricing infrastructure + application: repository seeds state and service quotes carts', async (t) => {
  const filePath = makeTempFile(t);
  let now = Date.parse('2026-12-26T01:00:00.000Z');
  const repository = new FilePricingRepository({
    filePath,
    seedProducts: {
      P1: { productId: 'P1', name: 'Keyboard', unitPrice: 100000, currency: 'VND' },
      P2: { productId: 'P2', name: 'Mouse', unitPrice: 50000, currency: 'VND' },
    },
    now: () => now,
  });
  const service = new PricingService({ repository, now: () => now });

  const list = await service.listPrices();
  assert.equal(list.length, 2);

  const cart = await service.quoteCart([
    { sku: 'P1', quantity: 2 },
    { productId: 'P2', quantity: 3 },
  ]);
  assert.equal(cart.totalAmount, 350000);
  assert.equal(cart.currency, 'VND');
  assert.equal(cart.items.length, 2);
});

test('pricing api + barrel: routes single/cart quotes, health, and preserves PricingStore exports', async (t) => {
  assert.equal(pricingBarrel.PricingStore, PricingService);
  assert.equal(pricingBarrel.createPricingHandler, createPricingHandler);
  assert.equal(pricingBarrel.createPricingServer, createPricingServer);

  const store = new pricingBarrel.PricingStore({
    filePath: makeTempFile(t, 'api-pricing.json'),
    seedProducts: { P1: { productId: 'P1', name: 'Keyboard', unitPrice: 200000, currency: 'VND' } },
  });
  const server = createPricingServer({ store, instanceId: 'pricing-api-1', logger: quiet });
  assert.equal(server.pricing, store);

  const health = await invokeHandler(server.handler, { method: 'GET', url: '/health' });
  assert.equal(health.status, 200);
  assert.equal(health.body.service, 'pricing-service');

  const shortAlias = await invokeHandler(server.handler, { method: 'GET', url: '/pricing/P1?quantity=2' });
  assert.equal(shortAlias.status, 200);
  assert.equal(shortAlias.body.totalPrice, 400000);

  const cartQuote = await invokeHandler(server.handler, {
    method: 'POST',
    url: '/pricing/quote',
    body: { items: [{ sku: 'P1', quantity: 3 }] },
  });
  assert.equal(cartQuote.status, 200);
  assert.equal(cartQuote.body.totalAmount, 600000);
});
