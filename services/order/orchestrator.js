'use strict';

/**
 * Order Orchestrator (người 3) — tầng xử lý trong kiến trúc ba tầng (Hình 2-6),
 * phối hợp Pricing -> Inventory -> Payment -> Inventory (Mục 12.1.2).
 *
 * Đơn hàng là một máy trạng thái được LƯU sau mỗi bước, nên:
 *   - Mất phản hồi / dịch vụ tạm lỗi: đơn dừng ở trạng thái hiện tại, bộ đối soát chạy tiếp sau.
 *   - Mọi lời gọi có tác dụng dùng Idempotency-Key suy ra từ orderId (`<orderId>:pay`, ...),
 *     nên chạy lại một bước bao nhiêu lần cũng chỉ tạo 1 tác dụng.
 *   - Đã thanh toán mà không xác nhận được hàng -> hoàn tiền (bước bù kiểu Saga, thay cho 2PC).
 */

const { newId, sleep, HttpError } = require('../../packages/service-kit');
const { TERMINAL } = require('./store-memory');

/** Gọi dịch vụ khác qua Gateway. Lỗi mạng, 5xx và 409 in_progress được coi là "tạm thời". */
class Downstream {
  constructor({ baseUrl, timeoutMs = 5000 }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  async call(method, path, { body, key } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    try {
      const res = await fetch(this.baseUrl + path, {
        method, headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
      const transient = res.status >= 500 || (res.status === 409 && data && data.error === 'idempotency_in_progress');
      return { status: res.status, data, transient };
    } catch (err) {
      return { status: 0, data: null, transient: true, error: err.message };
    }
  }
}

function describe(r) {
  if (r.status === 0) return `network: ${r.error}`;
  return `HTTP ${r.status} ${(r.data && r.data.error) || ''}`.trim();
}

function validateCreate(body) {
  const { customerId, items, payment } = body;
  if (typeof customerId !== 'string' || !customerId) throw new HttpError(400, 'bad_request', 'customerId is required');
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new HttpError(400, 'bad_request', 'items must be a non-empty array (max 50)');
  }
  const seen = new Set();
  const clean = items.map((it) => {
    if (!it || typeof it.sku !== 'string' || !it.sku) throw new HttpError(400, 'bad_request', 'item.sku is required');
    if (!Number.isSafeInteger(it.quantity) || it.quantity <= 0) {
      throw new HttpError(400, 'bad_request', 'item.quantity must be a positive integer');
    }
    if (seen.has(it.sku)) throw new HttpError(400, 'bad_request', `duplicate sku ${it.sku}`);
    seen.add(it.sku);
    return { sku: it.sku, quantity: it.quantity };
  });
  if (!payment || typeof payment.token !== 'string') throw new HttpError(400, 'bad_request', 'payment.token is required');
  return { customerId, items: clean, method: { type: payment.type || 'card', token: payment.token } };
}

/** Bản đơn hàng trả cho client: ẩn token thanh toán và thông tin nội bộ. */
function publicOrder(o) {
  if (!o) return null;
  const { orderId, customerId, state, failureReason, items, totalAmount, currency, reservation,
    lastError, history, createdAt, updatedAt } = o;
  return {
    orderId, customerId, state, failureReason, items, totalAmount, currency, reservation,
    payment: { type: o.payment.method.type, paymentId: o.payment.paymentId, status: o.payment.status },
    lastError, history, createdAt, updatedAt,
  };
}

class OrderOrchestrator {
  constructor({
    store,
    downstream,
    instanceId = 'order',
    reservationTtlSeconds = 30,
    paymentSafetyMarginMs = 1000, // còn ít hơn ngần này trước expiresAt thì không thanh toán nữa
    attempts = 3, // số lần thử ngay trong 1 bước khi lỗi tạm thời (cùng Idempotency-Key)
    retryDelayMs = 200,
    leaseMs = 15000,
    logger = console,
  }) {
    Object.assign(this, {
      store, downstream, instanceId, reservationTtlSeconds, paymentSafetyMarginMs, attempts, retryDelayMs,
      leaseMs, logger,
    });
    this._timer = null;
    this._reconciling = false;
  }

  async create(body, clientKey) {
    const input = validateCreate(body);
    const now = new Date().toISOString();
    const order = {
      orderId: newId('ord'),
      clientKey: clientKey || null,
      customerId: input.customerId,
      state: 'CREATED',
      failureReason: null,
      items: input.items,
      totalAmount: null,
      currency: null,
      reservation: null,
      payment: { method: input.method, paymentId: null, status: null },
      lastError: null,
      history: [{ at: now, state: 'CREATED' }],
      createdAt: now,
      updatedAt: now,
    };
    const { order: saved, created } = await this.store.create(order, this.instanceId, this.leaseMs);
    if (!created) return { order: saved, replayed: true };
    return { order: await this.drive(saved), replayed: false };
  }

  get(orderId) {
    return this.store.get(orderId);
  }

  /** Chạy máy trạng thái tới khi kết thúc hoặc phải chờ (lỗi tạm thời). Bản sao phải đang giữ lease. */
  async drive(order) {
    let cur = order;
    try {
      while (!TERMINAL.has(cur.state)) {
        const { next, wait } = await this.step(cur);
        if (!(await this.store.save(next, this.instanceId, this.leaseMs))) {
          this.logger.warn(`[${this.instanceId}] lost lease on ${cur.orderId}, stop driving`);
          return (await this.store.get(cur.orderId)) || next;
        }
        cur = next;
        if (wait) {
          this.logger.warn(`[${this.instanceId}] ${cur.orderId} waiting in ${cur.state}: ${cur.lastError}`);
          break;
        }
      }
    } finally {
      await this.store.release(cur.orderId, this.instanceId);
    }
    return cur;
  }

  async step(o) {
    switch (o.state) {
      case 'CREATED': return this.stepPrice(o);
      case 'PRICED': return this.stepReserve(o);
      case 'RESERVED': return this.stepCheckReservation(o);
      case 'PAYMENT_PENDING': return this.stepPay(o);
      case 'PAID': return this.stepConfirm(o);
      case 'REFUND_PENDING': return this.stepRefund(o);
      default: throw new Error(`unknown state ${o.state}`);
    }
  }

  // ---- Các bước ----------------------------------------------------------------------------

  async stepPrice(o) {
    const items = [];
    let currency = null;
    for (const it of o.items) {
      const r = await this.retry(() => this.downstream.call('GET', `/pricing/prices/${encodeURIComponent(it.sku)}`));
      if (r.transient) return wait(o, `pricing: ${describe(r)}`);
      if (r.status === 404) return done(o, 'FAILED', { failureReason: 'unknown_product' }, it.sku);
      if (r.status !== 200 || !Number.isSafeInteger(r.data.unitPrice)) {
        return done(o, 'FAILED', { failureReason: 'pricing_error' }, describe(r));
      }
      if (currency && r.data.currency !== currency) {
        return done(o, 'FAILED', { failureReason: 'mixed_currency' });
      }
      currency = r.data.currency;
      items.push({ ...it, unitPrice: r.data.unitPrice });
    }
    const totalAmount = items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
    return done(o, 'PRICED', { items, totalAmount, currency });
  }

  async stepReserve(o) {
    const r = await this.retry(() => this.downstream.call('POST', '/inventory/reservations', {
      key: `${o.orderId}:reserve`,
      body: {
        orderId: o.orderId,
        items: o.items.map(({ sku, quantity }) => ({ sku, quantity })),
        ttlSeconds: this.reservationTtlSeconds,
      },
    }));
    if (r.transient) return wait(o, `reserve: ${describe(r)}`);
    if (r.status === 409 && r.data && r.data.error === 'out_of_stock') {
      return done(o, 'FAILED', { failureReason: 'out_of_stock' }, r.data.sku);
    }
    if ((r.status !== 201 && r.status !== 200) || !r.data.reservationId) {
      return done(o, 'FAILED', { failureReason: 'inventory_error' }, describe(r));
    }
    return done(o, 'RESERVED', {
      reservation: { reservationId: r.data.reservationId, expiresAt: r.data.expiresAt },
    });
  }

  /** Không thanh toán nếu giữ hàng sắp/đã hết hạn: tránh tính tiền rồi phải hoàn. */
  async stepCheckReservation(o) {
    const left = Date.parse(o.reservation.expiresAt) - Date.now();
    if (!(left > this.paymentSafetyMarginMs)) {
      await this.releaseReservation(o);
      return done(o, 'FAILED', { failureReason: 'reservation_expired' }, 'before payment');
    }
    return done(o, 'PAYMENT_PENDING');
  }

  async stepPay(o) {
    const r = await this.retry(() => this.downstream.call('POST', '/payments', {
      key: `${o.orderId}:pay`,
      body: { orderId: o.orderId, amount: o.totalAmount, currency: o.currency, method: o.payment.method },
    }));
    // Không rõ kết quả: GIỮ NGUYÊN PAYMENT_PENDING. Lần sau gửi lại cùng khóa -> Payment trả kết quả cũ.
    if (r.transient) return wait(o, `payment outcome unknown: ${describe(r)}`);
    if (r.status === 201 || r.status === 200) {
      return done(o, 'PAID', { payment: { ...o.payment, paymentId: r.data.paymentId, status: r.data.status } });
    }
    if (r.status === 402) {
      await this.releaseReservation(o);
      const p = (r.data && r.data.payment) || {};
      return done(o, 'FAILED', {
        failureReason: 'payment_declined',
        payment: { ...o.payment, paymentId: p.paymentId || null, status: 'FAILED' },
      }, p.failureCode);
    }
    await this.releaseReservation(o);
    return done(o, 'FAILED', { failureReason: 'payment_error' }, describe(r));
  }

  async stepConfirm(o) {
    const rid = encodeURIComponent(o.reservation.reservationId);
    const r = await this.retry(() => this.downstream.call('POST', `/inventory/reservations/${rid}/confirm`, {
      key: `${o.orderId}:confirm`, body: { orderId: o.orderId },
    }));
    if (r.transient) return wait(o, `confirm: ${describe(r)}`);
    if (r.status === 200 || r.status === 201) return done(o, 'COMPLETED');
    // Đã thanh toán nhưng không xác nhận được hàng -> bước bù: hoàn tiền.
    const reason = (r.data && r.data.error) || 'inventory_error';
    return done(o, 'REFUND_PENDING', { failureReason: reason }, describe(r));
  }

  async stepRefund(o) {
    const pid = encodeURIComponent(o.payment.paymentId);
    const r = await this.retry(() => this.downstream.call('POST', `/payments/${pid}/refund`, {
      key: `${o.orderId}:refund`,
    }));
    if (r.status === 200) return done(o, 'REFUNDED', { payment: { ...o.payment, status: 'REFUNDED' } });
    // Lỗi tạm thời hoặc bất thường: giữ REFUND_PENDING để đối soát thử lại / người vận hành xem.
    return wait(o, `refund: ${describe(r)}`);
  }

  async releaseReservation(o) {
    if (!o.reservation) return;
    const rid = encodeURIComponent(o.reservation.reservationId);
    const r = await this.downstream.call('POST', `/inventory/reservations/${rid}/release`, {
      key: `${o.orderId}:release`, body: { orderId: o.orderId },
    });
    // Không giải phóng được cũng không sao: giữ hàng là soft-state, tự hết hạn theo TTL.
    if (r.status !== 200) this.logger.warn(`[${this.instanceId}] release ${rid} failed: ${describe(r)}`);
  }

  async retry(fn) {
    let r;
    for (let i = 1; i <= this.attempts; i++) {
      r = await fn();
      if (!r.transient) return r;
      if (i < this.attempts) await sleep(this.retryDelayMs * i);
    }
    return r;
  }

  // ---- Bộ đối soát: tiếp tục các đơn còn dở ----------------------------------------------------

  async reconcileOnce({ minAgeMs = 0, limit = 20 } = {}) {
    const pending = await this.store.claimStale(this.instanceId, this.leaseMs, minAgeMs, limit);
    const out = [];
    for (const o of pending) {
      this.logger.log(`[${this.instanceId}] reconcile ${o.orderId} from ${o.state}`);
      out.push(await this.drive(o));
    }
    return out;
  }

  startReconciler({ intervalMs = 5000, minAgeMs = 3000 } = {}) {
    this._timer = setInterval(async () => {
      if (this._reconciling) return;
      this._reconciling = true;
      try {
        await this.reconcileOnce({ minAgeMs });
      } catch (err) {
        this.logger.warn(`[${this.instanceId}] reconcile error: ${err.message}`);
      } finally {
        this._reconciling = false;
      }
    }, intervalMs);
    this._timer.unref();
  }

  stopReconciler() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}

function done(o, state, patch = {}, note) {
  const at = new Date().toISOString();
  const entry = note ? { at, state, note: String(note) } : { at, state };
  return { next: { ...o, ...patch, state, lastError: null, updatedAt: at, history: [...o.history, entry] }, wait: false };
}

function wait(o, lastError) {
  return { next: { ...o, lastError, updatedAt: new Date().toISOString() }, wait: true };
}

module.exports = { OrderOrchestrator, Downstream, publicOrder, TERMINAL };
