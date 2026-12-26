'use strict';

const { RegistryClient } = require('../../../packages/registry-client');

async function startInventoryRegistry({
  registryUrl,
  serviceName,
  instanceId,
  port,
  registryTtlSeconds,
}) {
  const client = new RegistryClient({
    registryUrl,
    serviceName,
    instanceId,
    port,
    ttlSeconds: registryTtlSeconds,
    metadata: { role: 'inventory', stateless: true, reservationCache: 'soft-state-ttl' },
  });
  await client.start();
  return client;
}

module.exports = { startInventoryRegistry };
