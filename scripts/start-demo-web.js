'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Registry, createRegistryServer } = require('../services/registry/registry');
const { createGatewayServer } = require('../services/gateway/gateway');
const routes = require('../services/gateway/routes.json');
const { PricingStore, createPricingServer } = require('../services/pricing/pricing');
const { InventoryStore, createInventoryServer } = require('../services/inventory/inventory');
const { RegistryClient } = require('../packages/registry-client');
const { createDemoServers } = require('../services/ecommerce-demo/server');

const storefrontPort = Number(process.env.STOREFRONT_PORT || 4200);
const monitorPort = Number(process.env.MONITOR_PORT || 4201);
const gatewayPort = Number(process.env.GATEWAY_PORT || 8080);
const registryPort = Number(process.env.REGISTRY_PORT || 4000);

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

function listen(server, port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

async function main() {
  const gatewayUrl = process.env.GATEWAY_URL || `http://127.0.0.1:${gatewayPort}`;
  const registryUrl = process.env.REGISTRY_URL || `http://127.0.0.1:${registryPort}`;
  const storefrontPublicUrl = `http://127.0.0.1:${storefrontPort}`;
  const monitorPublicUrl = `http://127.0.0.1:${monitorPort}`;
  const eventsUrl = `${monitorPublicUrl}/internal/events`;

  const existingBackend =
    (await isReachable(`${gatewayUrl}/health`)) && (await isReachable(`${registryUrl}/health`));

  const cleanups = [];

  if (!existingBackend) {
    process.env.DEMO_EVENTS_URL = eventsUrl;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-mall-live-'));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));

    const pricingFile = path.join(dataDir, 'pricing.json');
    const inventoryFile = path.join(dataDir, 'inventory.json');

    const registry = new Registry();
    const regServer = createRegistryServer({ registry });
    await listen(regServer, registryPort);
    cleanups.push(() => regServer.close());

    const gwServer = createGatewayServer({ registryUrl, routes, cacheTtlMs: 1000 });
    await listen(gwServer, gatewayPort);
    cleanups.push(() => gwServer.close());

    for (const idx of [1, 2]) {
      const pInstanceId = `pricing-service-${idx}`;
      const pStore = new PricingStore({ filePath: pricingFile });
      const pServer = createPricingServer({ store: pStore, instanceId: pInstanceId });
      const pPort = await listen(pServer, 0);
      const pReg = new RegistryClient({
        registryUrl,
        serviceName: 'pricing-service',
        instanceId: pInstanceId,
        host: '127.0.0.1',
        port: pPort,
        ttlSeconds: 15,
      });
      await pReg.start();
      cleanups.push(async () => {
        await pReg.stop();
        pServer.close();
      });

      const iInstanceId = `inventory-service-${idx}`;
      const iStore = new InventoryStore({ filePath: inventoryFile, defaultTtlSeconds: 30 });
      const iServer = createInventoryServer({ store: iStore, instanceId: iInstanceId, sweepIntervalMs: 1000 });
      const iPort = await listen(iServer, 0);
      const iReg = new RegistryClient({
        registryUrl,
        serviceName: 'inventory-service',
        instanceId: iInstanceId,
        host: '127.0.0.1',
        port: iPort,
        ttlSeconds: 15,
      });
      await iReg.start();
      cleanups.push(async () => {
        await iReg.stop();
        iServer.close();
      });
    }

    // Boot Java Payment & Order if prebuilt JARs exist so Full Saga Checkout also works standalone
    const root = path.resolve(__dirname, '..');
    const paymentJar = path.join(root, 'services/payment/target/payment-service.jar');
    const orderJar = path.join(root, 'services/order/target/order-service.jar');
    if (fs.existsSync(paymentJar) && fs.existsSync(orderJar) && process.env.SKIP_JAVA !== '1') {
      for (const [svc, jar, port, extraEnv] of [
        ['payment-service-1', paymentJar, '0', { PAYMENT_PROCESSING_MS: '180' }],
        ['order-service-1', orderJar, '0', { GATEWAY_URL: gatewayUrl }],
      ]) {
        const child = spawn('java', ['-jar', jar], {
          cwd: root,
          stdio: 'ignore',
          env: {
            ...process.env,
            PORT: port,
            INSTANCE_ID: svc,
            ADVERTISE_HOST: '127.0.0.1',
            REGISTRY_URL: registryUrl,
            DEMO_EVENTS_URL: eventsUrl,
            ...extraEnv,
          },
        });
        cleanups.push(() => child.kill('SIGTERM'));
      }
    }
    console.log('[Standalone Demo] Đã khởi chạy Registry, Gateway, 2× Pricing, 2× Inventory trên máy.');
  } else {
    console.log(`[Attached Demo] Đang kết nối vào Gateway (${gatewayUrl}) & Registry (${registryUrl}) sẵn có.`);
  }

  const { storefrontServer, monitorServer, hub } = createDemoServers({
    gatewayUrl,
    registryUrl,
    storefrontPublicUrl,
    monitorPublicUrl,
    historyFile: process.env.DEMO_HISTORY_FILE || path.resolve(__dirname, '../data/pt-mall-history.jsonl'),
  });

  if (existingBackend && (await isReachable('http://127.0.0.1:4100/api/events'))) {
    hub.connectUpstreamSse('http://127.0.0.1:4100/api/events');
  }

  await listen(storefrontServer, storefrontPort);
  await listen(monitorServer, monitorPort);

  console.log('');
  console.log('==================================================================');
  console.log(`  🛍️  Web 1 (Sàn E-Commerce PT-Mall):     ${storefrontPublicUrl}`);
  console.log(`  🖥️  Web 2 (System Step Visualizer):     ${monitorPublicUrl}`);
  console.log('==================================================================');
  console.log('Nhấn Ctrl+C để dừng.');

  let stopping = false;
  const stopAll = async () => {
    if (stopping) return;
    stopping = true;
    await hub.close();
    storefrontServer.close();
    monitorServer.close();
    for (const fn of cleanups.reverse()) {
      try {
        await fn();
      } catch {
        // Ignore cleanup errors on exit
      }
    }
    process.exit(0);
  };
  process.on('SIGINT', stopAll);
  process.on('SIGTERM', stopAll);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
