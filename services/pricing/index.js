'use strict';

const { loadPricingConfig } = require('./config/pricing-config');
const { startPricingRegistry } = require('./infrastructure/registry-bootstrap');
const { PricingService } = require('./application/pricing-service');
const { createPricingServer } = require('./api/pricing-server');

const config = loadPricingConfig();
const store = new PricingService({ filePath: config.dataFile });
const server = createPricingServer({ store, instanceId: config.instanceId });

server.listen(config.port, async () => {
  console.log(`[${config.instanceId}] pricing-service listening on :${config.port} (data: ${config.dataFile})`);
  await startPricingRegistry(config);
});
