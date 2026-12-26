const $ = (id) => document.getElementById(id);
const amount = (n, currency = 'VND') => `${n.toLocaleString('vi-VN')} ${currency === 'VND' ? '₫' : currency}`;
const when = (ms) => new Date(ms).toLocaleString('vi-VN', { hour12: false });
const pad = (n) => String(n).padStart(2, '0');

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `/assets/icons.svg#${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

const actions = {
  search_filter: ['Tìm kiếm và lọc', 'Nhập tên, SKU hoặc chọn bộ lọc', 'Lọc tại trình duyệt', 'Hiện sản phẩm phù hợp'],
  catalog_load: ['Tải lại', 'Gateway lấy giá và tồn kho', 'Pricing + Inventory', 'Cập nhật danh mục'],
  cart_edit: ['Thêm vào giỏ, + / −, xóa', 'Đổi số lượng tại trình duyệt', 'Tính lại tạm tính', 'Xóa báo giá cũ'],
  cart_quote: ['Báo giá giỏ hàng', 'Gateway chuyển giỏ hàng', 'Pricing đọc FileStore', 'Xác nhận tổng tiền'],
  checkout_hold: ['Đặt hàng', 'Báo giá và giữ cả giỏ', 'Mở thanh toán trong 60 giây', 'Chờ xác nhận'],
  checkout_confirm: ['Xác nhận thanh toán', 'Thanh toán mô phỏng', 'Xác nhận phiên đã giữ', 'Trừ kho, tăng số đã bán'],
  checkout_cancel: ['Hủy đơn / Hết 60 giây', 'Hủy hoặc hết hạn thanh toán', 'Inventory tự nhả hàng', 'Đóng thanh toán, giữ giỏ'],
  ttl_reserve: ['Giữ ngay / Giữ cả giỏ', 'Gửi SKU, số lượng và TTL', 'Inventory kiểm tra kho', 'Giữ hàng hoặc báo thiếu'],
  retry: ['Gửi lại cùng khóa', 'Gửi lại yêu cầu ban đầu', 'Kiểm tra khóa đã dùng', 'Trả lại kết quả cũ'],
  ttl_confirm: ['Xác nhận mua', 'Tìm phiên còn hiệu lực', 'Inventory xác nhận', 'Trừ kho, tăng số đã bán'],
  ttl_release: ['Nhả hàng / Hết hạn', 'Hủy phiên hoặc hết TTL', 'Inventory trả hàng', 'Tăng số lượng khả dụng'],
  reset_stock: ['Đặt lại kho: 1', 'Chọn sản phẩm Flash Sale', 'Inventory cập nhật kho', 'Còn 1 sản phẩm khả dụng'],
  race_reserve: ['Tranh mua A / B', 'Gửi 2 yêu cầu đồng thời', 'FileStore khóa lần lượt', 'Đối chiếu hai kết quả'],
  order_checkout: ['Thử nghiệm Order/Payment', 'Order lấy giá và giữ hàng', 'Payment thu tiền', 'Xác nhận hoặc nhả kho'],
  seller_update_price: ['Cập nhật giá / Điều chỉnh kho', 'Gửi giá hoặc tồn kho mới', 'Pricing hoặc Inventory', 'Tải lại danh mục'],
  new_product: ['Thêm sản phẩm', 'Nhập SKU, tên, giá và tồn kho', 'Lưu giá và số lượng', 'Hiện sản phẩm mới'],
  reservations_list: ['Xem phiên giữ hàng', 'Chọn trạng thái cần xem', 'Inventory đọc các phiên', 'Hiện danh sách đã lọc'],
};

const types = {
  client: ['PT-Mall', 'shopping-cart'], gateway: ['API Gateway', 'network'],
  pricing: ['Pricing', 'server'], inventory: ['Inventory', 'server'],
  'layers-pricing': ['Ứng dụng', 'layers'], 'layers-inventory': ['Ứng dụng', 'layers'],
  filestore: ['FileStore', 'database'], order: ['Order', 'receipt-text'], payment: ['Payment', 'credit-card'],
  postgres: ['Kết quả', 'database'], result: ['Kết quả', 'circle-check'],
  filter: ['Bộ lọc', 'list-filter'], cart: ['Giỏ hàng', 'shopping-cart'],
};
const states = { done: 'Đã xử lý', active: 'Đang xử lý', pending: 'Chưa ghi nhận', replayed: 'Đã dùng lại', error: 'Có lỗi' };
const orderNotes = {
  CREATED: 'Order đã tạo đơn và ghi nhận các mặt hàng.',
  PRICED: 'Đã lấy đơn giá từ Pricing và tính tổng tiền.',
  RESERVED: 'Inventory đã giữ đủ hàng cho đơn.',
  PAYMENT_PENDING: 'Đơn đang chờ kết quả thu tiền.',
  PAID: 'Đã nhận xác nhận thu tiền từ Payment.',
  COMPLETED: 'Kho đã xác nhận bán. Đơn hàng hoàn tất.',
  FAILED: 'Đơn không hoàn tất. Xem nguyên nhân và kết quả nhả hàng trong nhật ký.',
  REFUND_PENDING: 'Không xác nhận được kho sau thanh toán. Đơn đang chờ hoàn tiền.',
  REFUNDED: 'Payment đã xác nhận hoàn tiền.',
};
const eventNotes = {
  'gateway.routing': 'Gateway chọn bản sao và chuyển yêu cầu.',
  'gateway.routed': 'Gateway đã nhận phản hồi từ dịch vụ.',
  'gateway.failed': 'Gateway không chuyển được yêu cầu hoặc không nhận được phản hồi.',
  'inventory.reserved': 'Kho khóa tạm số lượng yêu cầu.',
  'inventory.confirmed': 'Kho xác nhận bán và giảm tồn kho.',
  'inventory.released': 'Kho nhả hàng đã giữ.',
  'inventory.expired': 'Kho đã thu hồi phiên quá hạn.',
  'inventory.updated': 'Đã ghi số lượng tồn kho mới.',
  'pricing.updated': 'Đã ghi đơn giá mới.',
  'payment.succeeded': 'Giao dịch thu tiền thành công.',
  'payment.failed': 'Giao dịch thanh toán thất bại.',
  'payment.refunded': 'Giao dịch hoàn tiền thành công.',
};

// Group the existing quote, hold and final Inventory events by checkout ID.
// The service still emits separate immutable actions, including automatic expiry.
const checkoutHolds = new Map();
const checkoutEnds = new Map();
function remember(flow) {
  flows.set(flow.flowId, flow);
  const final = { ttl_confirm: 'Đã xác nhận mua', ttl_expired: 'Đã hết hạn', ttl_release: 'Đã hủy' }[flow.actionType];
  if (final && flow.status === 'completed' && flow.reservationId) checkoutEnds.set(flow.reservationId, final);
  if (flow.actionType === 'ttl_reserve' && flow.reservationId && flow.orderId?.startsWith('ord_checkout_')) {
    checkoutHolds.set(flow.reservationId, flow);
  }
}

function checkoutView(f) {
  if (!f.actionType.startsWith('ttl_')) return f;
  const hold = f.actionType === 'ttl_reserve' ? f : checkoutHolds.get(f.reservationId);
  const orderId = f.orderId || hold?.orderId;
  if (!orderId?.startsWith('ord_checkout_')) return f;
  const quoteId = orderId.slice('ord_checkout_'.length);
  const quote = flows.get(quoteId);
  const stage = {
    ttl_reserve: ['Đặt hàng', 'Chờ thanh toán', 'Giữ giỏ 60 giây', 'Inventory giữ toàn bộ giỏ trong 60 giây. Người mua có thể xác nhận thanh toán mô phỏng hoặc hủy đơn.'],
    ttl_confirm: ['Xác nhận thanh toán', 'Đã xác nhận mua', 'Xác nhận bán', 'Thanh toán mô phỏng sử dụng đúng phiên đã giữ. Inventory giảm tồn và tăng số đã bán. Không thu tiền qua Payment.'],
    ttl_release: ['Hủy đơn', 'Đã hủy', 'Nhả hàng', 'Người dùng hủy phiên trước hạn. Kho trả hàng về số lượng khả dụng.'],
    ttl_expired: ['Hết hạn thanh toán', 'Đã hết hạn', 'Tự nhả hàng', 'Hết thời hạn 60 giây. Inventory trả hàng về kho. Màn hình thanh toán tự đóng, giỏ hàng được giữ lại.'],
  }[f.actionType];
  if (!stage) return f;
  const [label, state, short, detail] = stage;
  const view = { ...f, orderId, quoteId, checkout: true, label, totalAmount: quote?.totalAmount,
    currency: quote?.currency, items: quote?.items || f.items, expiresAt: hold?.expiresAt || f.expiresAt };
  if (f.status === 'completed') {
    view.orderState = state;
    view.summary = detail;
    if (f.steps) view.steps = [...f.steps.slice(0, -1), { ...f.steps.at(-1), title: label, detail, short }];
  }
  return view;
}

function relatedFlows(f) {
  return newestFirst().filter((v) => (f.raceGroupId && f.raceGroupId === v.raceGroupId)
    || (f.groupId && f.groupId === v.groupId) || (f.orderId && f.orderId === v.orderId)
    || (f.reservationId && f.reservationId === v.reservationId) || f.quoteId === v.flowId || v.quoteId === f.flowId);
}

function deadlineText(f) {
  const left = Math.ceil((f.expiresAt - Date.now()) / 1000);
  const end = checkoutEnds.get(f.reservationId);
  if (end) return end;
  if (left <= 0) return 'Thời hạn thanh toán đã kết thúc';
  return `Chờ thanh toán · ${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
}

