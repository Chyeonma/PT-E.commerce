import { $, api, el, money, table, time } from './ui.js';
import { setupTrace, labels } from './trace.js';
import { setupOrders } from './orders.js';
import { setupGuide } from './guide.js';

const names = {
  gateway: 'Gateway', registry: 'Registry', order: 'Order',
  pricing: 'Pricing', inventory: 'Inventory', payment: 'Payment',
};
const captions = {
  gateway: 'Định tuyến', registry: 'Danh bạ', order: 'Điều phối đơn hàng',
  pricing: 'Bảng giá', inventory: 'Tồn kho', payment: 'Thanh toán',
};
const backends = ['order', 'pricing', 'inventory', 'payment'];
const instances = id => state.registry?.[id + '-service'] ?? [];
const state = {};
const lastEvent = {};
const failed = new Set();
const fields = { gateway: 'Gateway', registry: 'Registry', routes: 'định tuyến', prices: 'bảng giá', stock: 'tồn kho' };
let selectedService;

for (const [id, name] of Object.entries(names)) {
  const node = el('button', null, 'node');
  node.id = id;
  // Only fixed service names and icon IDs belong in this template.
  node.innerHTML = `
    <span class="identity">
      <span class="node-title"><span class="tile"><svg class="icon"><use href="#icon-${id}"/></svg></span>${name}</span>
      <span class="caption">${captions[id]}</span>
      <span class="status" id="${id}-status">Đang kiểm tra</span>
    </span>
    <span class="feed" id="${id}-feed"></span>
    <svg class="icon expand" aria-hidden="true"><use href="#icon-arrow"/></svg>`;
  node.onclick = () => openService(id);
  (backends.includes(id) ? $('topology') : $('edge')).append(node);
}

function feed(id, rows) {
  const list = $(id + '-feed');
  list.replaceChildren();
  for (const [title, value] of rows) {
    const line = el('span', null, 'line');
    line.append(el('span', title), el('b', value));
    list.append(line);
  }
}

function status(id, label, ok) {
  const tag = $(id + '-status');
  tag.textContent = label;
  tag.className = 'status ' + (ok ? 'good' : 'unknown');
}

function renderOverview() {
  const { registry, routes, prices, stock, gateway } = state;
  const replicas = Object.values(registry ?? {}).flat();
  const total = replicas.length;
  const directoryOk = registry && !failed.has('registry');
  const gatewayOk = gateway && !failed.has('gateway');
  $('warning').hidden = !failed.size;
  $('warning').textContent = 'Chưa đọc được ' + [...failed].map(k => fields[k]).join(', ') +
    '. Dữ liệu hiển thị có thể đã cũ. Bấm Cập nhật để thử lại.';
  status('gateway', gatewayOk ? 'Đang hoạt động' : 'Mất kết nối', gatewayOk);
  status('registry', directoryOk ? total + ' bản sao' : 'Mất kết nối', directoryOk);
  feed('gateway', [[routes ? routes.length + ' tuyến' : 'Chưa có dữ liệu', '']]);
  const heartbeat = Math.max(...replicas.map(r => Date.parse(r.lastHeartbeat)));
  feed('registry', [[Number.isFinite(heartbeat) ? 'Nhịp lúc đọc ' + time(heartbeat) : 'Chưa có nhịp', '']]);
  for (const id of backends) {
    const count = instances(id).length;
    status(id, directoryOk ? count + ' bản sao đăng ký' : 'Chưa rõ đăng ký', directoryOk && count > 0);
  }
  const recent = orders.recent();
  $('client-info').textContent = recent ? 'Lần gửi gần nhất · ' + recent.label : 'Chọn sản phẩm và tình huống thanh toán';
  feed('order', recent ? [['Đơn gần nhất', recent.shortId], ['Trạng thái', recent.label]] :
    lastEvent.order ?? [['Chưa có đơn trong phiên', '']]);
  const preview = (products, format) => products?.length
    ? products.slice(0, 3).map(p => [p.productId, format(p)]) : [[products ? 'Chưa có sản phẩm' : 'Chưa có dữ liệu', '']];
  feed('pricing', preview(prices, p => money(p.unitPrice, p.currency)));
  feed('inventory', preview(stock, p => p.available + ' khả dụng'));
  feed('payment', recent?.ledger ? [['Đơn gần nhất', recent.shortId], ['Thu tiền', recent.ledger.charges + ' lần'],
    ['Hoàn tiền', recent.ledger.refunds + ' lần']] : recent ? [['Chưa đọc được sổ cái', '']] :
    lastEvent.payment ?? [['Chưa có giao dịch trong phiên', '']]);
  if (!$('overview').hidden) $('subtitle').textContent = '6 dịch vụ' + (registry ? '  ·  ' + total + ' bản sao nghiệp vụ đã đăng ký' : '');
  if (!$('scenarios').hidden) renderGuide();
  if ($('inspect').open) { trace.refreshReplicas(); inspect(); }
  draw();
}

