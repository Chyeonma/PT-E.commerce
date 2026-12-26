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

const productInfo = new Map([
  ['P1', { name: 'Bàn phím cơ', image: 'keyboard' }],
  ['P2', { name: 'Chuột gaming không dây', image: 'mouse' }],
  ['P3', { name: 'Màn hình 4K 27 inch', image: 'monitor' }],
  ['P4', { name: 'Dock chuyển đổi USB-C', image: 'dock' }],
  ['P_LAST', { name: 'GPU phiên bản giới hạn', image: 'gpu' }],
]);

function displayName(p) {
  return productInfo.get(p.sku)?.name || p.name;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `/assets/icons.svg#${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function productImage(sku) {
  const image = productInfo.get(sku)?.image;
  if (!image) return icon('package');
  const img = el('img');
  img.alt = '';
  img.src = `/assets/${image}.jpg`;
  return img;
}

function actionButton(label, onClick, className, symbol) {
  const button = el('button', label, className);
  button.type = 'button';
  if (symbol) button.prepend(icon(symbol));
  button.onclick = onClick;
  return button;
}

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
  const host = document.querySelector('dialog[open]') || document.body;
  if ($('toast-bar').parentNode !== host) host.append($('toast-bar'));
  $('toast-bar').className = kind;
  const link = $('toast-monitor-link');
  link.href = flowId ? `${state.monitorUrl}/?flow=${encodeURIComponent(flowId)}` : state.monitorUrl;
  $('toast-bar').hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $('toast-bar').hidden = true;
  }, 3800);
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

function recordAction(action) {
  fetch('/api/actions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action), keepalive: true,
  }).catch(() => console.warn('Không kết nối được với nhật ký thao tác.'));
}

async function loadConfig() {
  const res = await callApi('/api/config');
  if (res.ok && res.data.monitorPublicUrl) {
    state.monitorUrl = res.data.monitorPublicUrl;
    $('order-history').href = `${state.monitorUrl}/?orders=1#history`;
    for (const id of ['open-monitor-top', 'toast-monitor-link']) {
      if ($(id)) $(id).href = state.monitorUrl;
    }
  }
}

async function loadCatalog(silent = false) {
  const res = await callApi(`/api/catalog${silent ? '?silent=1' : ''}`);
  if (!res.ok) {
    if (!silent || !state.products.length) showToast('Không đọc được danh mục', 'Kiểm tra API Gateway (:8080) và các bản sao Pricing/Inventory.', 'error', res.flowId);
    return;
  }
  const products = res.data.products || [];
  for (const sku of state.cart.keys()) {
    if (state.products.find((p) => p.sku === sku)?.unitPrice !== products.find((p) => p.sku === sku)?.unitPrice) {
      state.serverQuote = null;
    }
  }
  state.products = products;
  updateOptions($('flash-sku'), 'P_LAST');
  updateOptions($('seller-sku'), 'P1');
  renderFlashBanner();
  renderProducts();
  renderCart();
  if (state.activeHolds.length) renderActiveHolds();
  if (!silent) {
    showToast(
      'Đã đồng bộ Giá & Tồn kho qua Gateway',
      `Pricing: ${res.data.pricingServedBy || '—'} · Inventory: ${res.data.inventoryServedBy || '—'}`,
      'ok',
      res.flowId
    );
  }
}

function updateOptions(select, fallback) {
  const previous = select.value || fallback;
  const options = state.products.map((p) => new Option(`${p.sku} · ${displayName(p)}`, p.sku));
  select.replaceChildren(...options);
  if (state.products.some((p) => p.sku === previous)) select.value = previous;
}

function getFlashProduct() {
  return state.products.find((p) => p.sku === $('flash-sku').value);
}

function renderFlashBanner() {
  const item = getFlashProduct();
  const banner = document.querySelector('.flash-banner');
  banner.hidden = !item;
  if (!item) return;
  const image = productInfo.get(item.sku)?.image;
  if (item.sku === 'P_LAST') banner.style.removeProperty('background-image');
  else banner.style.backgroundImage = image
    ? `linear-gradient(90deg, #130908ed, #13090822), url("/assets/${image}.jpg")`
    : 'none';
  $('flash-product-name').textContent = displayName(item);
  $('flash-price').textContent = formatMoney(item.unitPrice, item.currency);
  $('flash-available').textContent = item.availableStock ? `CHỈ CÒN ${item.availableStock}` : 'HẾT HÀNG';
  $('flash-details').replaceChildren(productCard(item));
}

