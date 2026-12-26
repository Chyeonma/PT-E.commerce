'use strict';

const http = require('node:http');
const { PricingService } = require('../application/pricing-service');
const { createPricingHandler } = require('./pricing-router');

function createPricingServer(opts = {}) {
  const store = opts.store || new PricingService(opts);
  const handler = createPricingHandler({ ...opts, store });
  const server = http.createServer(handler);
  server.pricing = store;
  server.handler = handler;
  return server;
}

module.exports = { createPricingServer };