function openService(id, replica, orderId) {
  selectedService = id;
  trace.selectService(id, replica, orderId);
  inspect();
  $('inspect').showModal();
  $('inspect').scrollTop = 0;
}

function openOrder(orderId) {
  $('inspect').close();
  showPage(true);
  $('query').value = orderId;
  $('search').requestSubmit();
  $('summary').scrollIntoView({ block: 'nearest' });
}

function serviceInstances(id) {
  return id === 'registry' ? Object.values(state.registry ?? {}).flat() : instances(id);
}

function inspect() {
  const id = selectedService;
  $('service-title').textContent = names[id] + ' · ' + captions[id];
  const info = $('service-info');
  info.replaceChildren(el('p', $(id + '-status').textContent));
  if (id === 'gateway') {
    if (state.routes) info.append(table(['Tuyến', 'Dịch vụ', 'Bản sao trong Gateway'],
      state.routes.map(r => [r.prefix, r.service, r.instances.map(i => i.instanceId).join(' · ') || '—'])));
    else info.append(el('p', 'Không đọc được danh sách tuyến.'));
    return;
  }
  const selected = $('replica').value;
  const replicas = serviceInstances(id).filter(r => !selected || r.instanceId === selected);
  if (selected && !replicas.length) info.append(el('p', 'Bản sao này không có trong lần đọc Registry gần nhất.', 'unknown'));
  if (replicas.length) info.append(table(['Bản sao', 'Địa chỉ', 'Heartbeat', 'TTL'],
    replicas.map(r => [r.instanceId, r.endpoint, time(r.lastHeartbeat), r.ttlSeconds + ' s'])));
  if (id === 'inventory' && state.stock) info.append(el('h2', 'Tồn kho dùng chung'), table(['SKU', 'Tên sản phẩm', 'Tồn', 'Đang giữ', 'Khả dụng'],
    state.stock.map(p => [p.sku, p.name, p.onHand, p.reserved, p.available])));
  if (id === 'pricing' && state.prices) info.append(el('h2', 'Bảng giá dùng chung'), table(['SKU', 'Tên sản phẩm', 'Đơn giá'],
    state.prices.map(p => [p.productId, p.name, money(p.unitPrice, p.currency)])));
  if (id === 'order' || id === 'payment') {
    const open = el('button', 'Theo dõi đơn và sổ cái →');
    open.onclick = () => { $('inspect').close(); showPage(true); };
    info.append(open);
  }
}

function showPage(track, demo = false) {
  $('overview').hidden = track || demo;
  $('scenarios').hidden = !demo;
  $('new').hidden = demo;
  $('tracking').hidden = !track;
  $('title').textContent = demo ? 'Kịch bản demo' : track ? 'Theo dõi đơn hàng' : 'Tổng quan hệ thống';
  $('subtitle').textContent = demo ? 'Chọn một tình huống, gửi đơn rồi đối chiếu với dữ liệu thực tế.' :
    track ? 'Lịch sử xử lý và kết quả từng lần gửi' : '';
  for (const id of ['track', 'home', 'demo']) $(id).removeAttribute('aria-current');
  $(demo ? 'demo' : track ? 'track' : 'home').setAttribute('aria-current', 'page');
  window.scrollTo(0, 0);
  if (track) orders.render();
  else renderOverview();
}