function actionKey(f) {
  if (f.checkout) return f.actionType === 'ttl_reserve' ? 'checkout_hold'
    : f.actionType === 'ttl_confirm' ? 'checkout_confirm' : 'checkout_cancel';
  if (f.intent) return f.intent;
  if (f.replayed) return 'retry';
  return ({ ttl_expired: 'ttl_release', seller_update_stock: 'seller_update_price',
    order_lookup: 'order_checkout' })[f.actionType] || f.actionType;
}

function titleFor(f) {
  if (f.checkout) return f.label;
  if (f.guide) return actions[f.actionType][0];
  if (actionKey(f) === 'retry') return 'Gửi lại cùng khóa';
  if (f.intent === 'new_product') return 'Thêm sản phẩm · ' + (f.actionType === 'seller_update_price' ? 'Lưu giá' : 'Nhập kho');
  if (f.intent) return actions[f.intent][0];
  if (f.actionType === 'race_reserve') return 'Tranh mua · ' + f.actor;
  if (f.actionType === 'ttl_reserve') return f.path === '/inventory/reserve' ? 'Giữ ngay' : 'Giữ cả giỏ';
  if (f.actionType === 'cart_edit') return !f.quantity ? 'Xóa khỏi giỏ' : f.previousQuantity ? 'Đổi số lượng' : 'Thêm vào giỏ';
  return ({
    ttl_expired: 'Hết hạn giữ hàng', ttl_release: 'Nhả hàng', seller_update_price: 'Cập nhật giá',
    seller_update_stock: 'Điều chỉnh kho', order_lookup: 'Tra cứu đơn hàng',
  })[f.actionType] || actions[actionKey(f)]?.[0] || f.label;
}

