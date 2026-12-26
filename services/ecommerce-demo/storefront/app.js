const $ = (id) => document.getElementById(id);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function formatMoney(amount, currency = 'VND') {
  const num = Number(amount || 0);
  if (currency === 'VND') return num.toLocaleString('vi-VN') + ' ₫';
  return `${num.toLocaleString('vi-VN')} ${currency}`;
}

function randomKey(prefix = 'web') {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const PRODUCT_ART = {
  P1: {
    bg: 'linear-gradient(135deg, #dbeafe, #e0e7ff)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#1d4ed8" stroke-width="2.5"><rect x="6" y="18" width="52" height="28" rx="6" fill="#fff"/><path d="M14 26h4m6 0h4m6 0h4m6 0h4M14 33h4m6 0h4m6 0h4m6 0h4M18 40h28"/></svg>',
  },
  P2: {
    bg: 'linear-gradient(135deg, #fce7f3, #ede9fe)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#7c3aed" stroke-width="2.5"><rect x="20" y="10" width="24" height="44" rx="12" fill="#fff"/><path d="M32 10v16M20 26h24"/></svg>',
  },
  P3: {
    bg: 'linear-gradient(135deg, #ccfbf1, #dbeafe)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#0f766e" stroke-width="2.5"><rect x="8" y="12" width="48" height="32" rx="4" fill="#fff"/><path d="M24 52h16M32 44v8"/></svg>',
  },
  P4: {
    bg: 'linear-gradient(135deg, #fef3c7, #ffedd5)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#c2410c" stroke-width="2.5"><rect x="10" y="24" width="44" height="18" rx="5" fill="#fff"/><path d="M18 33h6m8 0h6m8 0h2M24 24v-8h16v8"/></svg>',
  },
  P_LAST: {
    bg: 'linear-gradient(135deg, #fee2e2, #fef3c7)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#dc2626" stroke-width="2.5"><rect x="8" y="18" width="48" height="28" rx="5" fill="#fff"/><circle cx="24" cy="32" r="7"/><circle cx="42" cy="32" r="7"/><path d="M14 18v-5m10 5v-5"/></svg>',
  },
  DEFAULT: {
    bg: 'linear-gradient(135deg, #f1f5f9, #e2e8f0)',
    svg: '<svg viewBox="0 0 64 64" fill="none" stroke="#334155" stroke-width="2.5"><path d="M12 22 32 12l20 10v20L32 52 12 42Z" fill="#fff"/><path d="M12 22l20 10 20-10M32 32v20"/></svg>',
  },
};

const state = {
  monitorUrl: 'http://127.0.0.1:4201',
  products: [],
  filter: 'all',
  search: '',
  cart: new Map(), // sku -> quantity
  serverQuote: null,
  activeHolds: [], // { reservationId, orderId, items, expiresAt, ttlSeconds, status, servedBy, replaySpec }
  sessionOrders: [], // { orderId, state, totalAmount, currency, failureReason, uncertain, idempotencyKey, payload, ledger }
  allReservations: [],
};

let toastTimer = null;
function showToast(title, detail, kind = 'ok', flowId = null) {
  $('toast-title').textContent = title;
  $('toast-detail').textContent = detail || '';
  $('toast-icon').className = 'toast-dot' + (kind === 'error' ? ' error' : kind === 'warn' ? ' warn' : '');
  const link = $('toast-monitor-link');
  link.href = flowId ? `${state.monitorUrl}/?flow=${encodeURIComponent(flowId)}` : state.monitorUrl;
  $('toast-bar').hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $('toast-bar').hidden = true;
  }, 7500);
}

async function callApi(path, options = {}) {
  const res = await fetch(path, options);
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return {
    ok: res.ok,
    status: res.status,
    data,
    servedBy: res.headers.get('x-served-by'),
    replayed: res.headers.get('idempotent-replayed') === 'true' || data?.replayed === true,
    flowId: res.headers.get('x-flow-id'),
  };
}

async function loadConfig() {
  const res = await callApi('/api/config');
  if (res.ok && res.data.monitorPublicUrl) {
    state.monitorUrl = res.data.monitorPublicUrl;
    for (const id of ['open-monitor-top', 'open-monitor-seller', 'toast-monitor-link']) {
      if ($(id)) $(id).href = state.monitorUrl;
    }
  }
}

async function loadCatalog(silent = false) {
  const res = await callApi(`/api/catalog${silent ? '?silent=1' : ''}`);
  if (!res.ok) {
    if (!silent) showToast('Không đọc được danh mục', 'Kiểm tra API Gateway (:8080) và các bản sao Pricing/Inventory.', 'error', res.flowId);
    return;
  }
  state.products = res.data.products || [];
  renderFlashBanner();
  renderProducts();
  renderCart();
  if (!$('view-seller').hidden) renderSellerProducts();
  if (!silent) {
    showToast(
      'Đã đồng bộ Giá & Tồn kho qua Gateway',
      `Pricing: ${res.data.pricingServedBy || '—'} · Inventory: ${res.data.inventoryServedBy || '—'}`,
      'ok',
      res.flowId
    );
  }
}