function productCard(p) {
  const card = el('article', null, 'product-card');
  const visual = el('div', null, 'product-visual');
  visual.append(productImage(p.sku));
  const body = el('div', null, 'product-body');
  const heading = el('div', null, 'product-heading');
  heading.append(el('h3', displayName(p)), el('span', p.sku, 'muted'));
  const price = el('div', formatMoney(p.unitPrice, p.currency), 'product-price');

  const metrics = el('div', null, 'stock-metrics');
  metrics.append(
    el('span', p.availableStock ? `Còn ${p.availableStock}` : 'Hết hàng', p.availableStock ? 'good' : 'bad'),
    el('span', `Đang giữ ${p.reservedStock}`),
    el('span', `Đã bán ${p.soldStock}`)
  );
  const actions = el('div', null, 'product-actions');
  const add = actionButton('Thêm vào giỏ', () => {
    $('flash-dialog').close();
    addToCart(p.sku);
  }, 'cart-btn', 'shopping-cart');
  const hold = actionButton('Giữ ngay', () => {
    $('flash-dialog').close();
    quickReserveSingle(p.sku);
  }, 'ghost-btn', 'timer');
  add.disabled = hold.disabled = p.availableStock <= 0;
  actions.append(add, hold);
  body.append(heading, price, metrics, actions);
  card.append(visual, body);
  return card;
}

function renderProducts() {
  const grid = $('product-grid');
  const q = state.search.trim().toLowerCase();
  const list = state.products.filter((p) => {
    // The featured GPU is already in the banner, but remains searchable and filterable.
    if (!q && state.filter === 'all' && p.sku === 'P_LAST' && getFlashProduct() === p) return false;
    if (q && ![p.sku, p.name, displayName(p)].some((s) => s.toLowerCase().includes(q))) return false;
    if (state.filter === 'available') return p.availableStock > 0;
    if (state.filter === 'low') return p.availableStock > 0 && p.availableStock <= 3;
    if (state.filter === 'reserved') return p.reservedStock > 0;
    return true;
  });
  grid.replaceChildren(...list.map(productCard));
  if (!list.length) grid.append(el('p', 'Không tìm thấy sản phẩm phù hợp.', 'muted'));
}

function addToCart(sku, delta = 1) {
  const next = (state.cart.get(sku) || 0) + delta;
  if (next <= 0) state.cart.delete(sku);
  else state.cart.set(sku, next);
  state.serverQuote = null;
  renderCart();
  recordAction({
    actionType: 'cart_edit', sku, previousQuantity: next - delta, quantity: Math.max(0, next),
    totalAmount: [...state.cart].reduce((sum, [id, qty]) =>
      sum + qty * (state.products.find((p) => p.sku === id)?.unitPrice || 0), 0),
  });
}

function renderCart() {
  let totalItems = 0;
  let localSum = 0;
  const rows = [];
  for (const [sku, qty] of state.cart) {
    const p = state.products.find((x) => x.sku === sku) || { sku, name: sku, unitPrice: 0 };
    const name = displayName(p);
    totalItems += qty;
    localSum += p.unitPrice * qty;

    const line = el('div', null, 'cart-line');
    const info = el('div');
    const controls = el('div', null, 'qty-controls');
    const minus = actionButton('−', () => addToCart(sku, -1));
    const plus = actionButton('+', () => addToCart(sku));
    minus.setAttribute('aria-label', `Giảm số lượng ${name}`);
    plus.setAttribute('aria-label', `Tăng số lượng ${name}`);
    controls.append(minus, el('span', qty), plus);
    info.append(el('strong', name), el('div', formatMoney(p.unitPrice, p.currency), 'line-price'), controls);
    const remove = actionButton('', () => addToCart(sku, -qty), 'remove', 'trash-2');
    remove.setAttribute('aria-label', `Xóa ${name} khỏi giỏ`);
    line.append(productImage(sku), info, remove);
    rows.push(line);
  }

  $('cart-count').textContent = $('cart-size').textContent = totalItems;
  $('cart-local-total').textContent = $('checkout-total').textContent = formatMoney(localSum);
  const quote = state.serverQuote;
  $('server-quote').hidden = !quote;
  if (quote) {
    $('cart-server-total').textContent = formatMoney(quote.totalAmount, quote.currency);
    $('quote-replica-note').textContent = quote.servedBy || 'pricing-service';
  }
  if (!rows.length) {
    const empty = el('div', 'Giỏ hàng đang trống', 'empty-cart');
    empty.prepend(icon('shopping-bag'));
    rows.push(empty);
  }
  $('cart-items').replaceChildren(...rows);
  for (const id of ['btn-quote-cart', 'btn-hold-cart', 'btn-checkout-order', 'run-saga']) {
    $(id).disabled = !totalItems || Boolean(payment);
  }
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
  if (items.length !== state.cart.size || items.some((i) => state.cart.get(i.productId) !== i.quantity)) return;
  state.serverQuote = {
    totalAmount: res.data.totalAmount,
    currency: res.data.currency || 'VND',
    servedBy: res.servedBy || res.data.instanceId,
  };
  renderCart();
  return res;
}

