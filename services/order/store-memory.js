'use strict';

/**
 * Kho đơn hàng trong bộ nhớ — cho kiểm thử hoặc 1 tiến trình. Nhiều bản sao thật: store-pg.js.
 *
 * Mỗi đơn có một "lease" (locked_by, locked_until): tại một thời điểm chỉ một bản sao điều phối
 * đơn đó. Bản sao chết giữa chừng -> lease hết hạn -> bộ đối soát của bản sao khác tiếp quản.
 */

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'REFUNDED']);
const clone = (x) => (x ? JSON.parse(JSON.stringify(x)) : x);

class MemoryOrderStore {
  constructor() {
    this.rows = new Map(); // orderId -> { order, lockedBy, lockedUntil, updatedAtMs }
    this.byClientKey = new Map();
  }

  async init() {}
  async close() {}

  async create(order, owner, leaseMs) {
    if (order.clientKey && this.byClientKey.has(order.clientKey)) {
      const existing = this.rows.get(this.byClientKey.get(order.clientKey));
      return { order: clone(existing.order), created: false };
    }
    const now = Date.now();
    this.rows.set(order.orderId, { order: clone(order), lockedBy: owner, lockedUntil: now + leaseMs, updatedAtMs: now });
    if (order.clientKey) this.byClientKey.set(order.clientKey, order.orderId);
    return { order: clone(order), created: true };
  }

  /** Lưu đơn nếu bản sao này còn giữ lease; gia hạn lease. Trả false nếu đã mất quyền. */
  async save(order, owner, leaseMs) {
    const row = this.rows.get(order.orderId);
    if (!row || row.lockedBy !== owner) return false;
    const now = Date.now();
    row.order = clone(order);
    row.lockedUntil = now + leaseMs;
    row.updatedAtMs = now;
    return true;
  }

  async release(orderId, owner) {
    const row = this.rows.get(orderId);
    if (row && row.lockedBy === owner) {
      row.lockedBy = null;
      row.lockedUntil = 0;
    }
  }

  async get(orderId) {
    const row = this.rows.get(orderId);
    return row ? clone(row.order) : null;
  }

  /** Nhận về các đơn còn dở, không ai giữ lease và đã đứng yên ít nhất minAgeMs. */
  async claimStale(owner, leaseMs, minAgeMs, limit) {
    const now = Date.now();
    const out = [];
    for (const row of this.rows.values()) {
      if (out.length >= limit) break;
      if (TERMINAL.has(row.order.state)) continue;
      if (row.lockedUntil > now || row.updatedAtMs > now - minAgeMs) continue;
      row.lockedBy = owner;
      row.lockedUntil = now + leaseMs;
      out.push(clone(row.order));
    }
    return out;
  }
}

module.exports = { MemoryOrderStore, TERMINAL };