function getFlashProduct() {
  const select = $('flash-sku');
  const current = select.value;
  const preferred =
    state.products.find((p) => p.sku === current) ||
    state.products.find((p) => p.sku === 'P_LAST') ||
    state.products[0];
  return preferred || null;
}

function renderFlashBanner() {
  const select = $('flash-sku');
  const prev = select.value;
  const skus = state.products.map((p) => p.sku);
  if (select.options.length !== skus.length || [...select.options].some((o, i) => o.value !== skus[i])) {
    select.replaceChildren(
      ...state.products.map((p) => new Option(`${p.sku} — ${p.name} (Khả dụng: ${p.availableStock})`, p.sku))
    );
    if (skus.includes(prev)) select.value = prev;
    else if (skus.includes('P_LAST')) select.value = 'P_LAST';
  } else {
    for (const opt of select.options) {
      const p = state.products.find((x) => x.sku === opt.value);
      if (p) opt.textContent = `${p.sku} — ${p.name} (Khả dụng: ${p.availableStock})`;
    }
  }

  const item = getFlashProduct();
  if (!item) return;
  $('flash-product-name').textContent = `${item.name} (${item.sku})`;
  $('flash-price').textContent = formatMoney(item.unitPrice, item.currency);
  $('flash-available').textContent = String(item.availableStock);
  $('flash-reserved').textContent = String(item.reservedStock);
  $('flash-sold').textContent = String(item.soldStock);
}

function renderProducts() {
  const grid = $('product-grid');
  const q = state.search.trim().toLowerCase();
  const list = state.products.filter((p) => {
    if (q && !p.sku.toLowerCase().includes(q) && !p.name.toLowerCase().includes(q)) return false;
    if (state.filter === 'available') return p.availableStock > 0;
    if (state.filter === 'low') return p.availableStock > 0 && p.availableStock <= 3;
    if (state.filter === 'reserved') return p.reservedStock > 0;
    return true;
  });

  if (!list.length) {
    grid.replaceChildren(el('p', 'Không có sản phẩm phù hợp với bộ lọc hiện tại.', 'muted'));
    return;
  }

  const cards = list.map((p) => {
    const card = el('article', null, 'product-card');
    const visual = el('div', null, 'product-visual');
    const art = PRODUCT_ART[p.sku] || PRODUCT_ART.DEFAULT;
    visual.style.background = art.bg;
    visual.innerHTML = art.svg;
    visual.append(el('span', p.sku, 'sku-pill'));

    const pillClass = p.availableStock <= 0 ? 'out' : p.availableStock <= 3 ? 'low' : 'ok';
    const pillText = p.availableStock <= 0 ? 'Tạm hết hàng' : p.availableStock <= 3 ? `Sắp hết · Còn ${p.availableStock}` : `Còn ${p.availableStock} SP`;
    visual.append(el('span', pillText, `stock-pill ${pillClass}`));

    const body = el('div', null, 'product-body');
    body.append(
      el('h3', p.name, 'product-title'),
      el('div', formatMoney(p.unitPrice, p.currency), 'product-price')
    );

    const metrics = el('div', null, 'stock-metrics');
    for (const [label, val] of [
      ['Khả dụng', p.availableStock],
      ['Đang giữ TTL', p.reservedStock],
      ['Đã bán', p.soldStock],
    ]) {
      const col = el('div');
      col.append(el('span', label), el('b', val));
      metrics.append(col);
    }
    body.append(metrics);

    const actions = el('div', null, 'product-actions');
    const addBtn = el('button', '🛒 Thêm vào giỏ', 'primary-btn');
    addBtn.type = 'button';
    addBtn.disabled = p.availableStock <= 0;
    addBtn.onclick = () => addToCart(p.sku, 1);

    const holdBtn = el('button', '⏳ Giữ chỗ TTL', 'secondary-btn');
    holdBtn.type = 'button';
    holdBtn.disabled = p.availableStock <= 0;
    holdBtn.onclick = () => quickReserveSingle(p.sku);

    actions.append(addBtn, holdBtn);
    body.append(actions);
    card.append(visual, body);
    return card;
  });

  grid.replaceChildren(...cards);
}

function addToCart(sku, delta = 1) {
  const product = state.products.find((p) => p.sku === sku);
  const current = state.cart.get(sku) || 0;
  const next = current + delta;
  if (next <= 0) state.cart.delete(sku);
  else state.cart.set(sku, next);
  state.serverQuote = null;
  renderCart();
  if (delta > 0 && product) {
    showToast(`Đã thêm ${product.name}`, 'Mở Giỏ hàng để Báo giá Server, Giữ chỗ TTL hoặc Thanh toán.', 'ok');
  }
}