function products(f) {
  if (f.items?.length) return f.items.map((i) => `${i.sku} × ${i.quantity}`).join(', ');
  return [f.sku, f.quantity].filter((v) => v != null).join(' × ');
}

function outcome(f) {
  if (f.status === 'running') return 'Đang xử lý';
  if (f.status === 'failed') return f.failureReason || f.errorCode || 'Thất bại';
  if (f.actionType === 'cart_quote') return 'Giá xác nhận';
  if (f.actionType === 'cart_edit') return 'Tạm tính';
  if (f.actionType === 'search_filter') return `${f.resultCount} sản phẩm phù hợp`;
  if (f.checkout && f.actionType === 'ttl_reserve') return deadlineText(f);
  if (f.orderState) return `${f.orderId} · ${f.orderState}`;
  if (f.actionType === 'ttl_expired') return 'Đã trả hàng về kho';
  if (f.actionType === 'seller_update_stock') return `${f.sku} · Còn ${f.availableStock} sản phẩm khả dụng`;
  if (f.actionType === 'seller_update_price' && f.unitPrice != null) return `${f.sku} · ${amount(f.unitPrice)}`;
  return f.summary || 'Hoàn tất';
}

function tone(f) {
  if (f.checkout && f.status === 'completed') return f.actionType === 'ttl_confirm' ? 'success' : '';
  if (f.status === 'failed') return 'error';
  if (f.status === 'running' || f.clientStatus || (f.orderState && f.orderState !== 'COMPLETED')) return '';
  return 'success';
}

