'use strict';

// Một tiến trình đăng ký vào Registry dưới cả 2 tên inventory-service và pricing-service.
const os = require('os');
const { createStubServer } = require('./stubs');
const { RegistryClient } = require('../../packages/registry-client');

const PORT = Number(process.env.PORT || 3000);
const INSTANCE_ID = process.env.INSTANCE_ID || `dev-stub-${os.hostname()}`;
const server = createStubServer({ instanceId: INSTANCE_ID });

server.listen(PORT, async () => {
  console.log(`[${INSTANCE_ID}] inventory+pricing stub listening on :${PORT}`);
  if (!process.env.REGISTRY_URL) return;
  for (const serviceName of (process.env.STUB_SERVICES || 'inventory-service,pricing-service').split(',')) {
    await new RegistryClient({
      registryUrl: process.env.REGISTRY_URL,
      serviceName,
      instanceId: `${INSTANCE_ID}-${serviceName}`,
      port: PORT,
      metadata: { kind: 'dev-stub' },
    }).start();
  }
});
