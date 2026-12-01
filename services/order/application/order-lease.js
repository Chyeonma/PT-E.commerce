'use strict';

class LeaseLostError extends Error {}

/** One lease belongs to one drive invocation, even when instanceId is reused. */
class OrderLease {
  constructor({ store, orderId, token, leaseMs, logger }) {
    Object.assign(this, { store, orderId, token, leaseMs, logger });
    this.lost = false;
    this.timer = null;
    this.pending = null;
  }

  async ensureActive() {
    if (this.lost) throw new LeaseLostError(`Lost lease for ${this.orderId}`);
    const renewed = await this.store.renewLease(this.orderId, this.token, this.leaseMs);
    if (!renewed) {
      this.lost = true;
      throw new LeaseLostError(`Lost lease for ${this.orderId}`);
    }
  }

  async start() {
    await this.ensureActive();
    this.timer = setInterval(() => {
      if (this.pending || this.lost) return;
      this.pending = this.ensureActive().catch((error) => {
        this.lost = true;
        this.logger.warn(`[order] lease renewal failed for ${this.orderId}: ${error.message}`);
      }).finally(() => { this.pending = null; });
    }, Math.max(1, Math.floor(this.leaseMs / 3)));
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    if (this.pending) await this.pending;
  }
}

module.exports = { OrderLease, LeaseLostError };