function caption(f, step) {
  if (step.short) return step.short;
  const id = step.id;
  if (step.state === 'pending') return states.pending;
  if (step.state === 'error') return f.failureReason || f.errorCode || 'Có lỗi';
  if (step.state === 'replayed') return 'Dùng kết quả cũ';
  if (id === 'client') {
    if (f.actionType === 'cart_edit') return products(f);
    if (f.items?.length) return `Gửi ${f.items.length} mã sản phẩm`;
    return f.sku || f.method || 'Nhận thao tác';
  }
  if (id === 'gateway') return 'Chọn bản sao';
  if (id === 'layers-pricing') return f.actionType === 'cart_quote' ? 'Kiểm tra số lượng' : 'Kiểm tra đơn giá';
  if (id === 'layers-inventory') return ({
    reservations_list: 'Lọc phiên', ttl_confirm: 'Kiểm tra hiệu lực', ttl_release: 'Kiểm tra phiên',
    seller_update_stock: 'Kiểm tra số lượng',
  })[f.actionType] || 'Kiểm tra tồn kho';
  if (id === 'filestore') return ({
    cart_quote: 'Đọc đơn giá', catalog_load: 'Đọc giá và kho', seller_update_price: 'Lưu đơn giá',
    seller_update_stock: 'Lưu tồn kho', reservations_list: 'Đọc các phiên',
    ttl_release: 'Nhả hàng', ttl_confirm: 'Xác nhận bán', ttl_expired: 'Ghi hết hạn',
  })[f.actionType] || 'Lưu phiên giữ';
  if (id === 'postgres') return f.orderState || 'Chờ kết quả';
  if (id === 'result') return outcome(f);
  if (id === 'filter') return 'Đối chiếu danh mục';
  if (id === 'cart') return 'Tính tổng';
  if (step.index === 7) return step.title.includes('Hoàn tiền') ? 'Hoàn tiền' : step.title.includes('nhả') ? 'Nhả hàng' : 'Xác nhận bán';
  return step.instanceId || (step.state === 'active' ? 'Đang xử lý' : 'Xử lý yêu cầu');
}

function explain(f, step) {
  if (f.guide || step.short) return step.detail;
  if (step.state === 'pending') return 'Chưa có kết quả cho bước này.';
  if (step.state === 'error') return [step.detail, f.failureReason || f.errorCode].filter(Boolean).join(' · ');
  if (step.state === 'active') return 'Đang chờ kết quả xử lý của dịch vụ.';
  if (step.state === 'replayed') return step.detail;
  if (f.actionType === 'order_checkout' && step.id === 'pricing') {
    const prices = (f.items || []).filter((i) => i.unitPrice != null).map((i) =>
      `${i.sku} × ${i.quantity} với đơn giá ${amount(i.unitPrice, f.currency)}`);
    if (prices.length) return 'Order lấy giá từng sản phẩm từ Pricing. ' + prices.join(' · ');
  }
  if (f.actionType === 'order_checkout' && step.id === 'payment') {
    return `Payment xử lý khoản thu${f.totalAmount != null ? ' ' + amount(f.totalAmount, f.currency) : ''}. Khóa chống gửi trùng giúp tránh thu tiền hai lần.`;
  }
  if (step.id === 'gateway') return `Gateway chọn bản sao dịch vụ theo vòng tròn${step.instanceId ? ' và chuyển yêu cầu tới ' + step.instanceId : ''}.`;
  if (step.id === 'client' && f.path) return `PT-Mall gửi ${f.method} ${f.path}${products(f) ? ' với ' + products(f) : ''}.`;
  if (step.id === 'layers-pricing' && f.actionType === 'cart_quote') {
    return 'Pricing kiểm tra số lượng từng mã, lấy đơn giá, nhân với số lượng rồi cộng thành tổng tiền. Báo giá chưa làm thay đổi tồn kho.';
  }
  if (step.id === 'layers-inventory') return ({
    ttl_reserve: 'Kiểm tra đủ số lượng cho mọi dòng trước khi tạo một phiên giữ có thời hạn.',
    ttl_release: 'Tìm phiên theo mã, kiểm tra trạng thái rồi giải phóng hàng đã giữ.',
    ttl_confirm: 'Kiểm tra phiên còn hiệu lực trước khi giảm tồn kho và tăng số đã bán.',
    reservations_list: 'Đọc và lọc các phiên theo điều kiện đã chọn.',
    race_reserve: 'Kiểm tra lại số lượng khả dụng dưới khóa để hai yêu cầu không cùng mua sản phẩm cuối.',
    seller_update_stock: 'Kiểm tra tổng tồn kho mới trước khi ghi thay đổi.',
  })[f.actionType] || step.detail;
  return step.detail;
}

const params = new URLSearchParams(location.search);
const flows = new Map();
let current = null;
let selected = params.get('flow');
let live = !selected;
let cursor = 0;
let expanded = false;
let timer = null;
let page = 0;
const pageSize = 10;
if (params.get('orders') === '1') $('kind').value = 'orders';

function newestFirst() {
  return [...flows.values()].map(checkoutView).reverse().sort((a, b) => b.startedAt - a.startedAt);
}

