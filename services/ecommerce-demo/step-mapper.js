'use strict';

const ACTION_CATALOG = {
  search_filter: { title: 'Tìm kiếm và lọc', category: 'local', focus: 'client' },
  cart_edit: { title: 'Thay đổi giỏ hàng', category: 'local', focus: 'client' },
  ttl_expired: { title: 'Hết hạn giữ hàng', category: 'local', focus: 'person2' },
  catalog_load: {
    title: 'Đồng bộ danh mục Giá & Tồn kho',
    focus: 'person2',
    category: 'catalog',
  },
  cart_quote: {
    title: 'Báo giá giỏ hàng (Pricing Service)',
    focus: 'person2',
    category: 'pricing',
  },
  ttl_reserve: {
    title: 'Giữ hàng tạm thời Soft-State (TTL)',
    focus: 'person2',
    category: 'inventory',
  },
  ttl_confirm: {
    title: 'Xác nhận giữ hàng & trừ tồn kho',
    focus: 'person2',
    category: 'inventory',
  },
  ttl_release: {
    title: 'Hủy giữ hàng & giải phóng tồn kho',
    focus: 'person2',
    category: 'inventory',
  },
  race_reserve: {
    title: 'Tranh mua đồng thời sản phẩm cuối cùng',
    focus: 'person2',
    category: 'inventory',
  },
  reservations_list: {
    title: 'Tra cứu danh sách giữ hàng Soft-State',
    focus: 'person2',
    category: 'inventory',
  },
  seller_update_price: {
    title: 'Kênh Người Bán: Cập nhật giá sản phẩm',
    focus: 'person2',
    category: 'pricing',
  },
  seller_update_stock: {
    title: 'Kênh Người Bán: Điều chỉnh tồn kho',
    focus: 'person2',
    category: 'inventory',
  },
  order_checkout: {
    title: 'Đặt đơn hàng & Thanh toán trọn gói (Saga)',
    focus: 'full',
    category: 'order',
  },
  order_lookup: {
    title: 'Tra cứu trạng thái đơn hàng & sổ cái',
    focus: 'person3',
    category: 'order',
  },
};

const PRICING_LAYERS = [
  { layer: 'config', file: 'pricing-config.js · seed-products.js', role: 'Cấu hình biến môi trường & danh mục mặc định' },
  { layer: 'api', file: 'pricing-router.js', role: 'Định tuyến HTTP /pricing/* & chuẩn hóa phản hồi JSON' },
  { layer: 'application', file: 'pricing-service.js', role: 'Điều phối listPrices, getPrice, quoteCart, upsertPrice' },
  { layer: 'domain', file: 'price-rules.js · pricing-error.js', role: 'Kiểm tra ràng buộc đơn giá & tính tổng thuần hàm' },
  { layer: 'infrastructure', file: 'file-pricing-repository.js', role: 'Đọc/ghi nguyên tử qua FileStore & phát sự kiện' },
];

const INVENTORY_LAYERS = [
  { layer: 'config', file: 'inventory-config.js · seed-stock.js', role: 'Cấu hình TTL giữ hàng & tồn kho khởi tạo' },
  { layer: 'api', file: 'inventory-router.js', role: 'Nhận HTTP /inventory/* & trích xuất Idempotency-Key' },
  { layer: 'application', file: 'inventory-service.js', role: 'Điều phối reserve, reserveItems, confirm, release, sweep' },
  { layer: 'domain', file: 'reservation-rules.js · stock-calculator.js', role: 'Quét hết hạn TTL soft-state & tính available = total - reserved' },
  { layer: 'infrastructure', file: 'file-inventory-repository.js', role: 'Khóa độc quyền FileStore (.lock) trên volume dùng chung' },
];

function errorExplanation(flow) {
  const code = flow.errorCode || flow.failureReason || '';
  if (code === 'insufficient_stock' || code === 'out_of_stock') {
    return 'Từ chối 409: Không đủ tồn khả dụng — khóa FileStore ngăn bán lố thành công';
  }
  if (code === 'reservation_expired') {
    return 'Từ chối 409: Bản ghi giữ hàng đã quá hạn TTL Soft-State và tự giải phóng';
  }
  if (code === 'reservation_released') {
    return 'Từ chối 409: Phiếu giữ hàng đã được hủy/nhả trước đó';
  }
  if (code === 'idempotency_key_mismatch') {
    return 'Từ chối 422: Idempotency-Key bị dùng lại với dữ liệu nghiệp vụ khác';
  }
  if (code === 'idempotency_key_required') {
    return 'Từ chối 400: Yêu cầu bắt buộc phải đính kèm Idempotency-Key';
  }
  if (code === 'payment_declined') {
    return 'Từ chối 402: Thẻ thanh toán bị từ chối — kích hoạt nhả hàng đã giữ';
  }
  if (flow.httpStatus === 502 || flow.httpStatus === 503) {
    return `Lỗi hạ tầng HTTP ${flow.httpStatus}: Không kết nối được bản sao dịch vụ (${code || 'upstream_unavailable'})`;
  }
  return `Lỗi nghiệp vụ (${code || 'HTTP ' + (flow.httpStatus || 'error')})`;
}

