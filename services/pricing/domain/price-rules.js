'use strict';

const { pricingError } = require('./pricing-error');

function validateProductId(productId) {
  if (!productId || typeof productId !== 'string') {
    throw pricingError(400, 'invalid_product_id', 'productId is required');
  }
  return productId;
}

function validateQuantity(quantity = 1) {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
    throw pricingError(400, 'invalid_quantity', 'quantity must be a positive integer');
  }
  return qty;
}

function validateUnitPrice(unitPrice) {
  const price = Number(unitPrice);
  if (!Number.isFinite(price) || price < 0) {
    throw pricingError(400, 'invalid_unit_price', 'unitPrice must be a non-negative number');
  }
  return price;
}

function buildProductRecord(productId, { name, unitPrice, currency } = {}, existing = {}, updatedAtIso) {
  validateProductId(productId);
  const price = validateUnitPrice(unitPrice);
  return {
    productId,
    name: name !== undefined ? String(name) : existing.name || productId,
    unitPrice: price,
    currency: currency || existing.currency || 'VND',
    updatedAt: updatedAtIso,
  };
}

function calculateProductQuote(product, quantity) {
  return {
    ...product,
    sku: product.productId,
    quantity,
    totalPrice: product.unitPrice * quantity,
  };
}

module.exports = {
  validateProductId,
  validateQuantity,
  validateUnitPrice,
  buildProductRecord,
  calculateProductQuote,
};
