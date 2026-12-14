export const $ = id => document.getElementById(id);
export const time = value => new Date(value).toLocaleTimeString('vi-VN', { hour12: false });
export const money = (value, currency = 'VND') =>
  value == null ? '—' : value.toLocaleString('vi-VN') + ' ' + (currency === 'VND' ? '₫' : currency);

export function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function table(labels, rows) {
  const wrap = el('div', null, 'scroll');
  const grid = el('table');
  const header = grid.createTHead().insertRow();
  for (const label of labels) header.append(el('th', label));
  const body = grid.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) tr.insertCell().textContent = cell ?? '—';
  }
  wrap.append(grid);
  return wrap;
}

export async function api(path, options = {}) {
  try {
    const response = await fetch('/api' + path, options);
    const data = await response.json();
    return { ok: response.ok, status: response.status, data,
      via: response.headers.get('x-served-by'),
      requestId: response.headers.get('x-request-id'),
      attempts: response.headers.get('x-gateway-attempts'),
      replay: response.headers.get('idempotent-replayed') === 'true' };
  } catch {
    return { ok: false, data: { error: 'network_error' } };
  }
}