function renderCart() {
  let totalItems = 0;
  let localSum = 0;
  const rows = [];

  for (const [sku, qty] of state.cart.entries()) {
    const p = state.products.find((x) => x.sku === sku) || { sku, name: sku, unitPrice: 0, currency: 'VND' };
    totalItems += qty;
    localSum += (p.unitPrice || 0) * qty;

    const line = el('div', null, 'cart-line');
    const info = el('div');
    info.append(
      el('strong', `${p.name} (${sku})`),
      el('div', `${formatMoney(p.unitPrice, p.currency)} × ${qty}`, 'muted')
    );
    const controls = el('div', null, 'qty-controls');
    const minus = el('button', '−');
    minus.type = 'button';
    minus.onclick = () => addToCart(sku, -1);
    const count = el('strong', String(qty));
    const plus = el('button', '+');
    plus.type = 'button';
    plus.onclick = () => addToCart(sku, 1);
    controls.append(minus, count, plus);
    line.append(info, controls);
    rows.push(line);
  }

  $('cart-count').textContent = String(totalItems);
  $('cart-local-total').textContent = formatMoney(localSum);
  $('cart-server-total').textContent = state.serverQuote
    ? formatMoney(state.serverQuote.totalAmount, state.serverQuote.currency)
    : 'Chưa gọi';
  $('quote-replica-note').textContent = state.serverQuote
    ? `Phản hồi chính thức từ bản sao ${state.serverQuote.servedBy || 'pricing-service'}`
    : 'Bấm nút dưới để gửi POST /pricing/quote qua API Gateway.';

  if (!rows.length) {
    $('cart-items').replaceChildren(el('p', 'Giỏ hàng đang trống. Hãy chọn sản phẩm trên sàn!', 'muted'));
  } else {
    $('cart-items').replaceChildren(...rows);
  }

  const empty = totalItems === 0;
  $('btn-quote-cart').disabled = empty;
  $('btn-hold-cart').disabled = empty;
  $('btn-checkout-order').disabled = empty;
}

function toggleCart(open) {
  $('cart-backdrop').hidden = !open;
  $('cart-drawer').hidden = !open;
}

async function quoteCartOnServer() {
  if (!state.cart.size) return;
  const items = [...state.cart.entries()].map(([productId, quantity]) => ({ productId, quantity }));
  const res = await callApi('/api/pricing/quote', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    showToast('Báo giá thất bại', res.data.message || res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
    return;
  }
  state.serverQuote = {
    totalAmount: res.data.totalAmount,
    currency: res.data.currency || 'VND',
    servedBy: res.servedBy || res.data.instanceId,
  };
  renderCart();
  showToast(
    `Báo giá Server: ${formatMoney(res.data.totalAmount, res.data.currency)}`,
    `Xử lý bởi ${state.serverQuote.servedBy} (Pricing 5-Layer)`,
    'ok',
    res.flowId
  );
}

function registerActiveHold(hold) {
  const existingIdx = state.activeHolds.findIndex((h) => h.reservationId === hold.reservationId);
  if (existingIdx >= 0) state.activeHolds[existingIdx] = { ...state.activeHolds[existingIdx], ...hold };
  else state.activeHolds.unshift(hold);
  renderActiveHolds();
}

async function quickReserveSingle(sku) {
  const ttlSeconds = Number($('quick-ttl').value || 30);
  const idempotencyKey = randomKey('hold1');
  const orderId = `ord_hold_${Date.now().toString(36)}`;
  const payload = { orderId, productId: sku, quantity: 1, ttlSeconds };

  const res = await callApi('/api/inventory/reserve', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify(payload),
  });
  await loadCatalog(true);

  if (!res.ok) {
    showToast('Không thể giữ chỗ sản phẩm', `${res.data.error || res.status}: ${res.data.message || ''}`, 'error', res.flowId);
    return;
  }

  const expiresAt = typeof res.data.expiresAt === 'number' ? res.data.expiresAt : Date.parse(res.data.expiresAt);
  registerActiveHold({
    reservationId: res.data.reservationId,
    orderId,
    items: [{ sku, quantity: 1 }],
    ttlSeconds,
    expiresAt,
    createdAt: Date.now(),
    status: 'ACTIVE',
    servedBy: res.servedBy || res.data.instanceId,
    replaySpec: { endpoint: '/api/inventory/reserve', idempotencyKey, payload },
  });
  showToast(
    `Đã khóa tạm 1 × ${sku} trong ${ttlSeconds}s`,
    `Mã ${res.data.reservationId} · Bản sao ${res.servedBy || res.data.instanceId}`,
    'ok',
    res.flowId
  );
}

