import { $, el, money, time } from './ui.js';
import { setupExplanation } from './guide.js';

export const labels = {
  registered: 'Đã đăng ký', deregistered: 'Đã hủy đăng ký', expired: 'Hết hạn',
  started: 'Đã khởi động', routing: 'Đang chuyển', routed: 'Đã chuyển', failed: 'Thất bại',
  updated: 'Đã cập nhật', released: 'Đã nhả hàng', confirmed: 'Đã xác nhận hàng',
  reserved: 'Đã giữ hàng', succeeded: 'Đã thu tiền', refunded: 'Đã hoàn tiền',
  created: 'Đã nhận đơn', priced: 'Đã chốt giá', payment_pending: 'Chờ thanh toán',
  paid: 'Đã thanh toán', completed: 'Đã hoàn tất', refund_pending: 'Chờ hoàn tiền',
};

const operations = {
  create: 'Tạo đơn', lookup: 'Tra cứu đơn', price: 'Lấy giá', reserve: 'Giữ hàng',
  confirm: 'Xác nhận hàng', release: 'Nhả hàng', charge: 'Thu tiền', refund: 'Hoàn tiền',
  priceUpdate: 'Đổi giá', request: 'Gọi dịch vụ',
};
const timestamp = ms => time(ms) + '.' + String(ms % 1000).padStart(3, '0');
const problem = row => row.action === 'failed' || row.status >= 400 || row.action === 'expired';
const issue = row => problem(row) || row.attempt > 1 || row.replayed;
const matches = (row, id) => row.source === id || row.target === id;

// A retry at the Gateway keeps callId. A new call from Order has a different callId.
// The first POST may only reveal its orderId in the response. Never join by timestamp.
export function buildRows(events) {
  const orders = new Map();
  const rows = new Map();
  for (const event of events) {
    const [source, action] = event.type.split('.');
    const target = event.service?.replace(/-service$/, '');
    const key = event.callId ? event.callId + '/' + event.attempt : 'event/' + event.id;
    if (event.callId && event.orderId) orders.set(event.callId, event.orderId);
    if (action === 'routing' && rows.has(key)) continue;
    rows.set(key, { ...event, source, action, target, key, start: event.startedAt ?? event.at });
  }
  for (const row of rows.values()) row.orderId ??= orders.get(row.callId);
  return [...rows.values()].sort((a, b) => a.start - b.start || a.id - b.id);
}

function outcome(row) {
  if (row.error) return ['bad', row.error === 'no_available_instance' ? 'Không có bản sao' :
    row.error === 'registry_unavailable' ? 'Lỗi Registry' : row.error === 'ETIMEDOUT' ? 'Quá hạn' : 'Lỗi kết nối'];
  if (row.status) return [problem(row) ? 'bad' : row.status === 202 ? 'unknown' : 'good',
    'HTTP ' + row.status + (row.replayed ? ' · Trả kết quả cũ' : '')];
  if (row.action === 'routing') return ['unknown', 'Chờ phản hồi'];
  if (problem(row)) return ['bad', labels[row.action]];
  if (row.action.endsWith('_pending')) return ['unknown', 'Đang chờ'];
  return ['good', 'Đã ghi nhận'];
}

