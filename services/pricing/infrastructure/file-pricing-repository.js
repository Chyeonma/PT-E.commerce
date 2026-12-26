'use strict';

const path = require('node:path');
const { FileStore } = require('../../../packages/file-store');
const { DEFAULT_PRODUCTS } = require('../config/seed-products');

class FilePricingRepository {
  constructor({
    filePath = process.env.PRICING_DATA_FILE || path.join(process.cwd(), 'data', 'pricing.json'),
    seedProducts = DEFAULT_PRODUCTS,
    now = () => Date.now(),
  } = {}) {
    this.now = now;
    this.seedProducts = seedProducts;
    this.fileStore = new FileStore({
      filePath,
      initialData: { products: {} },
    });
  }

  _ensureSeeded(state) {
    if (!state.products) state.products = {};
    if (Object.keys(state.products).length === 0 && this.seedProducts) {
      const ts = new Date(this.now()).toISOString();
      for (const [id, item] of Object.entries(this.seedProducts)) {
        state.products[id] = {
          productId: id,
          name: item.name || id,
          unitPrice: Number(item.unitPrice),
          currency: item.currency || 'VND',
          updatedAt: ts,
        };
      }
    }
  }

  async transact(action) {
    return this.fileStore.transact((state) => {
      this._ensureSeeded(state);
      return action(state);
    });
  }
}

module.exports = { FilePricingRepository };
