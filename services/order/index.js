'use strict';

const os = require('os');
const { OrderOrchestrator, Downstream } = require('./orchestrator');
const { createOrderServer } = require('./order');
const { RegistryClient } = require('../../packages/registry-client');

const PORT = Number(process.env.PORT || 3000);
const INSTANCE_ID = process.env.INSTANCE_ID || `order-service-${os.hostname()}`;

function makeStore() {
  if (process.env.DATABASE_URL) {
    const { PgOrderStore } = require('./store-pg');
    return new PgOrderStore({ connectionString: process.env.DATABASE_URL });
  }
  console.warn('[order] DATABASE_URL not set -> in-memory store (KHÔNG an toàn khi chạy nhiều bản sao)');
  const { MemoryOrderStore } = require('./store-memory');
  return new MemoryOrderStore();
}

async function main() {
  const store = makeStore();
  for (let delay = 500; ; delay = Math.min(delay * 2, 5000)) {
    try {
      await store.init();
      break;
    } catch (err) {
      console.warn(`[order] database not ready (${err.message}), retry in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  const orchestrator = new OrderOrchestrator({
    store,
    downstream: new Downstream({
      baseUrl: process.env.GATEWAY_URL || 'http://localhost:8080',
      timeoutMs: Number(process.env.DOWNSTREAM_TIMEOUT_MS || 5000),
    }),
    instanceId: INSTANCE_ID,
    reservationTtlSeconds: Number(process.env.RESERVATION_TTL_SECONDS || 30),
    paymentSafetyMarginMs: Number(process.env.PAYMENT_SAFETY_MARGIN_MS || 1000),
    leaseMs: Number(process.env.ORDER_LEASE_MS || 15000),
  });
  orchestrator.startReconciler({
    intervalMs: Number(process.env.RECONCILE_INTERVAL_MS || 5000),
    minAgeMs: Number(process.env.RECONCILE_MIN_AGE_MS || 3000),
  });

  const server = createOrderServer({ orchestrator, instanceId: INSTANCE_ID });
  server.listen(PORT, async () => {
    console.log(`[${INSTANCE_ID}] listening on :${PORT}`);
    if (!process.env.REGISTRY_URL) return;
    await new RegistryClient({
      registryUrl: process.env.REGISTRY_URL,
      serviceName: 'order-service',
      instanceId: INSTANCE_ID,
      port: PORT,
      ttlSeconds: Number(process.env.REGISTRY_TTL_SECONDS || 10),
    }).start();
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
