'use strict';

const crypto = require('node:crypto');
const { DEFAULT_STOCK } = require('../config/seed-stock');
const { DEFAULT_RESERVATION_TTL_SECONDS } = require('../config/inventory-config');
const { inventoryError } = require('../domain/inventory-error');
const {
  reservationItems,
  computeStockView,
  computeReservationStockView,
} = require('../domain/stock-calculator');
const {
  formatReservation,
  validateSetStockInput,
  validateSingleReserveInput,
  validateCartReserveInput,
  applyConfirmTransition,
  applyReleaseTransition,
} = require('../domain/reservation-rules');
const { FileInventoryRepository } = require('../infrastructure/file-inventory-repository');

class InventoryService {
  constructor({
    filePath,
    seedStock = DEFAULT_STOCK,
    defaultTtlSeconds = Number(process.env.RESERVATION_TTL_SECONDS || DEFAULT_RESERVATION_TTL_SECONDS),
    now = () => Date.now(),
    logger = console,
    repository,
  } = {}) {
    this.now = now;
    this.seedStock = seedStock;
    this.defaultTtlSeconds = defaultTtlSeconds;
    this.logger = logger;
    this.repository =
      repository ||
      new FileInventoryRepository({
        filePath,
        seedStock,
        now: () => this.now(),
      });
    this.fileStore = this.repository.fileStore;
  }

  async sweep() {
    return this.repository.transact((_state, expired) => expired);
  }

  async listStock() {
    return this.repository.transact((state) => {
      const now = this.now();
      return Object.keys(state.products)
        .sort()
        .map((id) => computeStockView(state, id, now));
    });
  }

  async getStock(productId) {
    return this.repository.transact((state) => {
      const view = computeStockView(state, productId, this.now());
      if (!view) {
        throw inventoryError(404, 'product_not_found', `Product ${productId} not found`, { productId });
      }
      return view;
    });
  }

  async setStock(productId, input = {}) {
    const { name, totalStock } = validateSetStockInput(productId, input);
    return this.repository.transact((state) => {
      const existing = state.products[productId] || { soldStock: 0 };
      state.products[productId] = {
        productId,
        name: name !== undefined ? String(name) : existing.name || productId,
        totalStock,
        soldStock: existing.soldStock || 0,
      };
      return computeStockView(state, productId, this.now());
    });
  }