function stopPlayback() {
  clearInterval(timer);
  timer = null;
  $('replay').textContent = 'Phát lại';
}

function pin() {
  live = false;
  const url = new URL(location.href);
  if (current.flowId) url.searchParams.set('flow', current.flowId);
  else url.searchParams.delete('flow');
  url.hash = '';
  history.replaceState(null, '', url);
}

function moveTo(index) {
  stopPlayback();
  pin();
  expanded = true;
  cursor = index;
  render();
}

function showFlow(f, manual = false) {
  stopPlayback();
  current = checkoutView(f);
  selected = f.flowId;
  expanded = false;
  cursor = Math.max(0, f.steps.findLastIndex((step) => step.state !== 'pending'));
  if (manual) pin();
  render();
  renderHistory();
}

async function choose(id, scroll = true) {
  live = false;
  selected = id;
  let f = flows.get(id);
  if (!f?.steps) {
    const response = await fetch('/api/flows/' + encodeURIComponent(id));
    if (selected !== id) return;
    if (!response.ok) {
      $('selection').textContent = 'Không tìm thấy bản ghi này.';
      $('pinned').hidden = false;
      return;
    }
    f = await response.json();
    if (selected !== id) return;
    remember(f);
  }
  showFlow(f, scroll);
  if (scroll) $('spotlight').scrollIntoView();
}

function selectAction(key) {
  const last = newestFirst().find((f) => actionKey(f) === key);
  if (last) return choose(last.flowId);
  const steps = actions[key].slice(1).map((detail, i) => ({
    id: ['client', 'gateway', 'result'][i], title: ['Đầu vào', 'Xử lý', 'Kết quả'][i],
    detail, state: 'guide', index: i + 1,
  }));
  showFlow({ guide: true, actionType: key, steps }, true);
  $('spotlight').scrollIntoView();
}

for (const [key, fields] of Object.entries(actions)) {
  const row = el('button', null, 'action');
  row.dataset.action = key;
  row.setAttribute('aria-pressed', 'false');
  row.append(el('strong', fields[0]));
  for (const field of fields.slice(1)) row.append(icon('arrow-right'), el('span', field));
  row.onclick = () => selectAction(key);
  $('rows').append(row);
}

$('previous').onclick = () => moveTo(cursor - 1);
$('next').onclick = () => moveTo(cursor + 1);
$('replay').onclick = () => {
  if (timer) return stopPlayback();
  moveTo(0);
  $('replay').textContent = 'Tạm dừng';
  timer = setInterval(() => {
    if (cursor < current.steps.length - 1) cursor++;
    if (cursor === current.steps.length - 1) stopPlayback();
    render();
  }, 1500);
};
$('resume').onclick = () => {
  stopPlayback();
  live = true;
  history.replaceState(null, '', '/');
  $('pinned').hidden = true;
  const latest = newestFirst()[0];
  if (latest?.steps) showFlow(latest);
  else if (latest) {
    fetch('/api/flows/' + encodeURIComponent(latest.flowId)).then((res) => res.json()).then((flow) => {
      if (live && flow.steps && newestFirst()[0]?.flowId === flow.flowId) showFlow(flow);
    });
  }
  else {
    current = null;
    selected = null;
    $('diagram').hidden = true;
    $('title').textContent = 'Sơ đồ xử lý';
    $('subtitle').textContent = 'Đang chờ thao tác trên PT-Mall.';
    for (const row of $('rows').children) row.setAttribute('aria-pressed', 'false');
    for (const id of ['previous', 'next', 'replay']) $(id).disabled = true;
  }
};

function renderResult(f) {
  const result = $('result');
  const label = el('span', f.guide ? 'Minh họa quy trình, chưa có bản ghi thực tế.' : outcome(f), 'result-label');
  if (f.checkout && f.actionType === 'ttl_reserve' && f.status === 'completed') {
    label.replaceChildren(el('span', deadlineText(f), 'deadline'));
  }
  label.prepend(icon(tone(f) === 'success' ? 'circle-check' : 'circle-alert'));
  result.className = tone(f);
  result.replaceChildren(label);
  if (f.totalAmount != null) {
    const parts = (f.items || []).filter((i) => i.unitPrice != null)
      .map((i) => amount(i.unitPrice * i.quantity, f.currency));
    if (parts.length) result.append(el('span', parts.join('  +  '), 'sum'));
    result.append(el('strong', (parts.length ? '=　' : '') + amount(f.totalAmount, f.currency)));
  }
  if (f.clientStatus) result.append(el('span', 'Trình duyệt nhận lỗi 502 do mô phỏng mất phản hồi.', 'error'));
  const related = relatedFlows(f);
  $('related').hidden = related.length < 2;
  $('related').replaceChildren(...related.reverse().map((v) => {
    const btn = el('button', `${titleFor(v)} · ${v.httpStatus || when(v.startedAt)}`);
    btn.setAttribute('aria-pressed', String(v.flowId === f.flowId));
    btn.onclick = () => choose(v.flowId);
    return btn;
  }));
}

