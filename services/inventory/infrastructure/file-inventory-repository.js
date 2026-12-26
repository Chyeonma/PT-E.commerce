'use strict';

const path = require('node:path');
const { FileStore } = require('../../../packages/file-store');
const { DEFAULT_STOCK } = require('../config/seed-stock');
const { sweepExpiredReservations } = require('../domain/reservation-rules');
const { publishInventoryExpired } = require('./demo-events-publisher');

class FileInventoryRepository {
  constructor({
    filePath = process.env.INVENTORY_DATA_FILE || path.join(process.cwd(), 'data', 'inventory.json'),
    seedStock = DEFAULT_STOCK,
    now = () => Date.now(),
    onExpired = (expiredIds) => publishInventoryExpired(expiredIds.length),
  } = {}) {
    this.now = now;
    this.seedStock = seedStock;
    this.onExpired = onExpired;
    this.fileStore = new FileStore({
      filePath,
      initialData: { products: {}, reservations: {} },
    });
  }

  _ensureSeeded(state) {
    if (!state.products) state.products = {};
    if (!state.reservations) state.reservations = {};
    if (Object.keys(state.products).length === 0 && this.seedStock) {
      for (const [id, item] of Object.entries(this.seedStock)) {
        state.products[id] = {
          productId: id,
          name: item.name || id,
          totalStock: Number(item.totalStock ?? 0),
          soldStock: Number(item.soldStock ?? 0),
        };
      }
    }
  }

  // Every transaction, including a read, can expire reservations. Notify only
  // after FileStore commits and releases its lock, never on a rolled-back write.
  async transact(action) {
    const { result, expired } = await this.fileStore.transact((state) => {
      this._ensureSeeded(state);
      const expired = sweepExpiredReservations(state, this.now());
      return { result: action(state, expired), expired };
    });
    if (expired.length && this.onExpired) {
      this.onExpired(expired);
    }
    return result;
  }
}

module.exports = { FileInventoryRepository };
