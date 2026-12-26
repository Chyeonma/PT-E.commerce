'use strict';

const crypto = require('node:crypto');
const {
  DEFAULT_RESERVATION_TTL_SECONDS,
  MAX_RESERVATION_TTL_SECONDS,
} = require('../config/inventory-config');
const { inventoryError } = require('./inventory-error');
const { reservationItems } = require('./stock-calculator');

function formatReservation(r) {
  return {
    reservationId: r.reservationId,
    orderId: r.orderId,
    productId: r.productId,
    quantity: r.quantity,
    ...(r.items ? { items: r.items } : {}),
    status: r.items && r.status === 'RESERVED' ? 'ACTIVE' : r.status,
    ttlSeconds: r.ttlSeconds,
    idempotencyKey: r.idempotencyKey || null,
    createdAt: new Date(r.createdAt).toISOString(),
    expiresAt: new Date(r.expiresAt).toISOString(),
    confirmedAt: r.confirmedAt ? new Date(r.confirmedAt).toISOString() : null,
    releasedAt: r.releasedAt ? new Date(r.releasedAt).toISOString() : null,
    expiredAt: r.expiredAt ? new Date(r.expiredAt).toISOString() : null,
  };
}

/**
 * Quét và đánh dấu EXPIRED cho các bản ghi RESERVED đã quá hạn TTL.
 * Trả về danh sách reservationId vừa hết hạn.
 */
function sweepExpiredReservations(state, now) {
  const expiredIds = [];
  for (const r of Object.values(state.reservations)) {
    if (r.status === 'RESERVED' && r.expiresAt <= now) {
      r.status = 'EXPIRED';
      r.expiredAt = now;
      expiredIds.push(r.reservationId);
    }
  }
  return expiredIds;
}

function validateSetStockInput(productId, { name, totalStock } = {}) {
  if (!productId || typeof productId !== 'string') {
    throw inventoryError(400, 'invalid_product_id', 'productId is required');
  }
  const total = Number(totalStock);
  if (!Number.isFinite(total) || total < 0 || !Number.isInteger(total)) {
    throw inventoryError(400, 'invalid_total_stock', 'totalStock must be a non-negative integer');
  }
  return { name, totalStock: total };
}

function validateSingleReserveInput(
  { productId, quantity, ttlSeconds },
  defaultTtlSeconds = DEFAULT_RESERVATION_TTL_SECONDS
) {
  if (!productId || typeof productId !== 'string') {
    throw inventoryError(400, 'invalid_product_id', 'productId is required');
  }
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
    throw inventoryError(400, 'invalid_quantity', 'quantity must be a positive integer');
  }
  const rawTtl = ttlSeconds !== undefined ? Number(ttlSeconds) : defaultTtlSeconds;
  const ttl = Math.min(
    Math.max(Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : defaultTtlSeconds, 1),
    MAX_RESERVATION_TTL_SECONDS
  );
  return { productId, qty, ttl };
}

function validateCartReserveInput(
  { orderId, items, ttlSeconds, idempotencyKey },
  defaultTtlSeconds = DEFAULT_RESERVATION_TTL_SECONDS
) {
  if (!idempotencyKey) {
    throw inventoryError(400, 'idempotency_key_required', 'Idempotency-Key is required');
  }
  if (typeof orderId !== 'string' || !orderId) {
    throw inventoryError(400, 'bad_request', 'orderId is required');
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw inventoryError(400, 'bad_request', 'items must be a non-empty array (max 50)');
  }
  const seen = new Set();
  const cleanItems = items.map((item) => {
    if (
      !item ||
      typeof item.sku !== 'string' ||
      !item.sku ||
      seen.has(item.sku) ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw inventoryError(400, 'bad_request', 'Each item must have a unique sku and positive integer quantity');
    }
    seen.add(item.sku);
    return { sku: item.sku, quantity: item.quantity };
  });
  const ttl = ttlSeconds === undefined ? defaultTtlSeconds : ttlSeconds;
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > MAX_RESERVATION_TTL_SECONDS) {
    throw inventoryError(400, 'bad_request', 'ttlSeconds must be positive and at most 3600');
  }
  const requestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ orderId, items: cleanItems, ttlSeconds: ttl }))
    .digest('hex');

  return { orderId, cleanItems, ttl, idempotencyKey, requestHash };
}

function applyConfirmTransition(state, record, now) {
  // Lũy đẳng: nếu đã CONFIRMED trước đó thì trả lại kết quả cũ, không trừ kho lần 2
  if (record.status === 'CONFIRMED') {
    return { replayed: true };
  }

  if (record.status === 'EXPIRED') {
    throw inventoryError(409, 'reservation_expired', `Reservation ${record.reservationId} has expired`, {
      reservationId: record.reservationId,
      expiresAt: new Date(record.expiresAt).toISOString(),
    });
  }

  if (record.status === 'RELEASED') {
    throw inventoryError(
      409,
      record.items ? 'reservation_released' : 'reservation_already_released',
      `Reservation ${record.reservationId} was already released`,
      { reservationId: record.reservationId }
    );
  }

  const items = reservationItems(record);
  for (const item of items) {
    const product = state.products[item.sku];
    if (!product || product.totalStock < item.quantity) {
      throw inventoryError(
        409,
        record.items ? 'out_of_stock' : 'insufficient_stock',
        `Cannot confirm reservation ${record.reservationId}: insufficient total stock`
      );
    }
  }

  for (const item of items) {
    const product = state.products[item.sku];
    product.totalStock -= item.quantity;
    product.soldStock = (product.soldStock || 0) + item.quantity;
  }
  record.status = 'CONFIRMED';
  record.confirmedAt = now;

  return { replayed: false };
}

function applyReleaseTransition(record, now) {
  // Lũy đẳng: nếu đã RELEASED hoặc EXPIRED thì lượng hàng đã được giải phóng rồi
  if (record.status === 'RELEASED' || record.status === 'EXPIRED') {
    return { replayed: true };
  }

  if (record.status === 'CONFIRMED') {
    throw inventoryError(
      409,
      record.items ? 'reservation_confirmed' : 'reservation_already_confirmed',
      `Reservation ${record.reservationId} is already confirmed and cannot be released`,
      { reservationId: record.reservationId }
    );
  }

  record.status = 'RELEASED';
  record.releasedAt = now;

  return { replayed: false };
}

module.exports = {
  formatReservation,
  sweepExpiredReservations,
  validateSetStockInput,
  validateSingleReserveInput,
  validateCartReserveInput,
  applyConfirmTransition,
  applyReleaseTransition,
};