export function setupTrace({ names, openOrder, openService, instances, inspect }) {
  const explain = setupExplanation();
  let entry;
  let events = [];
  let rows = [];
  let order;
  let service;
  let tab;
  let limit;
  let frame;

  function rowView(row, journey) {
    const details = el('details', null, 'trace-row');
    details.dataset.key = row.key;
    const summary = el('summary');
    const serviceId = names[row.target] ? row.target : row.source;
    const title = row.operation ? operations[row.operation] : labels[row.action];
    const label = [title, row.sku, row.attempt > 1 && 'Thử lại lần ' + (row.attempt - 1)].filter(Boolean).join(' · ');
    const name = el('strong', names[serviceId]);
    const [color, status] = outcome(row);
    const text = el('span', label);
    text.append(el('small', [journey ? row.instanceId : row.orderId, !journey && row.instanceId]
      .filter(Boolean).join(' · ')));
    summary.append(el('time', timestamp(row.start)), name, text,
      el('span', status, color), el('time', row.durationMs == null ? '—' : row.durationMs + ' ms'));
    const body = el('div', null, 'trace-body');
    const fields = [
      ['Nguồn', names[row.source]], ['Bản sao', row.instanceId], ['Mã đơn', row.orderId],
      ['Thời điểm', new Date(row.start).toLocaleDateString('vi-VN') + ' ' + timestamp(row.start)],
      ['Phương thức', row.method], ['Mã yêu cầu', row.requestId], ['Lần chuyển', row.attempt || null],
      ['Kết quả', status], ['Mã lỗi', row.error], ['Mã giữ hàng', row.reservationId],
      ['Số lượng', row.count], ['SKU', row.sku],
    ];
    if (journey && ['create', 'reserve'].includes(row.operation)) {
      fields.push(['Giỏ hàng', order.items.map(i => i.sku + ' × ' + i.quantity).join(', ')]);
    }
    if (journey && ['charge', 'refund'].includes(row.operation)) {
      fields.push(['Số tiền của đơn', money(order.totalAmount, order.currency)]);
    }
    if (journey && row.source === 'order') {
      if (row.action === 'priced') fields.push(['Giá đã chốt', money(order.totalAmount, order.currency)]);
      if (row.action === 'failed') fields.push(['Lý do', order.failureReason]);
      if (row.action === 'reserved') fields.push(['Mã giữ hàng', order.reservation?.reservationId]);
      if (['paid', 'refunded'].includes(row.action)) fields.push(['Mã thanh toán', order.payment?.paymentId]);
    }
    for (const [key, value] of fields) {
      if (value == null) continue;
      const field = el('div');
      field.append(el('small', key), el('span', value));
      body.append(field);
    }
    if (journey) {
      const jump = el('button', 'Xem ' + names[serviceId] + ' →');
      jump.onclick = () => openService(serviceId, row.instanceId, row.orderId);
      body.append(jump);
    } else if (/^ord_[\w-]+$/.test(row.orderId)) {
      const jump = el('button', 'Theo dõi đơn →');
      jump.onclick = () => openOrder(row.orderId);
      body.append(jump);
    }
    details.append(summary, body);
    return details;
  }

  function display(list, data, journey) {
    const expanded = new Set([...list.querySelectorAll('details[open]')].map(d => d.dataset.key));
    const focus = list.contains(document.activeElement) && document.activeElement.closest('details');
    const control = document.activeElement.tagName;
    list.replaceChildren(...data.map(row => {
      const view = rowView(row, journey);
      view.open = expanded.has(row.key);
      return view;
    }));
    if (focus) {
      const row = [...list.children].find(item => item.dataset.key === focus.dataset.key);
      row?.querySelector(control)?.focus({ preventScroll: true });
    }
    if (!data.length) list.append(el('p', 'Chưa có sự kiện phù hợp trong lịch sử gần đây.', 'empty'));
  }

  function showJourney(current) {
    entry = current;
    const selected = current?.order;
    explain(current, rows);
    if (selected?.orderId !== order?.orderId) {
      $('journey-filter').value = '';
      $('journey-list').replaceChildren();
    }
    order = selected;
    $('journey').hidden = !order;
    if (!order) return;
    const data = rows.filter(r => r.orderId === order.orderId);
    const calls = data.filter(r => r.callId);
    const filter = $('journey-filter').value;
    $('journey-note').textContent = calls.length + ' lượt qua Gateway · ' +
      calls.filter(r => r.attempt > 1).length + ' lần đổi bản sao · ' +
      data.filter(problem).length + ' bước báo lỗi' +
      (events.length >= 500 ? ' · Chỉ có 500 sự kiện hệ thống gần nhất' : '');
    display($('journey-list'), filter === 'issues' ? data.filter(issue) : filter === 'calls' ? calls : data, true);
  }

  function renderLog() {
    if (tab === 'overview') return;
    const query = $('log-filter').value.trim().toLowerCase();
    const replica = $('replica').value;
    const data = rows.filter(r => matches(r, service) &&
      (tab === 'registry' ? r.source === 'registry' : r.source !== 'registry') &&
      (!replica || r.instanceId === replica) && (!$('issues').checked || issue(r)) &&
      (!query || [r.orderId, r.requestId].some(value => value?.toLowerCase().includes(query)))).reverse();
    $('log-count').textContent = 'Hiển thị ' + Math.min(limit, data.length) + ' / ' + data.length + ' hoạt động gần nhất';
    display($('log-list'), data.slice(0, limit), false);
    $('more').hidden = data.length <= limit;
  }

  function refreshReplicas(value = $('replica').value) {
    const ids = new Set([...instances(service).map(i => i.instanceId),
      ...rows.filter(r => matches(r, service)).map(r => r.instanceId).filter(Boolean)]);
    if (value) ids.add(value);
    const select = $('replica');
    if (select.length !== ids.size + 1 || [...ids].some(id => ![...select.options].some(o => o.value === id))) {
      select.replaceChildren(new Option('Tất cả bản sao', ''), ...[...ids].sort().map(id => new Option(id, id)));
    }
    select.value = value;
  }

  function selectTab(next) {
    tab = next;
    limit = 25;
    for (const key of ['overview', 'activity', 'registry']) {
      $(key + '-tab').setAttribute('aria-pressed', String(tab === key));
    }
    $('service-info').hidden = tab !== 'overview';
    $('service-log').hidden = tab === 'overview';
    $('replica').hidden = service === 'gateway' && tab === 'overview';
    $('log-filter').hidden = tab === 'registry';
    $('issues').parentElement.hidden = tab === 'registry';
    if (tab === 'registry') {
      $('log-filter').value = '';
      $('issues').checked = false;
    }
    renderLog();
  }

  function selectService(id, replica, orderId) {
    service = id;
    $('log-filter').value = orderId || '';
    $('issues').checked = false;
    $('registry-tab').hidden = id === 'gateway';
    $('activity-tab').hidden = id === 'registry';
    $('log-list').replaceChildren();
    refreshReplicas(replica || '');
    selectTab(orderId ? 'activity' : 'overview');
  }

  $('journey-filter').onchange = () => showJourney(entry);
  $('replica').onchange = () => { inspect(); limit = 25; renderLog(); };
  $('log-filter').oninput = $('issues').onchange = () => { limit = 25; renderLog(); };
  $('more').onclick = () => { limit += 25; renderLog(); };
  for (const key of ['overview', 'activity', 'registry']) $(key + '-tab').onclick = () => selectTab(key);

  function update(batch, replace = false) {
    events = replace ? batch : events.concat(batch).slice(-500);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      rows = buildRows(events);
      if (!$('tracking').hidden) showJourney(entry);
      if ($('inspect').open) {
        refreshReplicas();
        renderLog();
      }
    });
  }
  return { selectService, update, showJourney, refreshReplicas };
}
