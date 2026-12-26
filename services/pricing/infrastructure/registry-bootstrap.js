'use strict';

const { RegistryClient } = require('../../../packages/registry-client');

async function startPricingRegistry({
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
    metadata: { role: 'pricing', stateless: true },
  });
  await client.start();
  return client;
}

module.exports = { startPricingRegistry };