function registerActiveHold(hold) {
  const existingIdx = state.activeHolds.findIndex((h) => h.reservationId === hold.reservationId);
  if (existingIdx >= 0) state.activeHolds[existingIdx] = { ...state.activeHolds[existingIdx], ...hold };
  else state.activeHolds.unshift(hold);
  renderActiveHolds();
  $('active-holds-list').firstElementChild?.scrollIntoView({ block: 'center' });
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
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey, 'x-demo-retry': '1' },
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
  if ($('reservations-dialog').open) await loadSellerReservations(true);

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
  state.activeHolds = state.activeHolds.filter((h) => ['ACTIVE', 'RESERVED'].includes(h.status));
  const cards = state.activeHolds.map((h) => {
    const card = el('section', null, 'hold-card panel');
    card.title = `${h.reservationId} · ${h.servedBy || 'inventory'}`;
    const title = el('h2', null, 'hold-title');
    title.append(icon('timer'), 'Đang giữ hàng');
    card.append(title);
    const timer = el('span', null, 'countdown');
    title.append(timer);
    const track = el('div', null, 'ttl-track');
    track.append(el('div', null, 'ttl-fill'));
    card.append(track);
    for (const { sku, quantity } of h.items) {
      const p = state.products.find((x) => x.sku === sku);
      const row = el('div', null, 'hold-line');
      const info = el('div', `${p ? displayName(p) : sku} × ${quantity}`);
      if (p) info.append(el('div', formatMoney(p.unitPrice * quantity, p.currency), 'line-price'));
      row.append(productImage(sku), info);
      card.append(row);
    }
    const actions = el('div', null, 'hold-actions');
    actions.append(
      actionButton('Xác nhận mua', () => actOnReservation(h.reservationId, 'confirm'), 'secondary-btn'),
      actionButton('Nhả hàng', () => actOnReservation(h.reservationId, 'release'))
    );
    card.append(el('p', `Hết ${h.ttlSeconds} giây, sản phẩm sẽ được trả về kho.`, 'muted'), actions);
    if (h.replaySpec) card.append(actionButton('Gửi lại cùng khóa', () => replayHold(h), 'replay'));
    return card;
  });
  $('active-holds-list').replaceChildren(...cards);
  updateCountdowns();
}

// Update only the clock and bar so a tick never replaces a focused button.
function updateCountdowns() {
  const now = Date.now();
  let expired = false;
  state.activeHolds.forEach((h, index) => {
    if (h.status !== 'ACTIVE' && h.status !== 'RESERVED') return;
    const ms = h.expiresAt - now;
    if (ms <= 0) {
      h.status = 'EXPIRED';
      expired = true;
      return;
    }
    const card = $('active-holds-list').children[index];
    const seconds = Math.ceil(ms / 1000);
    card.querySelector('.countdown').textContent = [Math.floor(seconds / 60), seconds % 60]
      .map((n) => String(n).padStart(2, '0')).join(':');
    card.querySelector('.ttl-fill').style.width = `${Math.min(100, ms / (10 * h.ttlSeconds))}%`;
  });
  if (expired) {
    renderActiveHolds();
    setTimeout(() => loadCatalog(true), 350);
  }
}
setInterval(updateCountdowns, 250);

