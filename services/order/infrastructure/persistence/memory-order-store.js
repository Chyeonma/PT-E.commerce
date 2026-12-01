'use strict';

const { randomUUID } = require('node:crypto');
const { TERMINAL } = require('../../domain/order-states');
const { assertSameRequest } = require('../../domain/order');
const clone = (value) => value ? JSON.parse(JSON.stringify(value)) : value;

class MemoryOrderStore {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.rows = new Map();
    this.byClientKey = new Map();
  }

  async init() {}
  async close() {}

  async create(order, owner, leaseMs) {
    if (order.clientKey && this.byClientKey.has(order.clientKey)) {
      const existing = this.rows.get(this.byClientKey.get(order.clientKey));
      assertSameRequest(existing.order, order);
      return { order: clone(existing.order), created: false };
    }
    const token = randomUUID();
    const now = this.now();
    this.rows.set(order.orderId, {
      order: clone(order), owner, token, lockedUntil: now + leaseMs, updatedAtMs: now,
    });
    if (order.clientKey) this.byClientKey.set(order.clientKey, order.orderId);
    return { order: clone(order), created: true, leaseToken: token };
  }

  owns(row, token) {
    return Boolean(row && token && row.token === token && row.lockedUntil > this.now());
  }

  async renewLease(orderId, token, leaseMs) {
    const row = this.rows.get(orderId);
    if (!this.owns(row, token)) return false;
    row.lockedUntil = this.now() + leaseMs;
    return true;
  }

  async save(order, token, leaseMs) {
    const row = this.rows.get(order.orderId);
    if (!this.owns(row, token)) return false;
    row.order = clone(order);
    row.lockedUntil = this.now() + leaseMs;
    row.updatedAtMs = this.now();
    return true;
  }

  async release(orderId, token) {
    const row = this.rows.get(orderId);
    if (row && row.token === token) {
      row.owner = null;
      row.token = null;
      row.lockedUntil = 0;
    }
  }

  async get(orderId) {
    return clone(this.rows.get(orderId)?.order) || null;
  }

  async claimNext(owner, leaseMs, minAgeMs = 0, excludeIds = []) {
    const excluded = new Set(excludeIds);
    const now = this.now();
    const rows = [...this.rows.values()].sort((a, b) => a.updatedAtMs - b.updatedAtMs);
    for (const row of rows) {
      if (TERMINAL.has(row.order.state) || excluded.has(row.order.orderId)) continue;
      if (row.lockedUntil > now || row.updatedAtMs > now - minAgeMs) continue;
      row.owner = owner;
      row.token = randomUUID();
      row.lockedUntil = now + leaseMs;
      return { order: clone(row.order), leaseToken: row.token };
    }
    return null;
  }
}

module.exports = { MemoryOrderStore };
