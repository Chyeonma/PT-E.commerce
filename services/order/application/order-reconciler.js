'use strict';

/** Claim one order immediately before driving it; queued orders hold no idle leases. */
class OrderReconciler {
  constructor({ orchestrator, intervalMs = 5000, minAgeMs = 3000, limit = 20, logger = console }) {
    Object.assign(this, { orchestrator, intervalMs, minAgeMs, limit, logger });
    this.running = null;
    this.timer = null;
    this.stopped = false;
  }

  runOnce({ minAgeMs = this.minAgeMs, limit = this.limit } = {}) {
    if (this.running) return this.running;
    if (this.stopped) return Promise.resolve([]);
    this.running = this.runBatch(minAgeMs, limit).finally(() => { this.running = null; });
    return this.running;
  }

  async runBatch(minAgeMs, limit) {
    const visited = [];
    const results = [];
    const { store, instanceId, leaseMs } = this.orchestrator;
    for (let index = 0; index < limit && !this.stopped; index++) {
      const claim = await store.claimNext(instanceId, leaseMs, minAgeMs, visited);
      if (!claim) break;
      visited.push(claim.order.orderId);
      try {
        results.push(await this.orchestrator.drive(claim.order, claim.leaseToken));
      } catch (error) {
        this.logger.warn(`[order] reconcile ${claim.order.orderId}: ${error.message}`);
      }
    }
    return results;
  }

  start() {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => {
      this.runOnce().catch((error) => this.logger.warn(`[order] reconcile: ${error.message}`));
    }, this.intervalMs);
    this.timer.unref();
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = null;
    if (this.running) await this.running;
  }
}

module.exports = { OrderReconciler };