function render() {
  const f = current;
  const key = actionKey(f);
  const step = f.steps[cursor];
  $('title').textContent = titleFor(f);
  $('subtitle').textContent = f.guide ? 'Hướng dẫn thao tác' : [
    f.path ? `${f.method} ${f.path}` : f.actionType === 'ttl_expired' ? 'Inventory' : 'Trình duyệt',
    products(f), f.ttlSeconds && `${f.ttlSeconds} giây`,
  ].filter(Boolean).join('　 · 　');
  $('diagram').hidden = false;
  $('pinned').hidden = live;
  $('selection').textContent = f.guide ? 'Đang xem hướng dẫn' : `Đang xem lại · ${when(f.startedAt)}`;
  $('previous').disabled = cursor === 0;
  $('next').disabled = cursor >= f.steps.length - 1;
  $('replay').disabled = false;
  const status = ({ 200: '200 OK', 201: '201 Created', 202: '202 Accepted' })[f.httpStatus] || f.httpStatus;
  $('progress').textContent = [`${cursor + 1} / ${f.steps.length} bước`, status, f.status === 'failed' && 'Thất bại'].filter(Boolean).join('    •    ');
  $('progress').className = tone(f);
  $('steps').style.setProperty('--count', f.steps.length);
  $('steps').classList.toggle('long', f.steps.length > 5);
  $('steps').replaceChildren(...f.steps.map((s, i) => {
    const [label, symbol] = types[s.id] || [s.title, 'server'];
    const state = s.state === 'error' ? 'error' : s.state === 'pending' ? 'pending'
      : !f.guide && i === f.steps.length - 1 ? tone(f) : '';
    const button = el('button', null, 'step ' + state);
    const top = el('span', null, 'between');
    top.append(icon(symbol), pad(i + 1));
    const name = s.title === 'Hoàn tiền' ? 'Payment' : label;
    button.append(top, el('strong', f.guide ? s.title : name), el('span', f.guide ? s.detail : caption(f, s), 'caption'));
    if (i < f.steps.length - 1) {
      const arrow = icon('arrow-right');
      arrow.classList.add('arrow');
      button.append(arrow);
    }
    if (i === cursor) button.setAttribute('aria-current', 'step');
    button.onclick = () => moveTo(i);
    return button;
  }));
  $('explanation').hidden = !expanded;
  $('explanation').replaceChildren(el('strong', `${pad(cursor + 1)} · ${step.title}`), el('p', explain(f, step)));
  renderResult(f);
  for (const row of $('rows').children) {
    const active = row.dataset.action === key;
    row.setAttribute('aria-pressed', String(active));
    let note = actions[row.dataset.action][3];
    if (active && !f.guide) {
      if (f.status === 'failed') note = outcome(f);
      else if (f.status === 'running') note = 'Đang xử lý…';
      else if (key === 'cart_quote' && f.totalAmount != null) note = `Xác nhận ${amount(f.totalAmount, f.currency)}`;
      else if (key === 'race_reserve') {
        const pair = newestFirst().filter((v) => v.raceGroupId === f.raceGroupId);
        note = pair.reverse().map((v) => `${v.actor.slice(-1)} · ${v.httpStatus || '…'}`).join(' / ');
      } else if (key === 'order_checkout') note = f.orderState || note;
      else if (key === 'search_filter') note = outcome(f);
    }
    row.lastElementChild.textContent = note;
  }
  $('log').hidden = Boolean(f.guide);
  if (!f.guide) renderLog(f);
}

