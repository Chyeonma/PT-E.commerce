'use strict';

function reservationItems(record) {
  return record.items || [{ sku: record.productId, quantity: record.quantity }];
}

function computeStockView(state, productId, now) {
  const product = state.products[productId];
  if (!product) return null;
  let reservedStock = 0;
  for (const r of Object.values(state.reservations)) {
    if (r.status === 'RESERVED' && r.expiresAt > now) {
      for (const item of reservationItems(r)) {
        if (item.sku === productId) reservedStock += item.quantity;
      }
    }
  }
  const availableStock = Math.max(0, product.totalStock - reservedStock);
  return {
    productId: product.productId,
    sku: product.productId,
    name: product.name,
    totalStock: product.totalStock,
    reservedStock,
    availableStock,
    soldStock: product.soldStock || 0,
    onHand: product.totalStock,
    reserved: reservedStock,
    available: availableStock,
  };
}

function computeReservationStockView(state, record, now) {
  return record.items
    ? record.items.map((item) => computeStockView(state, item.sku, now))
    : computeStockView(state, record.productId, now);
}

module.exports = {
  reservationItems,
  computeStockView,
  computeReservationStockView,
};