function findDownstreamInstance(events = [], serviceName, operation) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev.service === serviceName && (!operation || ev.operation === operation) && ev.instanceId) {
      return ev.instanceId;
    }
  }
  return null;
}

function applyDirectStates(steps, flow) {
  if (flow.status === 'running') {
    const routed = (flow.backendEvents || []).some((e) => e.type === 'gateway.routing' || e.type === 'gateway.routed');
    return steps.map((step, idx) => {
      if (idx === 0) return { ...step, state: 'done' };
      if (idx === 1) return { ...step, state: routed ? 'done' : 'active' };
      if (idx === 2) return { ...step, state: routed ? 'active' : 'pending' };
      return { ...step, state: 'pending' };
    });
  }

  if (flow.status === 'failed') {
    // Rejected before Gateway forwarded to a backend replica
    if (!flow.servedBy) {
      return steps.map((step, idx) => {
        if (idx === 0) return { ...step, state: 'done' };
        if (idx === 1) return { ...step, state: 'error', detail: errorExplanation(flow) };
        return { ...step, state: 'pending' };
      });
    }
    // Reached replica & domain/FileStore check rejected it cleanly
    return steps.map((step, idx) => {
      if (idx < steps.length - 1) return { ...step, state: 'done' };
      return { ...step, state: 'error', detail: errorExplanation(flow) };
    });
  }

  // Completed
  return steps.map((step, idx) => {
    if (flow.replayed && idx === steps.length - 1) {
      return {
        ...step,
        state: 'replayed',
        detail: 'Idempotent-Replayed: true · Trả lại kết quả đã lưu trong FileStore, không ghi trùng',
      };
    }
    return { ...step, state: 'done' };
  });
}

function buildPricingSteps(flow) {
  const replica = flow.servedBy || findDownstreamInstance(flow.backendEvents, 'pricing-service');
  const attemptsNote = flow.gatewayAttempts > 1 ? ` · Thử lại lần ${flow.gatewayAttempts}` : '';
  const steps = [
    {
      id: 'client',
      tier: 'client',
      owner: 'Client',
      title: 'Web 1 (PT-Mall) gửi yêu cầu Định giá',
      detail: `${flow.method || 'POST'} ${flow.path || '/pricing/quote'}${flow.sku ? ' · SKU ' + flow.sku : ''}`,
      instanceId: null,
      layers: null,
    },
    {
      id: 'gateway',
      tier: 'access',
      owner: 'Người 1',
      title: 'API Gateway định tuyến & cân bằng tải Round-Robin',
      detail: `Khớp tuyến /pricing → tra cứu Service Registry → chọn ${replica || 'pricing-service'}${attemptsNote}`,
      instanceId: replica,
      layers: null,
    },
    {
      id: 'pricing',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Bản sao Stateless Pricing Service xử lý',
      detail: replica ? `Bản sao phục vụ: ${replica} (không giữ trạng thái phiên trong RAM)` : 'Đang chọn bản sao pricing-service',
      instanceId: replica,
      layers: null,
    },
    {
      id: 'layers-pricing',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Đi qua kiến trúc 5 tầng Pricing Module',
      detail: 'api/pricing-router → application/pricing-service → domain/price-rules → infrastructure/file-pricing-repository',
      instanceId: replica,
      layers: PRICING_LAYERS,
    },
    {
      id: 'filestore',
      tier: 'storage',
      owner: 'Người 2',
      title: 'Đồng bộ FileStore trên Shared Volume',
      detail: flow.actionType === 'seller_update_price'
        ? 'Chiếm khóa FileStore (.lock) → ghi nguyên tử tmp + rename lên /data/pricing.json'
        : 'Đọc bảng giá nhất quán giữa mọi bản sao qua FileStore (/data/pricing.json)',
      instanceId: null,
      layers: null,
    },
  ];
  return applyDirectStates(steps, flow).map((s, i) => ({ index: i + 1, ...s }));
}

