'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const {
  loadInventoryConfig,
  DEFAULT_RESERVATION_TTL_SECONDS,
  MAX_RESERVATION_TTL_SECONDS,
} = require('../services/inventory/config/inventory-config');
const { DEFAULT_STOCK } = require('../services/inventory/config/seed-stock');
const {
  reservationItems,
  computeStockView,
} = require('../services/inventory/domain/stock-calculator');
const {
  formatReservation,
  sweepExpiredReservations,
  validateSetStockInput,
  validateSingleReserveInput,
  validateCartReserveInput,
  applyConfirmTransition,
  applyReleaseTransition,
} = require('../services/inventory/domain/reservation-rules');
const { FileInventoryRepository } = require('../services/inventory/infrastructure/file-inventory-repository');
const { buildReservationEventPayload } = require('../services/inventory/infrastructure/demo-events-publisher');
const { InventoryService } = require('../services/inventory/application/inventory-service');
const { createInventoryHandler } = require('../services/inventory/api/inventory-router');
const { createInventoryServer } = require('../services/inventory/api/inventory-server');
const inventoryBarrel = require('../services/inventory/inventory');

const quiet = { log() {}, warn() {}, error() {} };

function makeTempFile(t, filename = 'inventory.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-inventory-layers-'));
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

test('inventory config: parses environment defaults and custom overrides cleanly', () => {
  const defaults = loadInventoryConfig({}, '/workspace');
  assert.equal(defaults.serviceName, 'inventory-service');
  assert.equal(defaults.port, 3001);
  assert.equal(defaults.registryUrl, 'http://localhost:4000');
  assert.equal(defaults.registryTtlSeconds, 10);
  assert.equal(defaults.reservationTtlSeconds, DEFAULT_RESERVATION_TTL_SECONDS);
  assert.equal(defaults.dataFile, path.join('/workspace', 'data', 'inventory.json'));
  assert.equal(MAX_RESERVATION_TTL_SECONDS, 3600);
  assert.equal(DEFAULT_STOCK.P_LAST.totalStock, 1);

  const custom = loadInventoryConfig({
    SERVICE_NAME: 'inv-custom',
    PORT: '4600',
    REGISTRY_URL: 'http://registry:4000',
    REGISTRY_TTL_SECONDS: '12',
    RESERVATION_TTL_SECONDS: '45',
    INSTANCE_ID: 'inv-node-2',
    INVENTORY_DATA_FILE: '/data/inv.json',
  });
  assert.equal(custom.serviceName, 'inv-custom');
  assert.equal(custom.port, 4600);
  assert.equal(custom.registryTtlSeconds, 12);
  assert.equal(custom.reservationTtlSeconds, 45);
  assert.equal(custom.instanceId, 'inv-node-2');
  assert.equal(custom.dataFile, '/data/inv.json');
});

test('inventory domain: computes stock views, sweeps expired TTLs, and enforces state machine rules', () => {
  const state = {
    products: {
      P1: { productId: 'P1', name: 'Keyboard', totalStock: 10, soldStock: 1 },
    },
    reservations: {
      r1: {
        reservationId: 'r1',
        orderId: 'ord-1',
        productId: 'P1',
        quantity: 3,
        status: 'RESERVED',
        ttlSeconds: 30,
        createdAt: 1000,
        expiresAt: 5000,
      },
      r2: {
        reservationId: 'r2',
        orderId: 'ord-2',
        items: [{ sku: 'P1', quantity: 2 }],
        status: 'RESERVED',
        ttlSeconds: 30,
        createdAt: 1000,
        expiresAt: 3000,
      },
    },
  };

  assert.deepEqual(reservationItems(state.reservations.r1), [{ sku: 'P1', quantity: 3 }]);
  assert.equal(formatReservation(state.reservations.r2).status, 'ACTIVE');

  const beforeExpiry = computeStockView(state, 'P1', 2000);
  assert.equal(beforeExpiry.reservedStock, 5);
  assert.equal(beforeExpiry.availableStock, 5);
  assert.equal(beforeExpiry.onHand, 10);

  const expiredIds = sweepExpiredReservations(state, 3500);
  assert.deepEqual(expiredIds, ['r2']);
  assert.equal(state.reservations.r2.status, 'EXPIRED');

  const afterPartialExpiry = computeStockView(state, 'P1', 3500);
  assert.equal(afterPartialExpiry.reservedStock, 3);
  assert.equal(afterPartialExpiry.availableStock, 7);

  assert.deepEqual(validateSetStockInput('P1', { name: 'K', totalStock: '12' }), { name: 'K', totalStock: 12 });
  assert.equal(validateSingleReserveInput({ productId: 'P1', quantity: 2, ttlSeconds: 99999 }, 30).ttl, 3600);
  const cartSpec = validateCartReserveInput(
    { orderId: 'ord-9', items: [{ sku: 'P1', quantity: 2 }], ttlSeconds: 20, idempotencyKey: 'idem-9' },
    30
  );
  assert.equal(cartSpec.cleanItems.length, 1);
  assert.equal(typeof cartSpec.requestHash, 'string');

  const confirmedOnce = applyConfirmTransition(state, state.reservations.r1, 4000);
  assert.equal(confirmedOnce.replayed, false);
  assert.equal(state.products.P1.totalStock, 7);
  assert.equal(state.products.P1.soldStock, 4);

  const confirmedTwice = applyConfirmTransition(state, state.reservations.r1, 4100);
  assert.equal(confirmedTwice.replayed, true);
  assert.equal(state.products.P1.totalStock, 7);

  assert.throws(
    () => applyReleaseTransition(state.reservations.r1, 4200),
    { status: 409, code: 'reservation_already_confirmed' }
  );
});