// Flash Sale Concurrency Race
async function prepareLastStock() {
  const item = getFlashProduct();
  if (!item) return;
  const desiredTotal = (item.reservedStock || 0) + 1;
  const res = await callApi(`/api/inventory/stock/${encodeURIComponent(item.sku)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-demo-reset': '1' },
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
        el('strong', `${r.actor}: ${r.won ? 'Giữ được hàng' : 'Không giữ được hàng'} (${r.status})`),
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
    const winners = (res.data.results || []).filter((r) => r.won);
    showToast(
      `Tranh mua ${item.sku}: ${winners.length}/2 khách giữ được hàng`,
      'Mở sơ đồ xử lý để xem hai yêu cầu đồng thời.',
      'ok',
      winners[0]?.flowId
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
  if (existingEntry) headers['x-demo-retry'] = '1';

  const res = await callApi('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  await loadCatalog(true);

  if (res.status === 502 && res.data.error === 'demo_response_lost') {
    const entry = {
      flowId: res.flowId,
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
    state.serverQuote = null;
    renderCart();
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
    const lRes = await callApi(`/api/payments/_ledger?orderId=${encodeURIComponent(ord.orderId)}&flow=${res.flowId}`);
    if (lRes.ok) ledger = lRes.data;
  }

  if (existingEntry) {
    Object.assign(existingEntry, {
      flowId: res.flowId,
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
      flowId: res.flowId,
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
    const badgeClass = o.state.startsWith('COMPLETED') ? 'good' : o.uncertain ? 'warn' : 'bad';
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
    const retryBtn = el('button', 'Gửi lại cùng khóa', 'secondary-btn');
    retryBtn.type = 'button';
    retryBtn.onclick = () => submitOrderCheckout(o);
    const log = el('a', 'Xem nhật ký', 'order-log');
    log.href = `${state.monitorUrl}/?flow=${encodeURIComponent(o.flowId)}#log`;
    log.target = '_blank';
    log.rel = 'noopener';
    right.append(log);
    if (o.payload) right.append(retryBtn);

    row.append(left, right);
    return row;
  });

  list.replaceChildren(...nodes);
}

