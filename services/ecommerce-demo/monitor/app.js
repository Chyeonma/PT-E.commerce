const $ = (id) => document.getElementById(id);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function fmtTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleTimeString('vi-VN', { hour12: false }) + '.' + String(ms % 1000).padStart(3, '0');
}

const NODE_MAP = {
  client: 'node-client',
  gateway: 'node-gateway',
  registry: 'node-registry',
  pricing: 'node-pricing',
  inventory: 'node-inventory',
  'layers-pricing': 'node-layers',
  'layers-inventory': 'node-layers',
  filestore: 'node-filestore',
  order: 'node-order',
  payment: 'node-payment',
  postgres: 'node-postgres',
};

const STATE_LABELS = {
  active: 'ĐANG XỬ LÝ',
  done: 'HOÀN TẤT',
  replayed: 'IDEMPOTENT REPLAY',
  error: 'TỪ CHỐI / LỖI',
  pending: 'CHƯA TỚI',
};

const state = {
  flows: [], // newest last
  events: [],
  topology: null,
  selectedFlowId: null,
  focusedStepIndex: 0, // 0-based index into flow.steps
  playbackTimer: null,
  requestedFlowFromUrl: new URLSearchParams(location.search).get('flow'),
};

function stopPlayback() {
  if (state.playbackTimer) {
    clearInterval(state.playbackTimer);
    state.playbackTimer = null;
  }
}

function getSelectedFlow() {
  return state.flows.find((f) => f.flowId === state.selectedFlowId) || null;
}

function selectFlow(flowId, animate = true) {
  const flow = state.flows.find((f) => f.flowId === flowId);
  if (!flow) return;
  stopPlayback();
  state.selectedFlowId = flowId;

  const steps = flow.steps || [];
  const runnableIndices = steps
    .map((s, idx) => (s.state !== 'pending' ? idx : -1))
    .filter((idx) => idx >= 0);
  const lastExecuted = runnableIndices.length ? runnableIndices[runnableIndices.length - 1] : 0;

  if (animate && $('chk-slowmo').checked && runnableIndices.length > 1) {
    let cursor = 0;
    state.focusedStepIndex = runnableIndices[0];
    renderAll();
    state.playbackTimer = setInterval(() => {
      cursor += 1;
      if (cursor >= runnableIndices.length) {
        stopPlayback();
        return;
      }
      state.focusedStepIndex = runnableIndices[cursor];
      renderSpotlightAndDiagram();
    }, 550);
  } else {
    state.focusedStepIndex = lastExecuted;
    renderAll();
  }
}

function upsertFlow(flow, isNewLive = false) {
  const idx = state.flows.findIndex((f) => f.flowId === flow.flowId);
  const wasMissing = idx < 0;
  if (wasMissing) state.flows.push(flow);
  else state.flows[idx] = flow;
  if (state.flows.length > 80) state.flows.shift();

  if (state.requestedFlowFromUrl && flow.flowId === state.requestedFlowFromUrl) {
    state.requestedFlowFromUrl = null;
    selectFlow(flow.flowId, true);
    return;
  }

  if (isNewLive) {
    // Follow the latest Web 1 action automatically; start slow-mo once completed/failed
    if (wasMissing && flow.status === 'running') {
      stopPlayback();
      state.selectedFlowId = flow.flowId;
      state.focusedStepIndex = 0;
      renderAll();
    } else if (state.selectedFlowId === flow.flowId || wasMissing) {
      selectFlow(flow.flowId, flow.status !== 'running');
    } else {
      renderHistory();
    }
  }
}

