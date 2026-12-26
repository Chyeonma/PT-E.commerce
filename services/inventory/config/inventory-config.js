'use strict';

const os = require('node:os');
const path = require('node:path');

const DEFAULT_RESERVATION_TTL_SECONDS = 30;
const MAX_RESERVATION_TTL_SECONDS = 3600;
const DEFAULT_SWEEP_INTERVAL_MS = 1000;

function loadInventoryConfig(env = process.env, cwd = process.cwd()) {
  const serviceName = env.SERVICE_NAME || 'inventory-service';
  const port = Number(env.PORT || 3001);
  const registryUrl = env.REGISTRY_URL || 'http://localhost:4000';
  const registryTtlSeconds = Number(env.REGISTRY_TTL_SECONDS || 10);
  const reservationTtlSeconds = Number(env.RESERVATION_TTL_SECONDS || DEFAULT_RESERVATION_TTL_SECONDS);
  const instanceId = env.INSTANCE_ID || `${serviceName}-${os.hostname()}-${process.pid}`;
  const dataFile = env.INVENTORY_DATA_FILE || path.join(cwd, 'data', 'inventory.json');

  return {
    serviceName,
    port,
    registryUrl,
    registryTtlSeconds,
    reservationTtlSeconds,
    instanceId,
    dataFile,
  };
}

module.exports = {
  loadInventoryConfig,
  DEFAULT_RESERVATION_TTL_SECONDS,
  MAX_RESERVATION_TTL_SECONDS,
  DEFAULT_SWEEP_INTERVAL_MS,
};