async function holdWholeCart() {
  if (!state.cart.size) return;
  const ttlSeconds = Number($('quick-ttl').value || 30);
  const idempotencyKey = randomKey('cart_hold');
  const orderId = `ord_cart_${Date.now().toString(36)}`;
  const items = [...state.cart.entries()].map(([sku, quantity]) => ({ sku, quantity }));
  const payload = { orderId, items, ttlSeconds };

  const res = await callApi('/api/inventory/reservations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify(payload),
  });
  await loadCatalog(true);

  if (!res.ok) {
    showToast('Giữ giỏ hàng bị từ chối', `${res.data.error || res.status}: ${res.data.message || ''}`, 'error', res.flowId);
    return;
  }

  const expiresAt = typeof res.data.expiresAt === 'number' ? res.data.expiresAt : Date.parse(res.data.expiresAt);
  registerActiveHold({
    reservationId: res.data.reservationId,
    orderId,
    items,
    ttlSeconds,
    expiresAt,
    createdAt: Date.now(),
    status: 'ACTIVE',
    servedBy: res.servedBy || res.data.instanceId,
    replaySpec: { endpoint: '/api/inventory/reservations', idempotencyKey, payload },
  });
  state.cart.clear();
  state.serverQuote = null;
  renderCart();
  toggleCart(false);
  showToast(
    `Đã giữ cả giỏ hàng (${res.data.reservationId})`,
    `TTL ${ttlSeconds}s · Bản sao ${res.servedBy || res.data.instanceId}`,
    'ok',
    res.flowId
  );
}

async function replayHold(hold) {
  if (!hold.replaySpec) return;
  const { endpoint, idempotencyKey, payload } = hold.replaySpec;
  const res = await callApi(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify(payload),
  });
  await loadCatalog(true);
  if (res.ok) {
    showToast(
      res.replayed ? 'Idempotent Replay thành công (HTTP 200)' : 'Đã gửi lại yêu cầu giữ hàng',
      `Trả lại đúng phiếu ${hold.reservationId} · Kho KHÔNG bị trừ/khóa lần 2 (${res.servedBy || 'inventory'})`,
      'ok',
      res.flowId
    );
  } else {
    showToast('Gửi lại khóa gặp lỗi', res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
  }
}

async function actOnReservation(reservationId, action) {
  const res = await callApi(`/api/inventory/reservations/${encodeURIComponent(reservationId)}/${action}`, {
    method: 'POST',
  });
  await loadCatalog(true);
  if (!$('view-seller').hidden) await loadSellerReservations(true);

  const target = state.activeHolds.find((h) => h.reservationId === reservationId);
  if (!res.ok) {
    if (target && res.data.error === 'reservation_expired') target.status = 'EXPIRED';
    renderActiveHolds();
    showToast(
      `${action === 'confirm' ? 'Xác nhận' : 'Hủy giữ'} bị từ chối (${res.status})`,
      res.data.error || res.data.message || '',
      'error',
      res.flowId
    );
    return;
  }

  if (target) {
    target.status = res.data.status || (action === 'confirm' ? 'CONFIRMED' : 'RELEASED');
    target.servedBy = res.servedBy || res.data.instanceId || target.servedBy;
    renderActiveHolds();
  }
  showToast(
    action === 'confirm' ? `Đã xác nhận mua (${reservationId})` : `Đã nhả hàng về kho (${reservationId})`,
    `Phục vụ bởi bản sao ${res.servedBy || res.data.instanceId}`,
    'ok',
    res.flowId
  );
}