function renderSpotlightAndDiagram() {
  const flow = getSelectedFlow();

  // Clear all diagram highlights
  for (const domId of new Set(Object.values(NODE_MAP))) {
    const elNode = $(domId);
    if (elNode) elNode.classList.remove('spotlight', 'visited', 'error-node');
  }
  for (const chip of document.querySelectorAll('.replica-chip')) {
    chip.classList.remove('served');
  }

  if (!flow) {
    $('btn-prev-step').disabled = true;
    $('btn-next-step').disabled = true;
    $('btn-replay-steps').disabled = true;
    $('step-pipeline').replaceChildren();
    $('active-step-card').hidden = true;
    $('race-switcher').hidden = true;
    return;
  }

  const steps = flow.steps || [];
  const stepIdx = Math.min(Math.max(0, state.focusedStepIndex), Math.max(0, steps.length - 1));
  const currentStep = steps[stepIdx];

  $('flow-title').textContent = `${flow.label} (${flow.flowId})`;
  $('flow-summary').textContent =
    flow.summary ||
    `${flow.method || 'HTTP'} ${flow.path || ''} · Bắt đầu lúc ${fmtTime(flow.startedAt)}`;

  // Badges
  const badges = [];
  if (flow.httpStatus) {
    const cls = flow.httpStatus >= 400 ? 'bad' : flow.httpStatus === 202 ? 'warn' : 'good';
    badges.push(el('span', `HTTP ${flow.httpStatus}`, `pill ${cls}`));
  } else if (flow.status === 'running') {
    badges.push(el('span', 'ĐANG CHẠY...', 'pill warn'));
  }
  if (flow.replayed) badges.push(el('span', 'Idempotent-Replayed: true', 'pill good'));
  if (flow.servedBy) badges.push(el('span', `Replica: ${flow.servedBy}`, 'pill'));
  if (flow.durationMs != null) badges.push(el('span', `${flow.durationMs} ms`, 'pill'));
  $('flow-badges').replaceChildren(...badges);

  $('btn-prev-step').disabled = stepIdx <= 0;
  $('btn-next-step').disabled = stepIdx >= steps.length - 1;
  $('btn-replay-steps').disabled = steps.length <= 1;

  // Race switcher if part of a concurrent race pair
  if (flow.raceGroupId) {
    const siblings = state.flows.filter((f) => f.raceGroupId === flow.raceGroupId);
    if (siblings.length > 1) {
      const sw = $('race-switcher');
      sw.hidden = false;
      sw.replaceChildren(
        el('strong', '⚡ So sánh 2 luồng tranh chấp đồng thời:'),
        ...siblings.map((sib) => {
          const btn = el(
            'button',
            `${sib.actor || sib.flowId} · ${sib.httpStatus === 201 ? '✅ 201 Giữ thành công' : `❌ ${sib.httpStatus || ''} Bị chặn`} (${sib.servedBy || 'replica'})`,
            'race-tab' + (sib.flowId === flow.flowId ? ' selected' : '')
          );
          btn.type = 'button';
          btn.onclick = () => selectFlow(sib.flowId, true);
          return btn;
        })
      );
    } else {
      $('race-switcher').hidden = true;
    }
  } else {
    $('race-switcher').hidden = true;
  }

  // Horizontal step pipeline
  const pills = steps.map((st, idx) => {
    const btn = el(
      'button',
      null,
      `step-pill ${st.state}${idx === stepIdx ? ' focused' : ''}`
    );
    btn.type = 'button';
    btn.append(
      el('small', `Bước ${st.index}/${steps.length} · ${st.owner} · ${STATE_LABELS[st.state] || st.state}`),
      el('strong', st.title)
    );
    btn.onclick = () => {
      stopPlayback();
      state.focusedStepIndex = idx;
      renderSpotlightAndDiagram();
    };
    return btn;
  });
  $('step-pipeline').replaceChildren(...pills);

  // Active Step Explanation Card
  if (currentStep) {
    $('active-step-card').hidden = false;
    $('active-step-owner').textContent = `Bước ${currentStep.index}/${steps.length} · ${currentStep.owner}`;
    $('active-step-title').textContent = currentStep.title;
    $('active-step-state').textContent = STATE_LABELS[currentStep.state] || currentStep.state;
    $('active-step-detail').textContent = currentStep.detail;

    // Update 5-Layer box descriptions if current step carries layer metadata
    if (Array.isArray(currentStep.layers) && currentStep.layers.length === 5) {
      $('layers-heading').textContent =
        currentStep.id === 'layers-pricing' || currentStep.id === 'pricing'
          ? '🧩 Kiến trúc 5 Tầng Nội Bộ · Pricing Service'
          : '🧩 Kiến trúc 5 Tầng Nội Bộ · Inventory Service';
      for (const layerMeta of currentStep.layers) {
        const box = document.querySelector(`.layer-box[data-layer="${layerMeta.layer}"]`);
        if (box) {
          box.querySelector('span').textContent = `${layerMeta.role}`;
        }
      }
    }

    // Highlight visited nodes up to stepIdx, and spotlight currentStep's node!
    for (let i = 0; i <= stepIdx; i += 1) {
      const st = steps[i];
      if (st.state === 'pending') continue;
      const domId = NODE_MAP[st.id];
      const node = domId && $(domId);
      if (!node) continue;
      if (i < stepIdx) node.classList.add('visited');
      if (i === stepIdx) {
        node.classList.remove('visited');
        node.classList.add(st.state === 'error' ? 'error-node' : 'spotlight');
        if (st.id === 'gateway') $('node-registry')?.classList.add('visited');
      }
      if (st.instanceId) {
        const chip = document.querySelector(`.replica-chip[data-instance="${CSS.escape(st.instanceId)}"]`);
        if (chip) chip.classList.add('served');
      }
    }

    $('node-client-info').textContent = `${flow.method || 'HTTP'} ${flow.path || ''}${
      flow.hasIdempotencyKey ? ' · Có Idempotency-Key' : ''
    }${flow.requestId ? ' · ' + flow.requestId : ''}`;
  }
}