// Seller Center Management
function openEditor(field) {
  const p = state.products.find((item) => item.sku === $('seller-sku').value);
  if (!p) return;
  const price = field === 'unitPrice';
  $('edit-title').textContent = price ? 'Cập nhật giá' : 'Điều chỉnh kho';
  $('edit-summary').textContent = `${p.sku} · ${displayName(p)} — Còn ${p.availableStock}, đang giữ ${p.reservedStock}, đã bán ${p.soldStock}`;
  $('edit-label').textContent = price ? 'Đơn giá (VND)' : 'Tổng tồn kho';
  $('edit-value').value = p[field];
  $('edit-value').step = price ? '1000' : '1';
  $('edit-form').onsubmit = async (event) => {
    event.preventDefault();
    const value = Number($('edit-value').value);
    const endpoint = price ? 'pricing/prices' : 'inventory/stock';
    const body = { name: p.name, [field]: value };
    if (price) body.currency = p.currency || 'VND';
    const res = await callApi(`/api/${endpoint}/${encodeURIComponent(p.sku)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    $('edit-dialog').close();
    await loadCatalog(true);
    if (res.ok) showToast(`Đã cập nhật ${p.sku}`, price ? formatMoney(value) : `Tồn kho: ${value}`, 'ok', res.flowId);
    else showToast('Không thể cập nhật', res.data.error || `HTTP ${res.status}`, 'error', res.flowId);
  };
  $('edit-dialog').showModal();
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
      const cBtn = el('button', 'Xác nhận', 'secondary-btn');
      cBtn.type = 'button';
      cBtn.onclick = () => actOnReservation(r.reservationId, 'confirm');
      const rBtn = el('button', 'Nhả hàng', 'ghost-btn');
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
for (const dialog of document.querySelectorAll('dialog')) {
  if (dialog.id === 'checkout-dialog') continue;
  dialog.querySelector('.close').onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.contains($('toast-bar'))) {
      $('toast-bar').hidden = true;
      document.body.append($('toast-bar'));
    }
  };
}
$('toast-bar').querySelector('.close').onclick = () => { $('toast-bar').hidden = true; };
$('edit-price').onclick = () => openEditor('unitPrice');
$('edit-stock').onclick = () => openEditor('totalStock');
$('add-product').onclick = () => $('add-dialog').showModal();
$('show-reservations').onclick = () => {
  $('reservations-dialog').showModal();
  loadSellerReservations(false);
};
let searchTimer;
function recordSearch() {
  clearTimeout(searchTimer);
  recordAction({ actionType: 'search_filter', filter: state.filter,
    resultCount: $('product-grid').querySelectorAll('article').length });
}
$('search-input').oninput = (e) => {
  state.search = e.target.value;
  renderProducts();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(recordSearch, 350);
};
$('search-wrap').onsubmit = (event) => {
  event.preventDefault();
  recordSearch();
  $('catalog').scrollIntoView({ block: 'start' });
};

const chips = document.querySelectorAll('.chip');
for (const chip of chips) {
  chip.onclick = () => {
    for (const c of chips) c.setAttribute('aria-pressed', String(c === chip));
    state.filter = chip.dataset.filter;
    renderProducts();
    recordSearch();
  };
}

$('flash-product-name').onclick = () => $('flash-dialog').showModal();
$('flash-sku').onchange = () => {
  $('race-result').hidden = true;
  renderFlashBanner();
  renderProducts();
};
$('btn-prep-last').onclick = () => prepareLastStock();
$('btn-run-race').onclick = () => runConcurrencyRace();
$('btn-sync').onclick = () => loadCatalog(false);
$('btn-quote-cart').onclick = () => quoteCartOnServer();
$('btn-hold-cart').onclick = () => holdWholeCart();
$('btn-checkout-order').onclick = startPayment;
$('run-saga').onclick = () => $('saga-dialog').showModal();
$('saga-form').onsubmit = (event) => {
  event.preventDefault();
  $('saga-dialog').close();
  submitOrderCheckout();
};
$('btn-refresh-res').onclick = () => loadSellerReservations(false);
$('res-status-filter').onchange = () => loadSellerReservations(false);

$('add-product-form').onsubmit = async (e) => {
  e.preventDefault();
  const sku = $('new-sku').value.trim();
  const name = $('new-name').value.trim();
  const unitPrice = Number($('new-price').value);
  const totalStock = Number($('new-stock').value);
  const headers = { 'content-type': 'application/json', 'x-demo-product': randomKey('product') };
  const pRes = await callApi(`/api/pricing/prices/${encodeURIComponent(sku)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ name, unitPrice, currency: 'VND' }),
  });
  const sRes = await callApi(`/api/inventory/stock/${encodeURIComponent(sku)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ name, totalStock }),
  });
  $('add-dialog').close();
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
    $('live-badge').hidden = true;
  };
  es.addEventListener('backend_event', (msg) => {
    const ev = JSON.parse(msg.data);
    if (payment?.reservationId && ev.reservationId === payment.reservationId && !payment.busy) {
      const status = { 'inventory.expired': 'EXPIRED', 'inventory.released': 'RELEASED',
        'inventory.confirmed': 'CONFIRMED' }[ev.type];
      if (status) finishPayment(payment, status, payment.flowId);
    }
    if (ev.type.startsWith('pricing.') || ev.type.startsWith('inventory.') || ev.type.startsWith('order.')) {
      loadCatalog(true);
      if ($('reservations-dialog').open) loadSellerReservations(true);
    }
  });
  es.onerror = () => {
    $('live-badge').hidden = false;
  };
}

// The quote flow ID links Pricing and Inventory in the monitor without sending
// customer details or changing the services' reservation contract.
const paymentDialog = $('checkout-dialog');
const storageKey = 'pt-mall.pending-payment';
let payment = null;

async function startPayment() {
  if (payment || !state.cart.size) return;
  payment = { preparing: true };
  renderCart();
  $('view-shop').inert = $('cart').inert = true;
  try {
    const quote = await quoteCartOnServer();
    if (!quote) return;
    const items = quote.data.items.map(({ sku, quantity }) => ({ sku, quantity }));
    const orderId = 'ord_checkout_' + quote.flowId;
    const res = await callApi('/api/inventory/reservations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomKey('checkout') },
      body: JSON.stringify({ orderId, items, ttlSeconds: 60 }),
    });
    if (!res.ok) {
      showToast('Không thể giữ đủ hàng', res.data.error || 'Vui lòng kiểm tra lại giỏ hàng.', 'error', res.flowId);
      return;
    }
    openPayment({
      orderId, items: quote.data.items, totalAmount: quote.data.totalAmount,
      currency: quote.data.currency, reservationId: res.data.reservationId,
      expiresAt: Date.parse(res.data.expiresAt), flowId: res.flowId,
    });
  } catch {
    showToast('Không mở được phiên thanh toán', 'Vui lòng kiểm tra kết nối và tồn kho.', 'error');
  } finally {
    if (payment?.preparing) payment = null;
    $('view-shop').inert = $('cart').inert = false;
    renderCart();
    loadCatalog(true);
  }
}

function openPayment(session) {
  payment = session;
  sessionStorage.setItem(storageKey, JSON.stringify(session));
  $('payment-lines').replaceChildren(...session.items.map((item) => {
    const row = el('div', null, 'payment-line');
    const product = state.products.find((p) => p.sku === item.sku);
    row.append(productImage(item.sku), el('span', `${product ? displayName(product) : item.sku} × ${item.quantity}`),
      el('strong', formatMoney(item.unitPrice * item.quantity, session.currency)));
    return row;
  }));
  $('payment-total').textContent = formatMoney(session.totalAmount, session.currency);
  $('payment-message').textContent = 'Thanh toán mô phỏng. Xác nhận sẽ trừ kho, không thu tiền thật.';
  $('pay-now').disabled = $('cancel-payment').disabled = false;
  $('toast-bar').hidden = true;
  paymentDialog.showModal();
  tickPayment();
}

function finishPayment(session, status, flowId) {
  if (payment !== session) return;
  payment = null;
  sessionStorage.removeItem(storageKey);
  paymentDialog.close();
  if (status === 'CONFIRMED') {
    state.cart.clear();
    state.serverQuote = null;
    state.sessionOrders.unshift({ ...session, state: 'COMPLETED · Mô phỏng', flowId });
    renderOrders();
  }
  renderCart();
  // A stock read also sweeps expired reservations. Do not send a second
  // release after TTL, which would mislabel expiry as a manual cancellation.
  loadCatalog(true);
  const title = { CONFIRMED: 'Đã xác nhận mua', EXPIRED: 'Đã hết thời gian thanh toán', RELEASED: 'Đã hủy đơn' };
  showToast(title[status], status === 'CONFIRMED' ? formatMoney(session.totalAmount, session.currency)
    : 'Phiên giữ hàng đã kết thúc. Giỏ hàng của bạn vẫn được giữ nguyên.', 'ok', flowId || session.flowId);
}

function tickPayment() {
  if (!payment?.reservationId) return;
  const seconds = Math.max(0, (payment.expiresAt - Date.now()) / 1000);
  const left = Math.ceil(seconds);
  $('payment-time').textContent = `0${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  $('payment-progress').value = seconds;
  if (!left) {
    if (payment.busy) paymentDialog.close();
    else finishPayment(payment, 'EXPIRED');
  }
}

async function resolvePayment(action) {
  tickPayment();
  const session = payment;
  if (!session?.reservationId || session.busy) return;
  session.busy = true;
  $('pay-now').disabled = $('cancel-payment').disabled = true;
  try {
    const response = await callApi(`/api/inventory/reservations/${encodeURIComponent(session.reservationId)}/${action}`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return finishPayment(session, response.data.status, response.flowId);
    if (response.data.error === 'reservation_expired') return finishPayment(session, 'EXPIRED', response.flowId);
    if (response.data.error === 'reservation_released') return finishPayment(session, 'RELEASED', response.flowId);
    throw new Error('reservation_failed');
  } catch {
    $('payment-message').textContent = 'Chưa xác nhận được kết quả. Kiểm tra nhật ký hoặc thử lại trên cùng phiên.';
  } finally {
    session.busy = false;
    $('pay-now').disabled = $('cancel-payment').disabled = false;
    tickPayment();
  }
}

$('checkout-form').onsubmit = (event) => {
  event.preventDefault();
  resolvePayment('confirm');
};
$('cancel-payment').onclick = () => resolvePayment('release');
paymentDialog.oncancel = (event) => {
  event.preventDefault();
  resolvePayment('release');
};
setInterval(tickPayment, 200);
document.addEventListener('visibilitychange', tickPayment);

async function restorePayment() {
  const session = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  if (!session) return;
  state.cart = new Map(session.items.map((item) => [item.sku, item.quantity]));
  renderCart();
  const response = await callApi('/api/inventory/reservations?silent=1&orderId=' + encodeURIComponent(session.orderId));
  const hold = response.data.reservations?.find((r) => r.reservationId === session.reservationId);
  if (hold && ['ACTIVE', 'RESERVED'].includes(hold.status)) {
    openPayment({ ...session, expiresAt: Date.parse(hold.expiresAt) });
    renderCart();
  } else if (response.ok) {
    sessionStorage.removeItem(storageKey);
    if (hold?.status === 'CONFIRMED') state.cart.clear();
    renderCart();
  }
}

await loadConfig();
await loadCatalog(true);
connectLiveStream();
await restorePayment();
