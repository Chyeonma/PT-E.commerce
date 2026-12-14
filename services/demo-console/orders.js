import { $, api, el, money, table, time } from './ui.js';

const states = {
  CREATED: 'Đã nhận đơn', PRICED: 'Đã chốt giá', RESERVED: 'Đã giữ hàng',
  PAYMENT_PENDING: 'Chờ thanh toán', PAID: 'Đã thu tiền', COMPLETED: 'Đã hoàn tất',
  FAILED: 'Thất bại', REFUND_PENDING: 'Chờ hoàn tiền', REFUNDED: 'Đã hoàn tiền',
};
const reasons = {
  payment_declined: 'Thẻ bị từ chối', out_of_stock: 'Không đủ hàng',
  unknown_product: 'Không tìm thấy sản phẩm', reservation_expired: 'Hết hạn giữ hàng',
};
const terminal = order => ['COMPLETED', 'FAILED', 'REFUNDED'].includes(order?.state);
const storageKey = 'soa.console.orders.v1';

function label(entry) {
  if (entry.sending) return 'Đang gửi';
  if (!entry.order) return entry.rejected ? 'Bị từ chối' : 'Chưa rõ kết quả';
  return states[entry.order.state] || entry.order.state;
}

function stockOf(products, sku) {
  return products?.find(p => p.productId === sku)?.onHand;
}