function renderTopology() {
  const topo = state.topology;
  if (!topo) return;

  $('node-gateway-status').textContent = topo.gatewayOk
    ? `Đang hoạt động · ${(topo.routes || []).length} tuyến định tuyến`
    : 'Chưa kết nối được API Gateway (:8080)';

  $('node-gateway-routes').replaceChildren(
    ...(topo.routes || []).map((r) =>
      el('span', `${r.prefix} → ${r.service} (${(r.instances || []).length})`, 'info-chip')
    )
  );

  const allReplicas = Object.values(topo.registry || {}).flat();
  $('node-registry-status').textContent = topo.registryOk
    ? `Đang quản lý ${allReplicas.length} bản sao đăng ký sống`
    : 'Chưa kết nối được Registry (:4000)';

  $('node-registry-summary').replaceChildren(
    ...Object.entries(topo.registry || {}).map(([svc, list]) =>
      el('span', `${svc}: ${list.length} bản sao`, 'info-chip')
    )
  );

  for (const [svcKey, containerId] of [
    ['pricing-service', 'replicas-pricing'],
    ['inventory-service', 'replicas-inventory'],
    ['order-service', 'replicas-order'],
    ['payment-service', 'replicas-payment'],
  ]) {
    const list = topo.registry?.[svcKey] || [];
    const box = $(containerId);
    if (!box) continue;
    if (!list.length) {
      box.replaceChildren(el('span', 'Chưa có bản sao đăng ký', 'info-chip'));
    } else {
      box.replaceChildren(
        ...list.map((inst) => {
          const chip = el('span', `${inst.instanceId} (TTL ${inst.ttlSeconds}s)`, 'replica-chip');
          chip.dataset.instance = inst.instanceId;
          return chip;
        })
      );
    }
  }

  // FileStore live summary
  const stockChips = (topo.stock || []).map((s) =>
    el('span', `${s.productId || s.sku}: ${s.availableStock ?? s.available} khả dụng / ${s.reservedStock ?? s.reserved} giữ`, 'info-chip')
  );
  $('filestore-snapshot').replaceChildren(...stockChips);

  renderTtlWatchList();
  renderSpotlightAndDiagram();
}

function renderTtlWatchList() {
  const reservations = (state.topology?.reservations || []).filter(
    (r) => r.status === 'ACTIVE' || r.status === 'RESERVED'
  );
  const now = Date.now();
  const active = reservations.filter((r) => {
    const exp = typeof r.expiresAt === 'number' ? r.expiresAt : Date.parse(r.expiresAt);
    return !Number.isFinite(exp) || exp > now;
  });

  $('active-ttl-count').textContent = String(active.length);
  const box = $('ttl-watch-list');
  if (!active.length) {
    box.replaceChildren(el('p', 'Hiện không có bản ghi giữ chỗ nào đang khóa kho.', 'side-note'));
    return;
  }

  const items = active.map((r) => {
    const exp = typeof r.expiresAt === 'number' ? r.expiresAt : Date.parse(r.expiresAt);
    const remMs = Math.max(0, exp - now);
    const ttlMs = (r.ttlSeconds || 30) * 1000;
    const pct = Math.min(100, Math.max(0, (remMs / ttlMs) * 100));
    const desc = Array.isArray(r.items)
      ? r.items.map((i) => `${i.sku}×${i.quantity}`).join(', ')
      : `${r.productId || r.sku}×${r.quantity}`;

    const wrap = el('div', null, 'ttl-item');
    const head = el('div', null, 'ttl-item-head');
    head.append(el('strong', `${r.reservationId} (${desc})`), el('span', `Còn ${(remMs / 1000).toFixed(1)}s`));
    const track = el('div', null, 'ttl-mini-track');
    const fill = el('div', null, 'ttl-mini-fill');
    fill.style.width = `${pct}%`;
    track.append(fill);
    wrap.append(head, track);
    return wrap;
  });
  box.replaceChildren(...items);
}

function renderHistory() {
  $('flows-count').textContent = String(state.flows.length);
  const box = $('flow-history-list');
  if (!state.flows.length) {
    box.replaceChildren(el('p', 'Chưa có thao tác nào. Hãy bấm mua/giữ hàng ở Web 1!', 'side-note'));
    return;
  }

  const rows = state.flows
    .slice()
    .reverse()
    .map((f) => {
      const btn = el(
        'button',
        null,
        'history-item' + (f.flowId === state.selectedFlowId ? ' active' : '')
      );
      btn.type = 'button';
      const top = el('div', null, 'history-top');
      const statusText = f.httpStatus
        ? `HTTP ${f.httpStatus}${f.replayed ? ' · Replay' : ''}`
        : 'Đang chạy';
      top.append(el('strong', f.label), el('span', statusText));
      const sub = el(
        'div',
        `${fmtTime(f.startedAt)} · ${f.servedBy || f.path || ''} · ${f.durationMs != null ? f.durationMs + 'ms' : '...'}`,
        'history-sub'
      );
      btn.append(top, sub);
      btn.onclick = () => selectFlow(f.flowId, true);
      return btn;
    });
  box.replaceChildren(...rows);
}