  async reserve({ orderId, productId, quantity, ttlSeconds, idempotencyKey, reservationId }) {
    const { qty, ttl } = validateSingleReserveInput(
      { productId, quantity, ttlSeconds },
      this.defaultTtlSeconds
    );

    return this.repository.transact((state) => {
      const now = this.now();

      // Kiểm tra Idempotency-Key trước để chống giữ hàng lặp khi retry
      if (idempotencyKey) {
        const existing = Object.values(state.reservations).find((r) => r.idempotencyKey === idempotencyKey);
        if (existing) {
          if (existing.items) {
            throw inventoryError(422, 'idempotency_key_mismatch', 'Key already used for a cart reservation');
          }
          return {
            reservation: formatReservation(existing),
            stock: computeStockView(state, existing.productId, now),
            replayed: true,
          };
        }
      }

      const stockView = computeStockView(state, productId, now);
      if (!stockView) {
        throw inventoryError(404, 'product_not_found', `Product ${productId} not found`, { productId });
      }

      if (stockView.availableStock < qty) {
        throw inventoryError(
          409,
          'insufficient_stock',
          `Insufficient available stock for ${productId}: requested ${qty}, available ${stockView.availableStock}`,
          {
            productId,
            requested: qty,
            availableStock: stockView.availableStock,
            reservedStock: stockView.reservedStock,
            totalStock: stockView.totalStock,
          }
        );
      }

      const id = reservationId || `rsv-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const record = {
        reservationId: id,
        orderId: orderId || `ord-${id}`,
        productId,
        quantity: qty,
        status: 'RESERVED',
        ttlSeconds: ttl,
        idempotencyKey: idempotencyKey || null,
        createdAt: now,
        expiresAt: now + ttl * 1000,
        confirmedAt: null,
        releasedAt: null,
        expiredAt: null,
      };
      state.reservations[id] = record;

      return {
        reservation: formatReservation(record),
        stock: computeStockView(state, productId, now),
        replayed: false,
      };
    });
  }

  /** Giữ toàn bộ giỏ hàng trong một transaction FileStore dùng chung giữa các bản sao. */
  async reserveItems(input = {}) {
    const { orderId, cleanItems, ttl, idempotencyKey, requestHash } = validateCartReserveInput(
      input,
      this.defaultTtlSeconds
    );

    return this.repository.transact((state) => {
      const now = this.now();
      const existing = Object.values(state.reservations).find((r) => r.idempotencyKey === idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw inventoryError(422, 'idempotency_key_mismatch', 'Idempotency-Key was used with a different request');
        }
        return { reservation: formatReservation(existing), replayed: true };
      }

      // Validate every line before writing any reservation or changing stock.
      for (const item of cleanItems) {
        const stock = computeStockView(state, item.sku, now);
        if (!stock) {
          throw inventoryError(404, 'unknown_product', `Unknown SKU ${item.sku}`, { sku: item.sku });
        }
        if (stock.availableStock < item.quantity) {
          throw inventoryError(409, 'out_of_stock', `Insufficient stock for ${item.sku}`, {
            sku: item.sku,
            requested: item.quantity,
            available: stock.availableStock,
          });
        }
      }

      const record = {
        reservationId: `res_${crypto.randomBytes(8).toString('hex')}`,
        orderId,
        items: cleanItems,
        status: 'RESERVED',
        ttlSeconds: ttl,
        idempotencyKey,
        requestHash,
        createdAt: now,
        expiresAt: now + ttl * 1000,
      };
      state.reservations[record.reservationId] = record;
      return { reservation: formatReservation(record), replayed: false };
    });
  }

  async confirm(reservationId) {
    if (!reservationId) {
      throw inventoryError(400, 'invalid_reservation_id', 'reservationId is required');
    }
    return this.repository.transact((state) => {
      const record = state.reservations[reservationId];
      if (!record) {
        throw inventoryError(404, 'reservation_not_found', `Reservation ${reservationId} not found`, {
          reservationId,
        });
      }
      const now = this.now();
      const { replayed } = applyConfirmTransition(state, record, now);
      return {
        reservation: formatReservation(record),
        stock: computeReservationStockView(state, record, now),
        replayed,
      };
    });
  }

  async release(reservationId) {
    if (!reservationId) {
      throw inventoryError(400, 'invalid_reservation_id', 'reservationId is required');
    }
    return this.repository.transact((state) => {
      const record = state.reservations[reservationId];
      if (!record) {
        throw inventoryError(404, 'reservation_not_found', `Reservation ${reservationId} not found`, {
          reservationId,
        });
      }
      const now = this.now();
      const { replayed } = applyReleaseTransition(record, now);
      return {
        reservation: formatReservation(record),
        stock: computeReservationStockView(state, record, now),
        replayed,
      };
    });
  }

  async getReservation(reservationId) {
    return this.repository.transact((state) => {
      const record = state.reservations[reservationId];
      if (!record) {
        throw inventoryError(404, 'reservation_not_found', `Reservation ${reservationId} not found`, {
          reservationId,
        });
      }
      return formatReservation(record);
    });
  }

  async listReservations({ orderId, productId, status } = {}) {
    return this.repository.transact((state) => {
      return Object.values(state.reservations)
        .filter((r) => {
          if (orderId && r.orderId !== orderId) return false;
          if (productId && !reservationItems(r).some((item) => item.sku === productId)) return false;
          if (status && r.status !== (status === 'ACTIVE' ? 'RESERVED' : status)) return false;
          return true;
        })
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(formatReservation);
    });
  }
}

module.exports = {
  InventoryService,
  InventoryStore: InventoryService,
};