function buildInventorySteps(flow) {
  const replica = flow.servedBy || findDownstreamInstance(flow.backendEvents, 'inventory-service');
  const attemptsNote = flow.gatewayAttempts > 1 ? ` · Đổi bản sao (${flow.gatewayAttempts} lượt)` : '';
  const keyNote = flow.hasIdempotencyKey ? ' · Đính kèm Idempotency-Key' : '';
  const ttlNote = flow.ttlSeconds ? ` (TTL ${flow.ttlSeconds}s)` : '';
  const steps = [
    {
      id: 'client',
      tier: 'client',
      owner: 'Client',
      title: flow.actor ? `${flow.actor} trên Web 1 gửi yêu cầu Tồn kho` : 'Web 1 (PT-Mall) gửi yêu cầu Tồn kho',
      detail: `${flow.method || 'POST'} ${flow.path || '/inventory'}${flow.sku ? ' · SKU ' + flow.sku : ''}${ttlNote}${keyNote}`,
      instanceId: null,
      layers: null,
    },
    {
      id: 'gateway',
      tier: 'access',
      owner: 'Người 1',
      title: 'API Gateway định tuyến & phân tải Round-Robin',
      detail: `Khớp tuyến /inventory → tra cứu Registry → chuyển tới ${replica || 'inventory-service'}${attemptsNote}`,
      instanceId: replica,
      layers: null,
    },
    {
      id: 'inventory',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Bản sao Stateless Inventory Service tiếp nhận',
      detail: replica ? `Bản sao phục vụ: ${replica}${flow.reservationId ? ' · Mã ' + flow.reservationId : ''}` : 'Đang chờ bản sao inventory-service',
      instanceId: replica,
      layers: null,
    },
    {
      id: 'layers-inventory',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Kiến trúc 5 tầng Inventory & Soft-State TTL',
      detail: 'api/inventory-router → application/inventory-service → domain/reservation-rules (quét TTL) → infrastructure',
      instanceId: replica,
      layers: INVENTORY_LAYERS,
    },
    {
      id: 'filestore',
      tier: 'storage',
      owner: 'Người 2',
      title: 'Giao dịch nguyên tử FileStore (Lockdir + Atomic Write)',
      detail: 'FileStore chiếm khóa /data/inventory.json.lock → tuần tự hóa truy cập đồng thời & ghi nguyên tử',
      instanceId: null,
      layers: null,
    },
  ];
  return applyDirectStates(steps, flow).map((s, i) => ({ index: i + 1, ...s }));
}

function buildCatalogSteps(flow) {
  const pricingReplica = flow.pricingServedBy || findDownstreamInstance(flow.backendEvents, 'pricing-service');
  const inventoryReplica = flow.inventoryServedBy || flow.servedBy || findDownstreamInstance(flow.backendEvents, 'inventory-service');
  const doneState = flow.status === 'failed' ? 'error' : flow.status === 'running' ? 'pending' : 'done';
  const steps = [
    {
      index: 1,
      id: 'client',
      tier: 'client',
      owner: 'Client',
      title: 'Web 1 (PT-Mall) tải danh mục sản phẩm thực',
      detail: 'Gọi song song GET /pricing/prices và GET /inventory/stock',
      instanceId: null,
      layers: null,
      state: 'done',
    },
    {
      index: 2,
      id: 'gateway',
      tier: 'access',
      owner: 'Người 1',
      title: 'API Gateway tra cứu Registry & chia tải 2 dịch vụ',
      detail: 'Round-Robin đồng thời tới nhóm bản sao Pricing và Inventory',
      instanceId: null,
      layers: null,
      state: flow.status === 'running' ? 'active' : flow.status === 'failed' && !pricingReplica && !inventoryReplica ? 'error' : 'done',
    },
    {
      index: 3,
      id: 'pricing',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Pricing Service trả bảng giá sản phẩm',
      detail: pricingReplica ? `Phục vụ bởi ${pricingReplica} (5 tầng Pricing)` : 'Đọc bảng giá từ Pricing Service',
      instanceId: pricingReplica,
      layers: PRICING_LAYERS,
      state: doneState,
    },
    {
      index: 4,
      id: 'inventory',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Inventory Service quét hết hạn TTL & tính tồn khả dụng',
      detail: inventoryReplica ? `Phục vụ bởi ${inventoryReplica} · available = onHand - reserved` : 'Tính tồn kho thực tế',
      instanceId: inventoryReplica,
      layers: INVENTORY_LAYERS,
      state: doneState,
    },
    {
      index: 5,
      id: 'filestore',
      tier: 'storage',
      owner: 'Người 2',
      title: 'Đọc nhất quán từ Shared FileStore',
      detail: 'Đồng bộ từ /data/pricing.json và /data/inventory.json trên volume dùng chung',
      instanceId: null,
      layers: null,
      state: doneState,
    },
  ];
  return steps;
}