function renderRawEvents() {
  const list = $('raw-events-list');
  const recent = state.events.slice(-40).reverse();
  if (!recent.length) {
    list.replaceChildren(el('li', 'Chưa có sự kiện nội bộ từ microservice.'));
    return;
  }
  list.replaceChildren(
    ...recent.map((ev) => {
      const li = el('li');
      const detail = [ev.type, ev.sku, ev.orderId, ev.reservationId, ev.status && `HTTP ${ev.status}`]
        .filter(Boolean)
        .join(' · ');
      li.append(el('span', detail), el('code', ev.instanceId || fmtTime(ev.at)));
      return li;
    })
  );
}

function renderAll() {
  renderHistory();
  renderSpotlightAndDiagram();
  renderRawEvents();
}

async function fetchTopology() {
  try {
    const res = await fetch('/api/topology');
    if (res.ok) {
      state.topology = await res.json();
      renderTopology();
    }
  } catch {
    // Retry on next event or manual refresh
  }
}

async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.storefrontPublicUrl) $('open-storefront').href = cfg.storefrontPublicUrl;
    }
  } catch {
    // Keep default
  }
}

// Controls
$('btn-prev-step').onclick = () => {
  stopPlayback();
  state.focusedStepIndex = Math.max(0, state.focusedStepIndex - 1);
  renderSpotlightAndDiagram();
};

$('btn-next-step').onclick = () => {
  const flow = getSelectedFlow();
  if (!flow) return;
  stopPlayback();
  state.focusedStepIndex = Math.min((flow.steps || []).length - 1, state.focusedStepIndex + 1);
  renderSpotlightAndDiagram();
};

$('btn-replay-steps').onclick = () => {
  if (state.selectedFlowId) selectFlow(state.selectedFlowId, true);
};

$('btn-refresh-topo').onclick = () => fetchTopology();

// Tick TTL bars smoothly on Web 2
let hadActiveTtl = false;
setInterval(() => {
  const reservations = state.topology?.reservations || [];
  const now = Date.now();
  const anyActive = reservations.some((r) => {
    if (r.status !== 'ACTIVE' && r.status !== 'RESERVED') return false;
    const exp = typeof r.expiresAt === 'number' ? r.expiresAt : Date.parse(r.expiresAt);
    return Number.isFinite(exp) && exp > now;
  });
  if (anyActive || hadActiveTtl) {
    renderTtlWatchList();
    if (hadActiveTtl && !anyActive) fetchTopology();
    hadActiveTtl = anyActive;
  }
}, 250);

// Live SSE Subscription
let topoDebounce = null;
function scheduleTopologyRefresh() {
  if (topoDebounce) return;
  topoDebounce = setTimeout(() => {
    topoDebounce = null;
    fetchTopology();
  }, 180);
}

function connectSse() {
  const es = new EventSource('/api/stream');
  es.onopen = () => {
    $('sse-status').textContent = '● SSE Trực tiếp';
    $('sse-status').classList.remove('offline');
    fetchTopology();
  };
  es.addEventListener('snapshot', (msg) => {
    const snap = JSON.parse(msg.data);
    state.flows = snap.flows || [];
    state.events = snap.events || [];
    if (state.requestedFlowFromUrl && state.flows.some((f) => f.flowId === state.requestedFlowFromUrl)) {
      const target = state.requestedFlowFromUrl;
      state.requestedFlowFromUrl = null;
      selectFlow(target, true);
    } else if (state.flows.length && !state.selectedFlowId) {
      selectFlow(state.flows[state.flows.length - 1].flowId, false);
    } else {
      renderAll();
    }
  });
  es.addEventListener('flow', (msg) => {
    const flow = JSON.parse(msg.data);
    upsertFlow(flow, true);
    if (flow.status !== 'running') scheduleTopologyRefresh();
  });
  es.addEventListener('backend_event', (msg) => {
    const ev = JSON.parse(msg.data);
    state.events.push(ev);
    if (state.events.length > 200) state.events.shift();
    renderRawEvents();
    if (
      ev.type.startsWith('registry.') ||
      ev.type.startsWith('inventory.') ||
      ev.type.startsWith('pricing.')
    ) {
      scheduleTopologyRefresh();
    }
  });
  es.onerror = () => {
    $('sse-status').textContent = '● Đang kết nối lại...';
    $('sse-status').classList.add('offline');
  };
}

await loadConfig();
await fetchTopology();
connectSse();
