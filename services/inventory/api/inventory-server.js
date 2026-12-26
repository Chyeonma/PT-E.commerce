'use strict';

const http = require('node:http');
const { DEFAULT_SWEEP_INTERVAL_MS } = require('../config/inventory-config');
const { InventoryService } = require('../application/inventory-service');
const { createInventoryHandler } = require('./inventory-router');

function createInventoryServer(opts = {}) {
  const store = opts.store || new InventoryService(opts);
  const handler = createInventoryHandler({ ...opts, store });
  const server = http.createServer(handler);
  const sweepIntervalMs = opts.sweepIntervalMs || DEFAULT_SWEEP_INTERVAL_MS;
  const timer = setInterval(() => {
    store.sweep().catch(() => {});
  }, sweepIntervalMs);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  server.inventory = store;
  server.handler = handler;
  return server;
}

module.exports = { createInventoryServer };
