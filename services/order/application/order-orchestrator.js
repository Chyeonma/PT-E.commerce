'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { OrderState: State, TERMINAL } = require('../domain/order-states');
const { createOrder, OrderError, totalFor, move, wait, paymentMatches } = require('../domain/order');
const { OrderLease, LeaseLostError } = require('./order-lease');

function describe(response) {
  return response.status === 0 ? `network: ${response.error}`
    : `HTTP ${response.status} ${response.data?.error || ''}`.trim();
}

/** Drive a persisted order; scheduling and HTTP transport belong to separate components. */
class OrderOrchestrator {
  constructor({ store, downstream, instanceId = 'order', reservationTtlSeconds = 30,
    paymentSafetyMarginMs = 1000, attempts = 3, retryDelayMs = 200, leaseMs = 15000, logger = console }) {
    if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0 || !Number.isSafeInteger(attempts) || attempts <= 0) {
      throw new RangeError('leaseMs and attempts must be positive integers');
    }
    Object.assign(this, { store, downstream, instanceId, reservationTtlSeconds,
      paymentSafetyMarginMs, attempts, retryDelayMs, leaseMs, logger });
  }

  async create(body, clientKey) {
    const order = createOrder(body, clientKey);
    const saved = await this.store.create(order, this.instanceId, this.leaseMs);
    if (!saved.created) return { order: saved.order, replayed: true };
    return { order: await this.drive(saved.order, saved.leaseToken), replayed: false };
  }

  async get(orderId) {
    const order = await this.store.get(orderId);
    if (!order) throw new OrderError('not_found', `order ${orderId} not found`);
    return order;
  }

  async drive(order, token) {
    const lease = new OrderLease({
      store: this.store, orderId: order.orderId, token, leaseMs: this.leaseMs, logger: this.logger,
    });
    let current = order;
    try {
      await lease.start();
      while (!TERMINAL.has(current.state)) {
        await lease.ensureActive();
        const result = await this.step(current, lease);
        if (!await this.store.save(result.next, token, this.leaseMs)) {
          throw new LeaseLostError(`Lost lease for ${order.orderId}`);
        }
        current = result.next;
        if (result.wait) break;
      }
      return current;
    } catch (error) {
      if (!(error instanceof LeaseLostError)) throw error;
      this.logger.warn(`[${this.instanceId}] ${error.message}; stop driving`);
      return await this.store.get(order.orderId) || current;
    } finally {
      await lease.stop();
      await this.store.release(order.orderId, token);
    }
  }

  async call(lease, method, path, options) {
    await lease.ensureActive();
    return this.downstream.call(method, path, options);
  }

  async retry(action) {
    let result;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      result = await action();
      if (!result.transient) break;
      if (attempt < this.attempts) await delay(this.retryDelayMs * attempt);
    }
    return result;
  }

  step(order, lease) {
    switch (order.state) {
      case State.CREATED: return this.price(order, lease);
      case State.PRICED: return this.reserve(order, lease);
      case State.RESERVED: return this.checkReservation(order, lease);
      case State.PAYMENT_PENDING: return this.pay(order, lease);
      case State.PAID: return this.confirm(order, lease);
      case State.REFUND_PENDING: return this.refund(order, lease);
      default: throw new Error(`Unknown order state ${order.state}`);
    }
  }

  async price(order, lease) {
    const items = [];
    let currency = null;
    for (const item of order.items) {
      const response = await this.retry(() => this.call(lease, 'GET', `/pricing/prices/${encodeURIComponent(item.sku)}`));
      if (response.transient) return wait(order, `pricing: ${describe(response)}`);
      if (response.status === 404) return move(order, State.FAILED, { failureReason: 'unknown_product' }, item.sku);
      const price = response.data;
      if (response.status !== 200 || !Number.isSafeInteger(price?.unitPrice) || price.unitPrice <= 0
          || typeof price.currency !== 'string' || !/^[A-Z]{3}$/.test(price.currency)) {
        return move(order, State.FAILED, { failureReason: 'pricing_error' }, 'invalid price response');
      }
      if (currency && currency !== price.currency) return move(order, State.FAILED, { failureReason: 'mixed_currency' });
      currency = price.currency;
      items.push({ ...item, unitPrice: price.unitPrice });
    }
    try {
      return move(order, State.PRICED, { items, currency, totalAmount: totalFor(items) });
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
      return move(order, State.FAILED, { failureReason: error.code }, error.message);
    }
  }

  async reserve(order, lease) {
    const response = await this.retry(() => this.call(lease, 'POST', '/inventory/reservations', {
      key: `${order.orderId}:reserve`,
      body: { orderId: order.orderId, items: order.items.map(({ sku, quantity }) => ({ sku, quantity })),
        ttlSeconds: this.reservationTtlSeconds },
    }));
    if (response.transient) return wait(order, `reserve: ${describe(response)}`);
    if (response.status === 409 && response.data?.error === 'out_of_stock') {
      return move(order, State.FAILED, { failureReason: 'out_of_stock' }, response.data.sku);
    }
    if (response.status !== 200 && response.status !== 201) {
      return move(order, State.FAILED, { failureReason: 'inventory_error' }, describe(response));
    }
    const reservation = response.data;
    if (typeof reservation?.reservationId !== 'string' || !reservation.reservationId
        || reservation.orderId !== order.orderId || !Number.isFinite(Date.parse(reservation.expiresAt))) {
      return wait(order, 'invalid reservation response');
    }
    return move(order, State.RESERVED, { reservation: {
      reservationId: reservation.reservationId, expiresAt: new Date(reservation.expiresAt).toISOString(),
    } });
  }

  async checkReservation(order, lease) {
    const remaining = Date.parse(order.reservation.expiresAt) - Date.now();
    if (!(remaining > this.paymentSafetyMarginMs)) {
      await this.releaseReservation(order, lease);
      return move(order, State.FAILED, { failureReason: 'reservation_expired' }, 'before payment');
    }
    return move(order, State.PAYMENT_PENDING);
  }

  async pay(order, lease) {
    const response = await this.retry(() => this.call(lease, 'POST', '/payments', {
      key: `${order.orderId}:pay`,
      body: { orderId: order.orderId, amount: order.totalAmount, currency: order.currency,
        method: order.payment.method, chargeBefore: order.reservation.expiresAt },
    }));
    if (response.transient) return wait(order, `payment outcome unknown: ${describe(response)}`);
    if (response.status === 200 || response.status === 201) {
      if (!paymentMatches(order, response.data, 'SUCCEEDED')) return wait(order, 'invalid payment success response');
      return move(order, State.PAID, { payment: {
        ...order.payment, paymentId: response.data.paymentId, status: 'SUCCEEDED',
      } });
    }
    if (response.status === 402) {
      const payment = response.data?.payment;
      if (!paymentMatches(order, payment, 'FAILED')) return wait(order, 'invalid payment decline response');
      await this.releaseReservation(order, lease);
      return move(order, State.FAILED, {
        failureReason: 'payment_declined',
        payment: { ...order.payment, paymentId: payment.paymentId, status: 'FAILED' },
      }, payment.failureCode);
    }
    if (response.status === 409 && response.data?.error === 'payment_window_expired') {
      await this.releaseReservation(order, lease);
      return move(order, State.FAILED, { failureReason: 'reservation_expired' }, 'payment was not started');
    }
    if (response.status === 422) return wait(order, `payment requires reconciliation: ${describe(response)}`);
    await this.releaseReservation(order, lease);
    return move(order, State.FAILED, { failureReason: 'payment_error' }, describe(response));
  }

  async confirm(order, lease) {
    const reservationId = order.reservation.reservationId;
    const response = await this.retry(() => this.call(lease, 'POST',
      `/inventory/reservations/${encodeURIComponent(reservationId)}/confirm`, {
        key: `${order.orderId}:confirm`, body: { orderId: order.orderId },
      }));
    if (response.transient) return wait(order, `confirm: ${describe(response)}`);
    if (response.status === 200 || response.status === 201) {
      if (response.data?.reservationId !== reservationId || response.data.status !== 'CONFIRMED') {
        return wait(order, 'invalid reservation confirmation response');
      }
      return move(order, State.COMPLETED);
    }
    return move(order, State.REFUND_PENDING, {
      failureReason: response.data?.error || 'inventory_error',
    }, describe(response));
  }

  async refund(order, lease) {
    const response = await this.retry(() => this.call(lease, 'POST',
      `/payments/${encodeURIComponent(order.payment.paymentId)}/refund`, { key: `${order.orderId}:refund` }));
    if (response.status === 200 && paymentMatches(order, response.data, 'REFUNDED')
        && response.data.paymentId === order.payment.paymentId) {
      return move(order, State.REFUNDED, { payment: { ...order.payment, status: 'REFUNDED' } });
    }
    return wait(order, `refund outcome unknown: ${describe(response)}`);
  }

  async releaseReservation(order, lease) {
    const response = await this.call(lease, 'POST',
      `/inventory/reservations/${encodeURIComponent(order.reservation.reservationId)}/release`, {
        key: `${order.orderId}:release`, body: { orderId: order.orderId },
      });
    if (response.status !== 200) this.logger.warn(`[order] release failed: ${describe(response)}`);
  }
}

module.exports = { OrderOrchestrator };
