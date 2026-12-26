'use strict';

const os = require('node:os');
const path = require('node:path');

function loadPricingConfig(env = process.env, cwd = process.cwd()) {
  const serviceName = env.SERVICE_NAME || 'pricing-service';
  const port = Number(env.PORT || 3002);
  const registryUrl = env.REGISTRY_URL || 'http://localhost:4000';
  const registryTtlSeconds = Number(env.REGISTRY_TTL_SECONDS || 10);
  const instanceId = env.INSTANCE_ID || `${serviceName}-${os.hostname()}-${process.pid}`;
  const dataFile = env.PRICING_DATA_FILE || path.join(cwd, 'data', 'pricing.json');

  return {
    serviceName,
    port,
    registryUrl,
    registryTtlSeconds,
    instanceId,
    dataFile,
  };
}

module.exports = { loadPricingConfig };