for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close();
$('home').onclick = () => showPage(false);
$('track').onclick = () => showPage(true);
$('demo').onclick = $('change-case').onclick = () => showPage(false, true);
const trace = setupTrace({ names, openService, openOrder, instances: serviceInstances, inspect });
const orders = setupOrders(state, () => showPage(true), renderOverview, trace.showJourney);
const renderGuide = setupGuide(state, orders);

const sources = {
  gateway: ['/health', data => data.status === 'ok'],
  registry: ['/services', data => data],
  routes: ['/gateway/routes', data => data.routes],
  prices: ['/pricing/prices', data => data.products.sort((a, b) =>
    a.productId.localeCompare(b.productId, 'en', { numeric: true, ignorePunctuation: true }))],
  stock: ['/inventory/stock', data => data.products],
};
const all = [...Object.keys(sources), 'order'];
const pending = new Set();
let refreshing = false;
let scheduled;

// Collapse bursts of notifications, including changes arriving during a snapshot.
function requestUpdate(keys, immediate = false) {
  for (const key of keys) pending.add(key);
  if (refreshing) return;
  if (immediate) {
    clearTimeout(scheduled);
    flush();
  } else if (!scheduled) scheduled = setTimeout(flush, 120);
}

async function flush() {
  scheduled = null;
  refreshing = true;
  $('refresh').disabled = true;
  try {
    do {
      const keys = [...pending];
      pending.clear();
      await Promise.all(keys.map(async key => {
        if (key === 'order') return orders.refresh(true);
        const [path, project] = sources[key];
        const result = await api(path);
        if (result.ok) {
          state[key] = project(result.data);
          failed.delete(key);
        } else failed.add(key);
      }));
      if (keys.includes('prices') || keys.includes('stock')) orders.updateCatalog();
      if (keys.length === all.length) $('updated').textContent = 'Kiểm tra lúc ' + time(Date.now());
      renderOverview();
    } while (pending.size);
  } finally {
    refreshing = false;
    $('refresh').disabled = false;
  }
}

function onEvent(event, historical = false) {
  const [service, action] = event.type.split('.');
  const description = [labels[action], event.method, event.service, event.status, event.sku, event.count]
    .filter(Boolean).join(' · ');
  const item = el('li');
  const at = time(event.at) + '.' + String(event.at % 1000).padStart(3, '0');
  const detail = el('span', description);
  if (/^ord_[\w-]+$/.test(event.orderId)) {
    const link = el('button', event.orderId, 'event-order');
    link.onclick = () => openOrder(event.orderId);
    detail.append(' · ', link);
  }
  item.append(el('time', at), el('strong', names[service]), detail,
    el('code', event.instanceId || '—'));
  const log = $('events');
  log.prepend(item);
  if (log.childElementCount > 100) log.lastElementChild.remove();
  $('latest').textContent = [time(event.at), names[service], detail.textContent].join(' · ');
  if (historical) return;
  trace.update([event]);
  const node = $(service);
  node.classList.add('active');
  node.onanimationend = () => node.classList.remove('active');

  if (service === 'gateway' && action === 'started') requestUpdate(all);
  if (service === 'registry') {
    const keys = ['registry', 'routes'];
    if (event.service === 'inventory-service') keys.push('stock');
    if (event.service === 'pricing-service') keys.push('prices');
    if (event.service === 'order-service' || event.service === 'payment-service') keys.push('order');
    requestUpdate(keys);
  }
  if (service === 'inventory') requestUpdate(['stock']);
  if (service === 'pricing') requestUpdate(['prices']);
  if (service === 'order' || service === 'payment') {
    if (event.orderId) {
      lastEvent[service] = [['Sự kiện gần nhất', '…' + event.orderId.slice(-6)], [labels[action], time(event.at)]];
      if (!orders.recent()) feed(service, lastEvent[service]);
    }
    if (orders.matches(event.orderId)) requestUpdate(['order']);
  }
}