test('inventory infrastructure: sweeps on transaction commit and redacts fallback idempotency key from event payload', async (t) => {
  const expiredBatches = [];
  let now = 1000;
  const repo = new FileInventoryRepository({
    filePath: makeTempFile(t, 'repo.json'),
    seedStock: { P1: { productId: 'P1', name: 'Keyboard', totalStock: 5 } },
    now: () => now,
    onExpired: (ids) => expiredBatches.push(ids),
  });

  await repo.transact((state) => {
    state.reservations.r1 = {
      reservationId: 'r1',
      orderId: 'ord-1',
      productId: 'P1',
      quantity: 1,
      status: 'RESERVED',
      ttlSeconds: 1,
      createdAt: 1000,
      expiresAt: 2000,
    };
  });
  assert.equal(expiredBatches.length, 0);

  now = 2500;
  const swept = await repo.transact((_state, expired) => expired);
  assert.deepEqual(swept, ['r1']);
  assert.deepEqual(expiredBatches, [['r1']]);

  assert.equal(
    buildReservationEventPayload('inv-1', {
      replayed: true,
      reservation: { reservationId: 'r1', orderId: 'ord-1', idempotencyKey: 'k1' },
    }),
    null
  );
  assert.deepEqual(
    buildReservationEventPayload('inv-1', {
      replayed: false,
      reservation: { reservationId: 'r1', orderId: 'secret-key', idempotencyKey: 'secret-key' },
    }),
    { instanceId: 'inv-1', reservationId: 'r1', orderId: undefined }
  );
});

test('inventory application + api + barrel: preserves InventoryStore exports, routes, and sweep timer cleanup', async (t) => {
  assert.equal(inventoryBarrel.InventoryStore, InventoryService);
  assert.equal(inventoryBarrel.createInventoryHandler, createInventoryHandler);
  assert.equal(inventoryBarrel.createInventoryServer, createInventoryServer);

  const store = new inventoryBarrel.InventoryStore({
    filePath: makeTempFile(t, 'api-inv.json'),
    seedStock: { P1: { productId: 'P1', name: 'Keyboard', totalStock: 4 } },
  });
  const server = createInventoryServer({ store, instanceId: 'inv-api-1', logger: quiet, sweepIntervalMs: 5000 });
  t.after(() => server.emit('close'));
  assert.equal(server.inventory, store);

  const health = await invokeHandler(server.handler, { method: 'GET', url: '/health' });
  assert.equal(health.status, 200);
  assert.equal(health.body.service, 'inventory-service');

  const updated = await invokeHandler(server.handler, {
    method: 'PUT',
    url: '/inventory/stock/P1',
    body: { totalStock: 6, name: 'Keyboard V2' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.totalStock, 6);

  const held = await invokeHandler(server.handler, {
    method: 'POST',
    url: '/inventory/reserve',
    body: { orderId: 'ord-del', productId: 'P1', quantity: 2 },
  });
  assert.equal(held.status, 201);

  const deleted = await invokeHandler(server.handler, {
    method: 'DELETE',
    url: `/inventory/reservations/${held.body.reservationId}`,
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.status, 'RELEASED');
});

test('inventory application: subclass overriding this.now dynamically affects repository TTL sweep', async (t) => {
  class ExpiringInventory extends inventoryBarrel.InventoryStore {
    async confirm(id) {
      const { expiresAt } = await this.getReservation(id);
      this.now = () => Date.parse(expiresAt);
      return super.confirm(id);
    }
  }
  const store = new ExpiringInventory({
    filePath: makeTempFile(t, 'dynamic-now.json'),
    seedStock: { P1: { productId: 'P1', name: 'Keyboard', totalStock: 5 } },
  });
  const { reservation } = await store.reserve({ orderId: 'ord-exp', productId: 'P1', quantity: 1, ttlSeconds: 30 });
  await assert.rejects(() => store.confirm(reservation.reservationId), {
    status: 409,
    code: 'reservation_expired',
  });
});