function timeline(f) {
  const events = [{
    at: f.startedAt, type: 'PT-Mall', note: [titleFor(f), f.method, f.path, products(f)].filter(Boolean).join(' · '),
    detail: [f.requestId, f.filter && `Bộ lọc: ${f.filter}`, f.hasIdempotencyKey && 'Có khóa chống gửi trùng'].filter(Boolean).join(' · '),
  }];
  if (f.checkout) {
    const quote = flows.get(f.quoteId);
    if (quote?.completedAt) events.push({
      at: quote.completedAt, type: 'Pricing · Báo giá',
      note: products(quote) + ' · ' + amount(quote.totalAmount, quote.currency), detail: quote.servedBy,
    });
    const hold = checkoutHolds.get(f.reservationId);
    if (hold?.completedAt) events.push({
      at: hold.completedAt, type: 'Chờ thanh toán',
      note: 'Đã giữ toàn bộ giỏ hàng trong 60 giây. Hạn xác nhận ' + when(hold.expiresAt),
      detail: hold.reservationId,
    });
  }
  for (const h of f.history || []) {
    const observed = f.backendEvents?.find((e) => e.type === 'order.' + h.state.toLowerCase());
    events.push({ at: h.at, type: 'Order · ' + h.state, note: orderNotes[h.state] || h.state,
      detail: observed?.instanceId || 'Lịch sử trạng thái của đơn' });
  }
  for (const e of f.backendEvents || []) {
    if (f.history?.some((h) => e.type === 'order.' + h.state.toLowerCase())) continue;
    events.push({
      at: e.at, type: e.type,
      note: eventNotes[e.type] || orderNotes[e.type.split('.')[1]?.toUpperCase()] || e.type,
      detail: [e.instanceId || e.service, e.method, e.operation, e.sku, e.status && `HTTP ${e.status}`,
        e.attempt && `Lần ${e.attempt}`, e.durationMs != null && `${e.durationMs} ms`, e.error, e.replayed && 'Dùng kết quả cũ',
        e.requestId, e.reservationId].filter(Boolean).join(' · '),
    });
  }
  if (f.completedAt) events.push({
    at: f.completedAt, type: f.httpStatus ? `HTTP ${f.httpStatus}` : 'Kết quả',
    note: f.summary || outcome(f), detail: [f.servedBy, f.replayed && 'Đã trả lại kết quả cũ', f.paymentStatus,
      f.clientStatus && 'Mất phản hồi tại trình duyệt (502)'].filter(Boolean).join(' · '),
  });
  if (f.ledgerAt) events.push({
    at: f.ledgerAt, type: 'Payment · Sổ cái', note: `${f.charges} lần thu tiền · ${f.refunds} lần hoàn tiền`,
  });
  return events.sort((a, b) => a.at - b.at);
}