export function setupOrders(state, openTracking, changed, showJourney) {
  let entries = [];
  try { entries = JSON.parse(sessionStorage.getItem(storageKey) || '[]'); } catch { /* Memory only. */ }
  let current = entries[0];
  let nextKey;
  let demo;
  let catalog;
  const busy = new Set();
  const dirty = new Set();

  function save() {
    $('count').textContent = entries.length;
    try {
      // Persist only the simulation choice, never the token or an in-flight lock.
      sessionStorage.setItem(storageKey, JSON.stringify(entries, (k, v) => k === 'sending' ? undefined : v));
    } catch { /* The open tab can still replay orders when storage is full. */ }
  }
  $('count').textContent = entries.length;
  function select(entry) {
    current = entry;
    $('search-error').hidden = true;
    render();
  }

  function productOption(p) {
    const stock = state.stock?.find(s => s.productId === p.productId);
    return new Option(p.productId + ' · ' + p.name +
      (stock ? ' · Còn ' + stock.available : ''), p.productId);
  }

  function updateCatalog() {
    if (!nextKey || !state.prices?.length) return;
    catalog = state.prices;
    if (!$('items').childElementCount) return addLine();
    for (const select of $('items').querySelectorAll('select')) {
      const sku = select.value;
      select.replaceChildren(...catalog.map(productOption));
      select.value = sku;
    }
    estimate();
  }

  function addLine() {
    const row = el('div', null, 'item');
    const select = el('select');
    select.setAttribute('aria-label', 'Sản phẩm');
    const chosen = items().map(i => i.sku);
    for (const p of catalog) select.add(productOption(p));
    select.value = catalog.find(p => !chosen.includes(p.productId))?.productId ?? '';
    const qty = el('input');
    Object.assign(qty, { type: 'number', min: 1, max: Number.MAX_SAFE_INTEGER, required: true, value: 1 });
    qty.setAttribute('aria-label', 'Số lượng');
    const remove = el('button', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Xóa sản phẩm');
    remove.onclick = () => { row.remove(); estimate(); };
    row.append(select, qty, remove);
    $('items').append(row);
    estimate();
  }

  function items() {
    return [...$('items').children].map(row => ({
      sku: row.querySelector('select').value, quantity: row.querySelector('input').valueAsNumber,
    }));
  }

  function estimate() {
    const cart = items();
    const distinct = cart.every(i => i.sku) && new Set(cart.map(i => i.sku)).size === cart.length;
    $('add').disabled = !distinct || cart.length >= Math.min(catalog.length, 50);
    $('submit').disabled = !distinct || !cart.length;
    for (const button of $('items').querySelectorAll('button')) button.disabled = cart.length === 1;
    let amount = 0;
    for (const item of cart) amount += catalog.find(p => p.productId === item.sku)?.unitPrice * item.quantity;
    $('estimate').textContent = 'Tạm tính · ' + money(Number.isSafeInteger(amount) ? amount : null, catalog[0]?.currency);
    const missing = cart.filter(i => i.quantity > state.stock?.find(p => p.productId === i.sku)?.available);
    $('stock-check').textContent = missing.length ?
      'Thiếu hàng cho ' + missing.map(i => i.sku).join(', ') + '. Bạn vẫn có thể gửi để xem Inventory xử lý.' :
      'Giá và tồn kho có thể thay đổi. Order sẽ kiểm tra lại khi nhận đơn.';
    $('stock-check').className = missing.length ? 'unknown' : '';
    $('invalid').hidden = distinct && cart.length > 0;
    $('invalid').textContent = !distinct ? 'Mỗi sản phẩm chỉ được chọn một lần.' : 'Chưa tải được bảng giá. Hãy thử lại.';
  }

  function compose(preset) {
    if (preset || !nextKey || !catalog.length) {
      demo = preset?.key;
      nextKey = crypto.randomUUID();
      $('key').textContent = nextKey;
      catalog = state.prices || [];
      $('items').replaceChildren();
      if (catalog.length) addLine();
      else estimate();
      $('scenario').value = demo && demo !== 'shortage' ? demo : 'ok';
      if (preset) {
        $('items').querySelector('select').value = preset.sample.productId;
        $('items').querySelector('input').value = preset.sample.quantity;
        estimate();
      }
    }
    describeScenario();
    $('composer').showModal();
  }

  $('new').onclick = $('client').onclick = () => compose();
  $('add').onclick = addLine;
  $('items').oninput = () => { if (demo === 'shortage') demo = null; estimate(); };
  function describeScenario() {
    const hints = {
      ok: 'Payment chấp nhận thẻ nếu đơn đến bước thanh toán. Đơn vẫn có thể thất bại nếu thiếu hàng hoặc hết hạn giữ hàng.',
      declined: 'Nếu giữ được hàng, Payment sẽ từ chối thẻ. Hãy kiểm tra xem Inventory có nhả hàng sau đó không.',
      lost_response: 'Payment chỉ ngắt phản hồi khi chạy với ENABLE_FAULTS=1. Gateway có thể tự gửi lại.',
      lost_client: 'Console sẽ bỏ phản hồi đầu tiên của Order và trả lỗi 502 mô phỏng. Chọn “Gửi lại cùng khóa” để lấy kết quả.',
    };
    const hint = hints[$('scenario').value];
    $('fault').hidden = !hint;
    $('fault').textContent = hint || '';
  }
  $('scenario').onchange = () => { demo = null; describeScenario(); };
  $('create').onsubmit = event => {
    event.preventDefault();
    if (!nextKey || $('submit').disabled) return;
    const entry = { key: nextKey, customer: $('customer').value.trim(), items: items(),
      scenario: $('scenario').value, demo, calls: [] };
    nextKey = null;
    $('composer').close();
    entries.unshift(entry);
    if (entries.length > 50) entries.length = 50;
    current = entry;
    $('search-error').hidden = true;
    send(entry);
    openTracking();
  };

  async function send(entry) {
    if (entry.sending || !entry.key) return;
    entry.sending = true;
    save();
    render();
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': entry.key };
    const drop = entry.scenario === 'lost_client';
    if (!entry.calls.length) {
      const before = await api('/inventory/stock');
      entry.before = entry.items.map(i => stockOf(before.data.products, i.sku));
      if (drop) headers['X-Demo-Drop-Response'] = '1';
    }
    // Save the attempt before transmission so a reload can retry the exact same order.
    const attempt = { at: Date.now(), error: 'Chưa có phản hồi' };
    entry.calls.push(attempt);
    save();
    const result = await api('/orders', {
      method: 'POST', headers,
      body: JSON.stringify({ customerId: entry.customer, items: entry.items,
        payment: { type: 'card', token: drop ? 'tok_ok' : 'tok_' + entry.scenario } }),
    });
    const { data, ...call } = result;
    const error = data.error === 'demo_response_lost' ? 'Mất phản hồi (mô phỏng)' : data.error;
    Object.assign(attempt, call, { durationMs: Date.now() - attempt.at,
      error: error === 'network_error' ? 'Mất phản hồi' : error });
    entry.rejected = result.status >= 400 && result.status < 500;
    if (result.ok && data.orderId) {
      entry.order = data;
      entry.stale = false;
    }
    await evidence(entry);
    entry.sending = false;
    // A state event may precede the POST response containing the new order ID.
    if (entry.order && !terminal(entry.order) && current === entry) refresh(true);
    save();
    if (entry === current) render();
    changed();
  }

  async function evidence(entry) {
    if (!entry.order) return;
    const [stock, ledger] = await Promise.all([
      entry.stockRecorded ? null : api('/inventory/stock'),
      api('/payments/_ledger?orderId=' + encodeURIComponent(entry.order.orderId)),
    ]);
    // Keep the first observed final stock even if a later replay follows other purchases.
    if (stock?.ok) {
      entry.after = entry.order.items.map(i => stockOf(stock.data.products, i.sku));
      entry.stockRecorded = terminal(entry.order);
      state.stock = stock.data.products;
    }
    entry.ledger = ledger.ok ? ledger.data : null;
  }

  async function refresh(force = false) {
    const entry = current;
    if (!entry?.order || entry.sending) return;
    if (busy.has(entry)) {
      if (force) dirty.add(entry);
      return;
    }
    if (!force && terminal(entry.order) && entry.ledger && entry.stockRecorded && !entry.stale) return;
    busy.add(entry);
    const previous = entry.calls.length;
    try {
      const result = await api('/orders/' + encodeURIComponent(entry.order.orderId));
      if (entry.sending || entry.calls.length !== previous) return;
      entry.stale = !result.ok;
      if (result.ok) {
        entry.order = result.data;
        await evidence(entry);
      }
      save();
      if (entry === current && !entry.sending) render();
      changed();
    } finally {
      busy.delete(entry);
      if (dirty.delete(entry) && current === entry) refresh(true);
    }
  }

  $('orders').onchange = () => {
    select(entries[$('orders').selectedIndex]);
    refresh();
  };
  $('search').onsubmit = async event => {
    event.preventDefault();
    const id = $('query').value.trim();
    const found = entries.find(e => e.order?.orderId === id);
    if (found) { select(found); return refresh(true); }
    const result = await api('/orders/' + encodeURIComponent(id));
    if (!result.ok) {
      $('search-error').hidden = false;
      $('search-error').textContent = result.status === 404 ? 'Không tìm thấy đơn hàng.' : 'Không thể tra cứu lúc này.';
      return;
    }
    const entry = { order: result.data, calls: [] };
    await evidence(entry);
    entries.unshift(entry);
    save();
    select(entry);
    if (!terminal(entry.order)) refresh(true);
  };

  function render() {
    showJourney(current);
    const summary = $('summary');
    $('details').hidden = !current;
    $('orders').disabled = !current;
    $('orders').replaceChildren(...entries.map((e, i) =>
      new Option((e.order?.orderId || e.key.slice(0, 8)) + ' · ' + label(e), i, false, e === current)));
    if (!current) {
      summary.replaceChildren(el('h2', 'Chưa có đơn trong phiên'),
        el('p', 'Tạo đơn hàng hoặc nhập mã đơn để xem lịch sử và sổ cái.'));
      return;
    }
    const { order, key, calls, sending, ledger, before, after } = current;
    const top = el('div', null, 'row');
    const title = el('div');
    title.append(el('h2', order?.orderId || 'Yêu cầu tạo đơn'),
      el('p', 'Khách ' + (order?.customerId || current.customer) + (order ? ' · ' + money(order.totalAmount, order.currency) : '')));
    const color = order?.state === 'COMPLETED' ? 'good' : order?.state === 'FAILED' ? 'bad' : 'unknown';
    top.append(title, el('strong', label(current), 'badge ' + color));
    if (key) {
      const retry = el('button', 'Gửi lại cùng khóa');
      retry.id = 'retry';
      retry.disabled = sending;
      retry.onclick = () => send(current);
      top.append(retry);
    }
    summary.replaceChildren(top);
    const last = calls.at(-1);
    if (last && !last.ok && !sending) {
      summary.append(el('p', current.rejected ? 'Yêu cầu bị từ chối · ' + last.error :
        'Chưa nhận được kết quả lần gửi cuối. Hãy gửi lại cùng khóa để kiểm tra.', 'warning'));
    }
    if (current.stale) summary.append(el('p', 'Mất kết nối với Order. Đang hiển thị kết quả gần nhất.', 'warning'));
    if (order?.failureReason) summary.append(el('p', reasons[order.failureReason] || order.failureReason, 'bad'));
    const metrics = el('div', null, 'metrics');
    for (const [name, value] of [['Lượt gửi đơn từ tab này', calls.length], ['Số lần thu tiền', ledger?.charges],
      ['Số lần hoàn tiền', ledger?.refunds], ['Thanh toán', order?.payment.status]]) {
      const block = el('div');
      block.append(el('small', name), el('strong', value ?? '—'));
      metrics.append(block);
    }
    summary.append(metrics);

    $('history').replaceChildren();
    for (const step of order?.history || []) {
      const row = el('div', null, 'step ' + (step.state === 'FAILED' ? 'bad' : ''));
      row.append(el('span', states[step.state] || step.state), el('time', time(step.at) + step.at.slice(19, 23)));
      $('history').append(row);
    }
    if (!terminal(order)) $('history').append(el('p', sending ? 'Đang gửi yêu cầu…' :
      order ? 'Đang chờ đối soát. Tự cập nhật khi có sự kiện mới.' : 'Chưa có trạng thái đơn.'));
    if (order?.reservation) $('history').append(el('p', 'Mã giữ hàng · ' + order.reservation.reservationId));

    $('requests').replaceChildren();
    if (key) $('requests').append(el('code', 'Khóa · ' + key));
    if (calls.length) $('requests').append(table(['Giờ', 'Bản sao Order', 'HTTP', 'Thời gian', 'Kết quả'],
      calls.map(c => [time(c.at), c.via, c.status, c.durationMs == null ? null : c.durationMs + ' ms',
        c.replay ? 'Trả đơn cũ' : c.ok ? 'Tiếp nhận' : c.error])));
    else $('requests').append(el('p', 'Chưa có lần gửi nào trong phiên.'));
    $('evidence').replaceChildren(table(['SKU', 'SL', 'Giá đã chốt', 'Tồn trước', 'Tồn sau'],
      (order?.items || current.items).map((i, n) => [i.sku, i.quantity, money(i.unitPrice, order?.currency),
        before?.[n], after?.[n]])));
    if (ledger?.entries.length) {
      $('evidence').append(table(['Giao dịch', 'Loại', 'Số tiền'],
        ledger.entries.map(l => [l.paymentId, l.kind === 'charge' ? 'Thu' : 'Hoàn', money(l.amount, order.currency)])));
    } else {
      $('evidence').append(el('p', ledger ? 'Sổ cái chưa có giao dịch.' : 'Chưa đọc được sổ cái.'));
    }
    $('raw').textContent = JSON.stringify({ order, calls, ledger }, null, 2);
  }

  function recent() {
    const last = entries.find(e => e.key);
    if (!last) return null;
    return { label: label(last), shortId: last.order ? '…' + last.order.orderId.slice(-6) : '—', ledger: last.ledger };
  }
  const matches = id => Boolean(id && current?.order?.orderId === id);
  const findDemo = key => entries.find(e => (e.demo || e.scenario) === key);
  function review(key) {
    const entry = findDemo(key);
    if (!entry) return;
    select(entry);
    openTracking();
    refresh(true);
  }
  return { recent, refresh, render, updateCatalog, matches, findDemo, review,
    prepare: (key, sample) => compose({ key, sample }) };
}
