'use strict';

const { loadInventoryConfig } = require('./config/inventory-config');
const { startInventoryRegistry } = require('./infrastructure/registry-bootstrap');
const { InventoryService } = require('./application/inventory-service');
const { createInventoryServer } = require('./api/inventory-server');

const config = loadInventoryConfig();
const store = new InventoryService({
  filePath: config.dataFile,
  defaultTtlSeconds: config.reservationTtlSeconds,
});
const server = createInventoryServer({ store, instanceId: config.instanceId });

server.listen(config.port, async () => {
  console.log(`[${config.instanceId}] inventory-service listening on :${config.port} (data: ${config.dataFile})`);
  await startInventoryRegistry(config);
});