function renderLog(f) {
  $('log-summary').textContent = [when(f.startedAt), f.orderId, f.reservationId, f.durationMs != null && `${f.durationMs} ms`,
    f.expiresAt && `Hạn giữ: ${when(f.expiresAt)}`, f.failureReason, f.errorCode].filter(Boolean).join(' · ');
  $('step-log').replaceChildren(...f.steps.map((s, i) => {
    const row = el('button', null, 'log-line' + (cursor === i ? ' selected' : ''));
    row.append(el('strong', `${pad(i + 1)} · ${types[s.id]?.[0] || s.title}`), el('span', explain(f, s)),
      el('span', states[s.state], s.state === 'error' ? 'error' : s.state === 'done' ? 'success' : ''));
    row.onclick = () => { moveTo(i); $('spotlight').scrollIntoView(); };
    return row;
  }));
  $('events').replaceChildren(...timeline(f).map((event) => {
    const row = el('div', null, 'event');
    const time = el('time', new Date(event.at).toLocaleTimeString('vi-VN', { hour12: false, fractionalSecondDigits: 3,
      hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    time.title = when(event.at);
    const info = el('div', event.note);
    if (event.detail) info.append(el('small', event.detail));
    row.append(time, el('strong', event.type), info);
    return row;
  }));
}

$('download').onclick = () => {
  const report = { ...current, related: relatedFlows(current).filter((v) => v.flowId !== current.flowId), timeline: timeline(current), steps: current.steps.map((s) => ({ ...s, explanation: explain(current, s) })) };
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  link.download = `pt-mall-${current.flowId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function renderHistory() {
  const kind = $('kind').value;
  const query = $('query').value.trim().toLowerCase();
  const min = Number($('minimum').value);
  const seen = new Set();
  const matches = newestFirst().filter((f) => {
    if (kind === 'orders') {
      if ((!f.checkout && f.actionType !== 'order_checkout') || !f.orderId || seen.has(f.orderId)) return false;
      if (f.checkout && f.status !== 'completed') return false;
      seen.add(f.orderId);
    }
    if (kind === 'holds' && !f.actionType.startsWith('ttl_') && f.actionType !== 'race_reserve') return false;
    if (kind === 'errors' && f.status !== 'failed' && !f.clientStatus) return false;
    if (min && !(f.totalAmount >= min)) return false;
    return [titleFor(f), f.orderId, f.reservationId, f.requestId, f.orderState, products(f), f.failureReason, f.errorCode]
      .join(' ').toLowerCase().includes(query);
  });
  if ($('sort').value === 'price') matches.sort((a, b) => (b.totalAmount ?? -1) - (a.totalAmount ?? -1));
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  page = Math.min(page, pages - 1);
  const rows = matches.slice(page * pageSize, (page + 1) * pageSize).map((f) => {
    const row = el('button', null, 'record');
    const label = el('strong', titleFor(f));
    label.append(el('small', when(f.startedAt)));
    const detail = el('span', f.orderId || f.reservationId || products(f) || f.path || 'PT-Mall');
    if (f.orderId || f.reservationId) detail.append(el('small', products(f)));
    const status = el('span', f.orderState || (f.status === 'failed' ? 'Thất bại' : f.status === 'running' ? 'Đang xử lý' : 'Hoàn tất'), tone(f));
    status.append(el('small', [f.httpStatus && 'HTTP ' + f.httpStatus, f.clientStatus && 'Client 502', f.replayed && 'Gửi lại', f.failureReason].filter(Boolean).join(' · ')));
    row.append(label, detail, el('span', f.totalAmount != null ? amount(f.totalAmount, f.currency) : '—'), status);
    row.setAttribute('aria-current', String(selected === f.flowId));
    row.onclick = () => choose(f.flowId);
    return row;
  });
  $('records').replaceChildren(...(rows.length ? rows : [el('p', 'Chưa có bản ghi phù hợp.')]));
  $('count').textContent = `${matches.length} ${kind === 'orders' ? 'đơn hàng' : 'thao tác'} · Trang ${page + 1}/${pages}`;
  $('older').disabled = page === 0;
  $('newer').disabled = page + 1 === pages;
}

for (const input of document.querySelectorAll('.filters > *')) {
  input.oninput = () => { page = 0; renderHistory(); };
}
$('older').onclick = () => { page--; renderHistory(); };
$('newer').onclick = () => { page++; renderHistory(); };

async function loadHistory() {
  const response = await fetch('/api/history');
  const { flows: records, persistent } = await response.json();
  for (const f of records) {
    if (!flows.has(f.flowId)) remember(f);
  }
  $('retention').textContent = persistent
    ? 'Chọn một bản ghi để xem lại từng bước. Phát lại sơ đồ không gửi lại đơn hàng.'
    : 'Nhật ký hiện chỉ được lưu trong phiên máy chủ này.';
  renderHistory();
}

async function connect() {
  const config = await (await fetch('/api/config')).json();
  $('shop').href = config.storefrontPublicUrl;
  const stream = new EventSource('/api/stream');
  stream.onopen = () => {
    $('connection').textContent = 'Đã kết nối';
    $('connection').className = 'online';
  };
  stream.onerror = () => {
    $('connection').textContent = 'Đang kết nối lại';
    $('connection').className = '';
  };
  let first = true;
  stream.addEventListener('snapshot', async (message) => {
    for (const flow of JSON.parse(message.data).flows) remember(flow);
    await loadHistory();
    const target = live ? newestFirst()[0]?.flowId : selected;
    if (target && (first || live)) {
      if (!flows.get(target)?.steps && live) {
        const response = await fetch('/api/flows/' + encodeURIComponent(target));
        if (response.ok) flows.set(target, await response.json());
      }
      if (live && newestFirst()[0]?.flowId === target) showFlow(flows.get(target));
      else if (!live && selected === target) await choose(target, false);
    }
    if (first && ['#log', '#history'].includes(location.hash)) $(location.hash.slice(1)).scrollIntoView();
    first = false;
  });
  stream.addEventListener('flow', (message) => {
    const f = JSON.parse(message.data);
    const fresh = !flows.has(f.flowId);
    remember(f);
    if (live && (fresh || f.flowId === selected)) showFlow(f);
    else {
      if (selected === f.flowId && current && !current.guide) {
        current = checkoutView(f);
        cursor = Math.min(cursor, f.steps.length - 1);
        render();
      } else if (current && ((f.raceGroupId && current.raceGroupId === f.raceGroupId)
        || (f.orderId && current.orderId === f.orderId) || (f.groupId && current.groupId === f.groupId))) render();
      renderHistory();
    }
  });
}
connect().catch(() => { $('connection').textContent = 'Mất kết nối'; });

setInterval(() => {
  const clock = document.querySelector('#result .deadline');
  if (clock && current) clock.textContent = deadlineText(current);
}, 500);
