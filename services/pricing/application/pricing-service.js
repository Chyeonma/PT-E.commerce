'use strict';

const { DEFAULT_PRODUCTS } = require('../config/seed-products');
const { pricingError } = require('../domain/pricing-error');
const {
  validateProductId,
  validateQuantity,
  validateUnitPrice,
  buildProductRecord,
  calculateProductQuote,
} = require('../domain/price-rules');
const { FilePricingRepository } = require('../infrastructure/file-pricing-repository');

class PricingService {
  constructor({
    filePath,
    seedProducts = DEFAULT_PRODUCTS,
    now = () => Date.now(),
    repository,
  } = {}) {
    this.now = now;
    this.seedProducts = seedProducts;
    this.repository =
      repository ||
      new FilePricingRepository({
        filePath,
        seedProducts,
        now: () => this.now(),
      });
    this.fileStore = this.repository.fileStore;
  }

  async listPrices() {
    return this.repository.transact((state) => {
      return Object.values(state.products).sort((a, b) => a.productId.localeCompare(b.productId));
    });
  }

  async getPrice(productId, quantity = 1) {
    const qty = validateQuantity(quantity);
    return this.repository.transact((state) => {
      const product = state.products[productId];
      if (!product) {
        throw pricingError(404, 'product_not_found', `Product ${productId} not found`, { productId });
      }
      return calculateProductQuote(product, qty);
    });
  }

  async upsertPrice(productId, input = {}) {
    validateProductId(productId);
    validateUnitPrice(input.unitPrice);
    return this.repository.transact((state) => {
      const existing = state.products[productId] || {};
      const updated = buildProductRecord(productId, input, existing, new Date(this.now()).toISOString());
      state.products[productId] = updated;
      return updated;
    });
  }

  async quoteCart(items) {
    const quoted = [];
    let totalAmount = 0;
    let currency = 'VND';
    for (const item of items) {
      const q = await this.getPrice(item.productId || item.sku, item.quantity ?? 1);
      quoted.push(q);
      totalAmount += q.totalPrice;
      currency = q.currency;
    }
    return { items: quoted, totalAmount, currency };
  }
}

module.exports = {
  PricingService,
  PricingStore: PricingService,
};