function renderActiveHolds() {
  const section = $('active-holds-section');
  const container = $('active-holds-list');
  if (!state.activeHolds.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  const now = Date.now();

  const nodes = state.activeHolds.slice(0, 6).map((h) => {
    const remainingMs = Math.max(0, (h.expiresAt || 0) - now);
    const isActive = (h.status === 'ACTIVE' || h.status === 'RESERVED') && remainingMs > 0;
    const effectiveStatus = (h.status === 'ACTIVE' || h.status === 'RESERVED') && remainingMs === 0 ? 'EXPIRED' : h.status;

    const card = el(
      'div',
      null,
      'hold-card' + (effectiveStatus === 'EXPIRED' ? ' expired' : effectiveStatus === 'CONFIRMED' ? ' confirmed' : '')
    );

    const top = el('div', null, 'hold-top');
    top.append(
      el('strong', `${h.reservationId}`),
      el(
        'span',
        effectiveStatus === 'CONFIRMED'
          ? 'ĐÃ XÁC NHẬN MUA'
          : effectiveStatus === 'RELEASED'
          ? 'ĐÃ HỦY GIỮ'
          : effectiveStatus === 'EXPIRED'
          ? 'HẾT HẠN TTL · ĐÃ TỰ NHẢ KHO'
          : `Còn ${(remainingMs / 1000).toFixed(1)}s`,
        'badge ' + (effectiveStatus === 'CONFIRMED' ? 'good' : effectiveStatus === 'EXPIRED' ? 'bad' : 'warn')
      )
    );
    card.append(top);

    const summaryText = h.items.map((i) => `${i.sku} × ${i.quantity}`).join(', ');
    card.append(el('div', `Sản phẩm: ${summaryText} · Bản sao: ${h.servedBy || 'inventory'}`, 'muted'));

    if (isActive) {
      const pct = Math.min(100, Math.max(0, (remainingMs / ((h.ttlSeconds || 30) * 1000)) * 100));
      const track = el('div', null, 'ttl-bar-track');
      const fill = el('div', null, 'ttl-bar-fill' + (remainingMs < 7000 ? ' urgent' : ''));
      fill.style.width = `${pct}%`;
      track.append(fill);
      card.append(track);
    }

    const actions = el('div', null, 'hold-actions');
    if (isActive) {
      const confirmBtn = el('button', '✅ Xác nhận mua', 'primary-btn');
      confirmBtn.type = 'button';
      confirmBtn.onclick = () => actOnReservation(h.reservationId, 'confirm');

      const releaseBtn = el('button', '↩️ Nhả hàng', 'ghost-btn');
      releaseBtn.type = 'button';
      releaseBtn.onclick = () => actOnReservation(h.reservationId, 'release');
      actions.append(confirmBtn, releaseBtn);
    }

    if (h.replaySpec) {
      const replayBtn = el('button', '🔁 Gửi lại cùng khóa', 'secondary-btn');
      replayBtn.type = 'button';
      replayBtn.onclick = () => replayHold(h);
      actions.append(replayBtn);
    }

    if (actions.childElementCount > 0) card.append(actions);
    return card;
  });

  container.replaceChildren(...nodes);
}

// Tick TTL countdown smoothly and auto-sync catalog once when an active hold crosses expiry
let syncedExpiredIds = new Set();
setInterval(() => {
  if (!state.activeHolds.length) return;
  const now = Date.now();
  let newlyExpired = false;
  for (const h of state.activeHolds) {
    if ((h.status === 'ACTIVE' || h.status === 'RESERVED') && h.expiresAt <= now && !syncedExpiredIds.has(h.reservationId)) {
      syncedExpiredIds.add(h.reservationId);
      newlyExpired = true;
    }
  }
  renderActiveHolds();
  if (newlyExpired) {
    setTimeout(() => loadCatalog(true), 350);
  }
}, 200);

// Flash Sale Concurrency Race
async function prepareLastStock() {
  const item = getFlashProduct();
  if (!item) return;
  const desiredTotal = (item.reservedStock || 0) + 1;
  const res = await callApi(`/api/inventory/stock/${encodeURIComponent(item.sku)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: item.name, totalStock: desiredTotal }),
  });
  await loadCatalog(true);
  if (res.ok) {
    $('race-result').hidden = true;
    showToast(
      `Đã đặt ${item.sku} về đúng 1 sản phẩm khả dụng`,
      `Tổng tồn = ${desiredTotal} · Sẵn sàng bấm tranh mua đồng thời!`,
      'ok',
      res.flowId
    );
  } else {
    showToast('Không thể đặt tồn kho', res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
  }
}

async function runConcurrencyRace() {
  const item = getFlashProduct();
  if (!item) return;
  const ttlSeconds = Number($('quick-ttl').value || 20);
  $('btn-run-race').disabled = true;
  try {
    const res = await callApi('/api/demo/race', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sku: item.sku, quantity: 1, ttlSeconds }),
    });
    await loadCatalog(true);
    if (!res.ok) {
      showToast('Mô phỏng tranh mua lỗi', res.data.error || `HTTP ${res.status}`, 'error');
      return;
    }

    const box = $('race-result');
    box.hidden = false;
    const cards = (res.data.results || []).map((r) => {
      const c = el('div', null, `race-card ${r.won ? 'won' : 'lost'}`);
      c.append(
        el('strong', `${r.actor}: ${r.won ? '✅ GIỮ ĐƯỢC HÀNG (201)' : '❌ HẾT HÀNG (409)'}`),
        el('div', `Bản sao: ${r.servedBy || '—'} · ${r.won ? r.reservationId : r.error}`)
      );
      if (r.won && r.reservationId) {
        const exp = typeof r.expiresAt === 'number' ? r.expiresAt : Date.parse(r.expiresAt);
        registerActiveHold({
          reservationId: r.reservationId,
          orderId: r.data?.orderId || 'ord_race',
          items: [{ sku: item.sku, quantity: 1 }],
          ttlSeconds,
          expiresAt: exp,
          status: 'ACTIVE',
          servedBy: r.servedBy,
        });
      }
      return c;
    });
    box.replaceChildren(...cards);
    const winner = (res.data.results || []).find((r) => r.won);
    showToast(
      `Kết quả tranh mua ${item.sku}: ${winner ? winner.actor + ' thắng' : 'Cả 2 hết hàng'}`,
      'Xem 2 luồng song song tranh khóa FileStore trên Web 2!',
      'ok',
      winner?.flowId
    );
  } finally {
    $('btn-run-race').disabled = false;
  }
}

// Full Order Saga Checkout
async function submitOrderCheckout(existingEntry = null) {
  let payload;
  let idempotencyKey;
  let dropFirst = false;

  if (existingEntry) {
    payload = existingEntry.payload;
    idempotencyKey = existingEntry.idempotencyKey;
  } else {
    if (!state.cart.size) return;
    const scenario = $('checkout-scenario').value;
    const token =
      scenario === 'declined'
        ? 'tok_declined'
        : scenario === 'lost_response'
        ? 'tok_lost_response'
        : 'tok_ok';
    dropFirst = scenario === 'lost_client';
    idempotencyKey = randomKey('order');
    payload = {
      customerId: $('checkout-customer').value.trim() || 'c1',
      items: [...state.cart.entries()].map(([sku, quantity]) => ({ sku, quantity })),
      payment: { type: 'card', token },
    };
  }

  const headers = {
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
  };
  if (dropFirst) headers['x-demo-drop-response'] = '1';

  const res = await callApi('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  await loadCatalog(true);

  if (res.status === 502 && res.data.error === 'demo_response_lost') {
    const entry = {
      orderId: null,
      state: 'CHƯA RÕ KẾT QUẢ (Rớt mạng 502)',
      uncertain: true,
      idempotencyKey,
      payload,
      totalAmount: null,
      currency: 'VND',
    };
    state.sessionOrders.unshift(entry);
    state.cart.clear();
    renderCart();
    toggleCart(false);
    renderOrders();
    showToast(
      'Mất phản hồi mạng tại Client (502 mô phỏng)',
      'Đơn có thể đã được xử lý ở Server — bấm "Gửi lại cùng khóa" để kiểm chứng chống thu tiền lặp!',
      'warn',
      res.flowId
    );
    return;
  }

  if (!res.ok) {
    showToast(
      'Không tạo được đơn qua Order Service',
      `${res.data.error || 'HTTP ' + res.status} (Lưu ý: Order/Payment Java cần chạy qua Docker Compose)`,
      'error',
      res.flowId
    );
    return;
  }

  const ord = res.data;
  let ledger = null;
  if (ord.orderId) {
    const lRes = await callApi(`/api/payments/_ledger?orderId=${encodeURIComponent(ord.orderId)}`);
    if (lRes.ok) ledger = lRes.data;
  }

  if (existingEntry) {
    Object.assign(existingEntry, {
      orderId: ord.orderId,
      state: ord.state,
      failureReason: ord.failureReason,
      totalAmount: ord.totalAmount,
      currency: ord.currency,
      uncertain: false,
      replayed: res.replayed,
      ledger,
    });
  } else {
    state.sessionOrders.unshift({
      orderId: ord.orderId,
      state: ord.state,
      failureReason: ord.failureReason,
      totalAmount: ord.totalAmount,
      currency: ord.currency,
      uncertain: false,
      replayed: res.replayed,
      idempotencyKey,
      payload,
      ledger,
    });
    state.cart.clear();
    state.serverQuote = null;
    renderCart();
    toggleCart(false);
  }

  renderOrders();
  showToast(
    res.replayed ? `Trả lại đơn cũ ${ord.orderId} (Idempotent Replay)` : `Đơn hàng ${ord.orderId}: ${ord.state}`,
    ledger ? `Sổ cái Payment: Thu tiền ${ledger.charges} lần · Hoàn tiền ${ledger.refunds} lần` : `Phục vụ bởi ${res.servedBy || 'order-service'}`,
    ord.state === 'COMPLETED' ? 'ok' : 'warn',
    res.flowId
  );
}

function renderOrders() {
  const section = $('orders-section');
  const list = $('orders-list');
  if (!state.sessionOrders.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;

  const nodes = state.sessionOrders.map((o) => {
    const row = el('div', null, 'order-item');
    const left = el('div');
    const badgeClass = o.state === 'COMPLETED' ? 'good' : o.uncertain ? 'warn' : 'bad';
    const head = el('div', null, 'row-gap');
    head.append(
      el('strong', o.orderId || 'Đơn chưa rõ mã (Mất kết nối)'),
      el('span', o.state + (o.failureReason ? ` · ${o.failureReason}` : ''), `badge ${badgeClass}`)
    );
    if (o.replayed) head.append(el('span', 'Idempotent-Replayed', 'badge good'));
    left.append(head);

    const details = [
      o.totalAmount != null ? `Tổng: ${formatMoney(o.totalAmount, o.currency)}` : null,
      o.ledger ? `Sổ cái: ${o.ledger.charges} lần thu / ${o.ledger.refunds} lần hoàn` : null,
    ].filter(Boolean).join(' · ');
    left.append(el('div', details || 'Bấm gửi lại cùng khóa để nhận lại kết quả đơn an toàn.', 'muted'));

    const right = el('div', null, 'row-gap');
    const retryBtn = el('button', '🔁 Gửi lại cùng Idempotency-Key', 'secondary-btn');
    retryBtn.type = 'button';
    retryBtn.onclick = () => submitOrderCheckout(o);
    right.append(retryBtn);

    row.append(left, right);
    return row;
  });

  list.replaceChildren(...nodes);
}

// Seller Center Management
function renderSellerProducts() {
  const tbody = $('seller-products-body');
  const rows = state.products.map((p) => {
    const tr = el('tr');
    tr.append(
      el('td', p.sku),
      el('td', p.name),
      el('td', `${p.availableStock} khả dụng / ${p.totalStock} tồn / ${p.reservedStock} giữ / ${p.soldStock} bán`)
    );

    const priceTd = el('td');
    const priceWrap = el('div', null, 'inline-edit');
    const priceInput = el('input');
    priceInput.type = 'number';
    priceInput.min = '0';
    priceInput.step = '1000';
    priceInput.value = String(p.unitPrice);
    const priceBtn = el('button', 'Lưu giá', 'secondary-btn');
    priceBtn.type = 'button';
    priceBtn.onclick = async () => {
      const unitPrice = Number(priceInput.value);
      const res = await callApi(`/api/pricing/prices/${encodeURIComponent(p.sku)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: p.name, unitPrice, currency: p.currency || 'VND' }),
      });
      await loadCatalog(true);
      if (res.ok) showToast(`Đã đổi giá ${p.sku} → ${formatMoney(unitPrice)}`, `Qua ${res.servedBy || 'pricing'}`, 'ok', res.flowId);
      else showToast('Lỗi đổi giá', res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
    };
    priceWrap.append(priceInput, priceBtn);
    priceTd.append(priceWrap);

    const stockTd = el('td');
    const stockWrap = el('div', null, 'inline-edit');
    const stockInput = el('input');
    stockInput.type = 'number';
    stockInput.min = '0';
    stockInput.step = '1';
    stockInput.value = String(p.totalStock);
    const stockBtn = el('button', 'Lưu kho', 'ghost-btn');
    stockBtn.type = 'button';
    stockBtn.onclick = async () => {
      const totalStock = Number(stockInput.value);
      const res = await callApi(`/api/inventory/stock/${encodeURIComponent(p.sku)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: p.name, totalStock }),
      });
      await loadCatalog(true);
      if (res.ok) showToast(`Đã cập nhật kho ${p.sku} = ${totalStock}`, `Qua ${res.servedBy || 'inventory'}`, 'ok', res.flowId);
      else showToast('Lỗi cập nhật kho', res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
    };
    stockWrap.append(stockInput, stockBtn);
    stockTd.append(stockWrap);

    tr.append(priceTd, stockTd);
    return tr;
  });
  tbody.replaceChildren(...rows);
}

async function loadSellerReservations(silent = false) {
  const status = $('res-status-filter').value;
  const qs = new URLSearchParams();
  if (status) qs.set('status', status);
  if (silent) qs.set('silent', '1');
  const res = await callApi('/api/inventory/reservations' + (qs.size ? `?${qs.toString()}` : ''));
  if (!res.ok) return;
  state.allReservations = (res.data.reservations || []).slice().reverse();
  renderSellerReservations();
}

function renderSellerReservations() {
  const tbody = $('seller-reservations-body');
  if (!state.allReservations.length) {
    const tr = el('tr');
    const td = el('td', 'Chưa có bản ghi giữ hàng nào khớp bộ lọc.', 'muted');
    td.colSpan = 6;
    tr.append(td);
    tbody.replaceChildren(tr);
    return;
  }
  const now = Date.now();
  const rows = state.allReservations.slice(0, 30).map((r) => {
    const tr = el('tr');
    const items = Array.isArray(r.items)
      ? r.items.map((i) => `${i.sku} × ${i.quantity}`).join(', ')
      : `${r.productId || r.sku} × ${r.quantity}`;
    const expMs = typeof r.expiresAt === 'number' ? r.expiresAt : Date.parse(r.expiresAt);
    const remSec = Number.isFinite(expMs) ? Math.max(0, Math.round((expMs - now) / 1000)) : 0;
    const badgeCls = r.status === 'CONFIRMED' ? 'good' : r.status === 'ACTIVE' || r.status === 'RESERVED' ? 'warn' : 'bad';

    tr.append(el('td', r.reservationId), el('td', r.orderId || '—'), el('td', items));
    const stTd = el('td');
    stTd.append(el('span', r.status, `badge ${badgeCls}`));
    tr.append(stTd, el('td', r.status === 'ACTIVE' || r.status === 'RESERVED' ? `Còn ${remSec}s` : '—'));

    const actTd = el('td');
    if (r.status === 'ACTIVE' || r.status === 'RESERVED') {
      const wrap = el('div', null, 'row-gap');
      const cBtn = el('button', 'Confirm', 'secondary-btn');
      cBtn.type = 'button';
      cBtn.onclick = () => actOnReservation(r.reservationId, 'confirm');
      const rBtn = el('button', 'Release', 'ghost-btn');
      rBtn.type = 'button';
      rBtn.onclick = () => actOnReservation(r.reservationId, 'release');
      wrap.append(cBtn, rBtn);
      actTd.append(wrap);
    } else {
      actTd.textContent = '—';
    }
    tr.append(actTd);
    return tr;
  });
  tbody.replaceChildren(...rows);
}

// Event Listeners
$('tab-shop').onclick = () => {
  $('tab-shop').classList.add('active');
  $('tab-seller').classList.remove('active');
  $('view-shop').hidden = false;
  $('view-seller').hidden = true;
};

$('tab-seller').onclick = () => {
  $('tab-seller').classList.add('active');
  $('tab-shop').classList.remove('active');
  $('view-seller').hidden = false;
  $('view-shop').hidden = true;
  renderSellerProducts();
  loadSellerReservations(true);
};

$('search-input').oninput = (e) => {
  state.search = e.target.value;
  renderProducts();
};

for (const chip of document.querySelectorAll('.chip')) {
  chip.onclick = () => {
    for (const c of document.querySelectorAll('.chip')) c.classList.remove('active');
    chip.classList.add('active');
    state.filter = chip.dataset.filter;
    renderProducts();
  };
}

$('flash-sku').onchange = () => renderFlashBanner();
$('btn-prep-last').onclick = () => prepareLastStock();
$('btn-run-race').onclick = () => runConcurrencyRace();
$('btn-sync').onclick = () => loadCatalog(false);
$('btn-cart-toggle').onclick = () => toggleCart(true);
$('btn-cart-close').onclick = () => toggleCart(false);
$('cart-backdrop').onclick = () => toggleCart(false);
$('btn-quote-cart').onclick = () => quoteCartOnServer();
$('btn-hold-cart').onclick = () => holdWholeCart();
$('btn-checkout-order').onclick = () => submitOrderCheckout();
$('btn-refresh-res').onclick = () => loadSellerReservations(false);
$('res-status-filter').onchange = () => loadSellerReservations(false);

$('add-product-form').onsubmit = async (e) => {
  e.preventDefault();
  const sku = $('new-sku').value.trim();
  const name = $('new-name').value.trim();
  const unitPrice = Number($('new-price').value);
  const totalStock = Number($('new-stock').value);
  const pRes = await callApi(`/api/pricing/prices/${encodeURIComponent(sku)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, unitPrice, currency: 'VND' }),
  });
  const sRes = await callApi(`/api/inventory/stock/${encodeURIComponent(sku)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, totalStock }),
  });
  await loadCatalog(true);
  if (pRes.ok && sRes.ok) {
    $('new-sku').value = '';
    $('new-name').value = '';
    showToast(`Đã đăng bán sản phẩm mới ${sku}`, `Giá ${formatMoney(unitPrice)} · Kho ${totalStock}`, 'ok', sRes.flowId);
  } else {
    showToast('Lỗi thêm sản phẩm', pRes.data.error || sRes.data.error || 'Lỗi', 'error');
  }
};

// Live SSE auto-sync when prices, stock, or TTL expirations happen in backend
function connectLiveStream() {
  const es = new EventSource('/api/stream');
  es.onopen = () => {
    $('live-badge').textContent = '● Trực tiếp';
    $('live-badge').classList.remove('offline');
  };
  es.addEventListener('backend_event', (msg) => {
    const ev = JSON.parse(msg.data);
    if (ev.type.startsWith('pricing.') || ev.type.startsWith('inventory.') || ev.type.startsWith('order.')) {
      loadCatalog(true);
      if (!$('view-seller').hidden) loadSellerReservations(true);
    }
  });
  es.onerror = () => {
    $('live-badge').textContent = '● Đang kết nối lại...';
    $('live-badge').classList.add('offline');
  };
}

await loadConfig();
await loadCatalog(false);
renderCart();
connectLiveStream();