let stream;
let disconnectedTimer;
function connection(text, color) {
  $('online').textContent = text;
  $('online').className = color;
}
function disconnected() {
  $('disconnected').hidden = false;
  if (disconnectedTimer) return;
  if (!$('updated').textContent) requestUpdate(all, true);
  connection('Đang kết nối lại', 'unknown');
  disconnectedTimer = setTimeout(() => connection('Mất kết nối', 'bad'), 6000);
}
function connect() {
  stream?.close();
  stream = new EventSource('/api/events');
  stream.onopen = () => {
    clearTimeout(disconnectedTimer);
    disconnectedTimer = null;
    $('disconnected').hidden = true;
    connection('Trực tiếp', 'good');
    trace.update([], true);
    $('events').replaceChildren();
    $('latest').textContent = 'Chưa có sự kiện';
    // Subscribe first, then read current state, including changes missed offline.
    requestUpdate(all, true);
  };
  stream.addEventListener('history', message => {
    const history = JSON.parse(message.data);
    trace.update(history, true);
    for (const event of history.slice(-100)) onEvent(event, true);
  });
  stream.onmessage = message => onEvent(JSON.parse(message.data));
  stream.onerror = disconnected;
}
$('refresh').onclick = () => {
  requestUpdate(all, true);
  if (stream.readyState === EventSource.CLOSED) connect();
};
window.addEventListener('offline', disconnected);
window.addEventListener('online', connect);
window.addEventListener('pagehide', () => stream.close());
window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
connect();
// Read-only entry points for presenting an existing run or opening the picker.
const requestedOrder = new URLSearchParams(location.search).get('order');
if (/^ord_[\w-]+$/.test(requestedOrder)) openOrder(requestedOrder);
else if (location.hash === '#demo') showPage(false, true);

// Route lines exclusively through the gap between the two columns.
function draw() {
  const board = $('topology').getBoundingClientRect();
  const layer = $('paths');
  layer.replaceChildren();
  if ($('overview').hidden || window.innerWidth <= 760) return;
  function box(id) {
    const r = $(id).getBoundingClientRect();
    return { x: r.left - board.left, y: r.top - board.top, right: r.right - board.left,
      bottom: r.bottom - board.top, cx: r.left + r.width / 2 - board.left,
      cy: r.top + r.height / 2 - board.top };
  }
  function line(path, dotted = false) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    node.setAttribute('d', path);
    if (dotted) node.setAttribute('class', 'dotted');
    else node.setAttribute('marker-end', 'url(#arrow)');
    layer.append(node);
  }
  const client = box('client'), gateway = box('gateway'), registry = box('registry'), order = box('order');
  line(`M${gateway.cx} ${client.bottom} V${gateway.y - 4}`);
  line(`M${gateway.cx} ${gateway.bottom} V${order.y - 4}`);
  if (instances('order').length) line(`M${registry.cx} ${order.y} V${registry.bottom}`, true);
  for (const id of ['pricing', 'inventory', 'payment']) {
    const target = box(id);
    const gap = target.x - order.right;
    if (instances(id).length) {
      line(`M${registry.right} ${registry.cy - 16} C${registry.right + gap * .4} ${registry.cy - 16}
        ${target.x - gap * .4} ${target.cy - 20} ${target.x} ${target.cy - 20}`, true);
    }
    const y = order.cy + ({ pricing: -30, inventory: 0, payment: 30 })[id];
    line(`M${order.right} ${y} C${order.right + gap * .46} ${y}
      ${target.x - gap * .46} ${target.cy + 15} ${target.x - 5} ${target.cy + 15}`);
  }
}
new ResizeObserver(draw).observe($('topology'));
