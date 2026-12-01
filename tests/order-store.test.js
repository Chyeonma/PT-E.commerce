'use strict';

const { MemoryOrderStore } = require('../services/order/infrastructure/persistence/memory-order-store');
const { orderStoreContract } = require('./helpers/order-store-contract');

orderStoreContract('Memory', async () => {
  let now = Date.now();
  const store = new MemoryOrderStore({ now: () => now });
  return { first: store, second: store, expire: () => { now += 60001; } };
});