function buildOrderSagaSteps(flow) {
  const events = flow.backendEvents || [];
  const orderReplica = flow.servedBy || findDownstreamInstance(events, 'order-service');
  const pricingReplica = findDownstreamInstance(events, 'pricing-service', 'price');
  const reserveReplica = findDownstreamInstance(events, 'inventory-service', 'reserve');
  const paymentReplica = findDownstreamInstance(events, 'payment-service', 'charge');
  const confirmReplica =
    findDownstreamInstance(events, 'inventory-service', 'confirm') ||
    findDownstreamInstance(events, 'inventory-service', 'release');

  const reason = flow.failureReason || flow.errorCode || '';
  const orderState = flow.orderState || (flow.status === 'completed' ? 'COMPLETED' : null);

  if (flow.actionType === 'order_lookup') {
    const base = [
      {
        id: 'client',
        tier: 'client',
        owner: 'Client',
        title: 'Web 1 tra cứu chi tiết đơn hàng & sổ cái',
        detail: `GET /orders/${flow.orderId || '...'} & GET /payments/_ledger`,
        instanceId: null,
        layers: null,
      },
      {
        id: 'gateway',
        tier: 'access',
        owner: 'Người 1',
        title: 'API Gateway định tuyến tới Order & Payment',
        detail: `Round-Robin chọn ${orderReplica || 'order-service'}`,
        instanceId: orderReplica,
        layers: null,
      },
      {
        id: 'order',
        tier: 'orchestration',
        owner: 'Người 3',
        title: 'Order Service đọc lịch sử chuyển trạng thái',
        detail: orderState ? `Trạng thái đơn: ${orderState}` : 'Đọc snapshot đơn hàng',
        instanceId: orderReplica,
        layers: null,
      },
      {
        id: 'postgres',
        tier: 'storage',
        owner: 'Người 3',
        title: 'PostgreSQL trả dữ liệu đơn & sổ cái thanh toán',
        detail: 'Đối chiếu bảng orders và payment_ledger',
        instanceId: null,
        layers: null,
      },
    ];
    return applyDirectStates(base, flow).map((s, i) => ({ index: i + 1, ...s }));
  }

  // Full POST /orders Saga orchestration
  let pricingState = 'done';
  let reserveState = 'done';
  let paymentState = 'done';
  let confirmState = 'done';
  let finalState = 'done';
  let confirmTitle = 'Bước 4 Saga: Inventory xác nhận giữ hàng (ConfirmReservation)';
  let confirmDetail = `${confirmReplica || 'inventory-service'} trừ onHand, tăng soldStock trong FileStore`;

  if (flow.status === 'running') {
    const hasPriced = events.some((e) => e.type === 'order.priced');
    const hasReserved = events.some((e) => e.type === 'order.reserved' || e.type === 'inventory.reserved');
    const hasPaid = events.some((e) => e.type === 'order.paid' || e.type === 'payment.succeeded');
    pricingState = hasPriced ? 'done' : 'active';
    reserveState = hasReserved ? 'done' : hasPriced ? 'active' : 'pending';
    paymentState = hasPaid ? 'done' : hasReserved ? 'active' : 'pending';
    confirmState = hasPaid ? 'active' : 'pending';
    finalState = 'pending';
  } else if (!flow.servedBy && flow.status === 'failed') {
    pricingState = 'pending';
    reserveState = 'pending';
    paymentState = 'pending';
    confirmState = 'pending';
    finalState = 'pending';
  } else if (orderState === 'FAILED' || flow.status === 'failed') {
    if (reason === 'unknown_product') {
      pricingState = 'error';
      reserveState = 'pending';
      paymentState = 'pending';
      confirmState = 'pending';
      finalState = 'error';
    } else if (reason === 'out_of_stock') {
      pricingState = 'done';
      reserveState = 'error';
      paymentState = 'pending';
      confirmState = 'pending';
      finalState = 'error';
    } else if (reason === 'payment_declined') {
      pricingState = 'done';
      reserveState = 'done';
      paymentState = 'error';
      confirmTitle = 'Bước bù Saga: Inventory nhả hàng đã giữ (ReleaseReservation)';
      confirmDetail = `${confirmReplica || 'inventory-service'} giải phóng tồn kho về available ngay lập tức`;
      confirmState = 'done';
      finalState = 'error';
    } else {
      finalState = 'error';
    }
  } else if (orderState === 'REFUNDED') {
    confirmTitle = 'Bước bù Saga: Giữ hàng hết hạn TTL → Hoàn tiền (RefundPayment)';
    confirmDetail = 'Kho từ chối confirm (409 reservation_expired) → Order gọi Payment hoàn tiền';
    confirmState = 'error';
    finalState = 'replayed';
  } else if (flow.replayed) {
    finalState = 'replayed';
  }

  const gatewayFailed = !flow.servedBy && flow.status === 'failed';

  return [
    {
      index: 1,
      id: 'client',
      tier: 'client',
      owner: 'Client',
      title: 'Web 1 (PT-Mall) gửi đơn đặt hàng',
      detail: `POST /orders · Đính kèm Idempotency-Key chống đặt trùng${flow.orderId ? ' · ' + flow.orderId : ''}`,
      instanceId: null,
      layers: null,
      state: 'done',
    },
    {
      index: 2,
      id: 'gateway',
      tier: 'access',
      owner: 'Người 1',
      title: 'API Gateway định tuyến tới Order Orchestrator',
      detail: gatewayFailed
        ? errorExplanation(flow)
        : `Tra cứu Registry → Round-Robin chọn ${orderReplica || 'order-service'}`,
      instanceId: orderReplica,
      layers: null,
      state: gatewayFailed ? 'error' : 'done',
    },
    {
      index: 3,
      id: 'order',
      tier: 'orchestration',
      owner: 'Người 3',
      title: 'Order Orchestrator khởi chạy quy trình Saga',
      detail: orderReplica
        ? `${orderReplica} kiểm tra khóa và trạng thái đơn trước khi điều phối`
        : 'Chờ Order Service điều phối',
      instanceId: orderReplica,
      layers: null,
      state: gatewayFailed ? 'pending' : 'done',
    },
    {
      index: 4,
      id: 'pricing',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Bước 1 Saga: Gọi Pricing Service chốt giá (GetPrice)',
      detail: `Order gọi qua Gateway → ${pricingReplica || 'pricing-service'} đọc giá từ FileStore`,
      instanceId: pricingReplica,
      layers: PRICING_LAYERS,
      state: pricingState,
    },
    {
      index: 5,
      id: 'inventory',
      tier: 'domain',
      owner: 'Người 2',
      title: 'Bước 2 Saga: Gọi Inventory giữ cả giỏ hàng (ReserveStock TTL)',
      detail:
        reserveState === 'error'
          ? 'Từ chối 409 out_of_stock tại FileStore — dừng đơn ngay, không thu tiền khách'
          : `Order gọi qua Gateway → ${reserveReplica || 'inventory-service'} khóa hàng nguyên tử với TTL`,
      instanceId: reserveReplica,
      layers: INVENTORY_LAYERS,
      state: reserveState,
    },
    {
      index: 6,
      id: 'payment',
      tier: 'orchestration',
      owner: 'Người 3',
      title: 'Bước 3 Saga: Gọi Payment thu tiền lũy đẳng (ChargePayment)',
      detail:
        paymentState === 'error'
          ? 'Từ chối 402 payment_declined — chuyển sang bước bù giải phóng hàng giữ chỗ'
          : `Order gửi khóa <orderId>:pay qua Gateway → ${paymentReplica || 'payment-service'} ghi sổ cái`,
      instanceId: paymentReplica,
      layers: null,
      state: paymentState,
    },
    {
      index: 7,
      id: 'inventory',
      tier: 'domain',
      owner: 'Người 2',
      title: confirmTitle,
      detail: confirmDetail,
      instanceId: confirmReplica,
      layers: INVENTORY_LAYERS,
      state: confirmState,
    },
    {
      index: 8,
      id: 'postgres',
      tier: 'storage',
      owner: 'Người 2 & 3',
      title: 'Ghi nhận kết quả đơn hàng',
      detail: flow.replayed
        ? `Idempotent-Replayed: true · Trả đơn ${orderState || 'COMPLETED'} đã lưu, không trừ tiền/kho lần 2`
        : `Trạng thái đơn: ${orderState || 'chưa nhận kết quả'}`,
      instanceId: null,
      layers: null,
      state: finalState,
    },
  ];
}

function buildFlowSteps(flow) {
  const info = ACTION_CATALOG[flow.actionType] || ACTION_CATALOG.catalog_load;
  if (info.category === 'local') {
    const labels = {
      search_filter: [
        ['client', 'PT-Mall', 'Nhận tên, mã SKU hoặc bộ lọc được chọn.'],
        ['filter', 'Bộ lọc', 'Đối chiếu tên và SKU với danh mục đang có trên trình duyệt.'],
        ['result', 'Kết quả', `Hiển thị ${flow.resultCount} sản phẩm phù hợp.`],
      ],
      cart_edit: [
        ['client', 'PT-Mall', `Đổi số lượng ${flow.sku} từ ${flow.previousQuantity} thành ${flow.quantity}.`],
        ['cart', 'Giỏ hàng', 'Nhân số lượng với đơn giá từng mặt hàng và cộng các dòng còn lại.'],
        ['result', 'Tạm tính', 'Xóa báo giá cũ. Thao tác này chưa giữ hàng hay trừ kho.'],
      ],
      ttl_expired: [
        ['inventory', 'Inventory', 'Kiểm tra thời hạn của các phiên đang giữ.'],
        ['filestore', 'FileStore', 'Chuyển phiên quá hạn sang EXPIRED và lưu thay đổi.'],
        ['result', 'Khả dụng', 'Hàng chưa xác nhận được trả lại kho để khách khác có thể mua.'],
      ],
    };
    return labels[flow.actionType].map(([id, title, detail], i) => ({
      id, title, detail, index: i + 1, state: flow.status === 'running' ? 'active' : 'done',
      tier: flow.actionType === 'ttl_expired' ? 'domain' : 'client',
    }));
  }
  if (info.category === 'pricing') return buildPricingSteps(flow);
  if (info.category === 'inventory') return buildInventorySteps(flow);
  if (info.category === 'order') {
    const steps = buildOrderSagaSteps(flow);
    if (flow.actionType !== 'order_checkout') return steps;
    if (flow.replayed) {
      const lookup = steps.slice(0, 3);
      lookup[2].title = 'Order đối chiếu khóa đã sử dụng';
      lookup[2].detail = 'Đọc lại đơn đã lưu. Không tạo thêm đơn cho cùng một yêu cầu.';
      return [...lookup, { ...steps.at(-1), index: 4, state: 'replayed' }];
    }
    if (flow.history?.length && flow.orderState !== 'COMPLETED') {
      const reached = new Set(flow.history.map((entry) => entry.state));
      for (const event of flow.backendEvents || []) {
        if (event.type.startsWith('order.')) reached.add(event.type.slice(6).toUpperCase());
      }
      const failed = flow.orderState === 'FAILED';
      const progress = ['PRICED', 'RESERVED', 'PAID'];
      let stopped = false;
      for (const [i, state] of progress.entries()) {
        steps[i + 3].state = reached.has(state) ? 'done' : stopped ? 'pending' : failed ? 'error' : 'active';
        if (!reached.has(state)) stopped = true;
      }
      const release = (flow.backendEvents || []).some((e) => e.type === 'inventory.released' ||
        (e.operation === 'release' && e.status === 200));
      if (release) {
        steps[6].state = 'done';
        steps[6].title = 'Inventory nhả hàng';
        steps[6].detail = 'Kho đã giải phóng phiên giữ hàng của đơn.';
      } else if (stopped) steps[6].state = 'pending';
      else steps[6].state = 'active';
      if (reached.has('REFUND_PENDING')) {
        steps[6].state = reached.has('REFUNDED') ? 'done' : 'active';
        steps[6].title = 'Hoàn tiền';
        steps[6].detail = 'Kho không xác nhận được phiên sau khi thu tiền. Order yêu cầu Payment hoàn tiền.';
      }
      steps[7].state = failed ? 'error' : reached.has('REFUNDED') ? 'done' : 'pending';
    }
    return steps;
  }
  return buildCatalogSteps(flow);
}

module.exports = {
  ACTION_CATALOG,
  PRICING_LAYERS,
  INVENTORY_LAYERS,
  buildFlowSteps,
};
