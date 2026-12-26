'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { sendJson, readJson, jsonHandler } = require('../../packages/service-kit');
const { createFlowHub } = require('./flow-hub');

const STATIC_ASSETS = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/styles.css', 'text/css; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
  ['/trace.js', 'text/javascript; charset=utf-8'],
  ['/trace.css', 'text/css; charset=utf-8'],
  ['/trace.html', 'text/html; charset=utf-8'],
  ['/assets/icons.svg', 'image/svg+xml'],
  ['/assets/inter-latin.woff2', 'font/woff2'],
  ['/assets/inter-vietnamese.woff2', 'font/woff2'],
  ['/assets/keyboard.jpg', 'image/jpeg'],
  ['/assets/mouse.jpg', 'image/jpeg'],
  ['/assets/monitor.jpg', 'image/jpeg'],
  ['/assets/dock.jpg', 'image/jpeg'],
  ['/assets/gpu.jpg', 'image/jpeg'],
]);

const FORWARDED_HEADERS = ['x-request-id', 'x-served-by', 'x-gateway-attempts', 'idempotent-replayed'];
const MAX_BODY = 1024 * 1024;

function newReqId() {
  return `req_${crypto.randomBytes(5).toString('hex')}`;
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const err = new Error('Payload exceeds 1 MiB');
      err.status = 413;
      err.code = 'body_too_large';
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function safeJsonParse(buffer) {
  if (!buffer || buffer.length === 0) return {};
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    return {};
  }
}

function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
  );
}

function invalidBrowserOrigin(req) {
  if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return false;
  if (!req.headers.origin) return false;
  return req.headers.origin !== `http://${req.headers.host}`;
}

async function serveStaticAsset(dirName, pathname, res) {
  const target = pathname === '/' ? '/index.html' : pathname;
  if (!STATIC_ASSETS.has(target)) return false;
  try {
    const base = target.startsWith('/assets/') ? 'storefront' : dirName;
    const content = await fs.readFile(path.join(__dirname, base, target));
    if (target.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=3600');
    res.writeHead(200, { 'Content-Type': STATIC_ASSETS.get(target) });
    res.end(content);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') {
      sendJson(res, 404, { error: 'asset_not_found', asset: target });
      return true;
    }
    throw err;
  }
}

async function fetchJsonSafe(url, options = {}) {
  const res = await fetch(url, options);
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { res, data };
}

function mergeCatalogProducts(prices = [], stock = []) {
  const byId = new Map();
  for (const p of prices) {
    const sku = p.productId || p.sku;
    if (!sku) continue;
    byId.set(sku, {
      sku,
      productId: sku,
      name: p.name || sku,
      unitPrice: p.unitPrice ?? 0,
      currency: p.currency || 'VND',
      totalStock: 0,
      onHand: 0,
      reservedStock: 0,
      reserved: 0,
      availableStock: 0,
      available: 0,
      soldStock: 0,
    });
  }
  for (const s of stock) {
    const sku = s.productId || s.sku;
    if (!sku) continue;
    const prev = byId.get(sku) || {
      sku,
      productId: sku,
      name: s.name || sku,
      unitPrice: 0,
      currency: 'VND',
    };
    const total = s.totalStock ?? s.onHand ?? 0;
    const reserved = s.reservedStock ?? s.reserved ?? 0;
    const available = s.availableStock ?? s.available ?? Math.max(0, total - reserved);
    byId.set(sku, {
      ...prev,
      name: prev.name || s.name || sku,
      totalStock: total,
      onHand: total,
      reservedStock: reserved,
      reserved,
      availableStock: available,
      available,
      soldStock: s.soldStock ?? 0,
    });
  }
  return [...byId.values()].sort((a, b) =>
    a.sku.localeCompare(b.sku, 'en', { numeric: true, ignorePunctuation: true })
  );
}

function applyForwardedHeaders(res, upstreamRes, flowId) {
  for (const h of FORWARDED_HEADERS) {
    if (upstreamRes.headers.has(h)) {
      res.setHeader(h, upstreamRes.headers.get(h));
    }
  }
  if (flowId) res.setHeader('x-flow-id', flowId);
}

function extractGatewayMeta(upstreamRes, data) {
  const servedBy = upstreamRes.headers.get('x-served-by') || data?.instanceId || undefined;
  const gatewayService = upstreamRes.headers.get('x-gateway-service') || data?.service || undefined;
  const attemptsRaw = Number(upstreamRes.headers.get('x-gateway-attempts') || 1);
  const gatewayAttempts = Number.isSafeInteger(attemptsRaw) && attemptsRaw > 0 ? attemptsRaw : 1;
  const replayed = upstreamRes.headers.get('idempotent-replayed') === 'true' || data?.replayed === true;
  return { servedBy, gatewayService, gatewayAttempts, replayed };
}

function createDemoServers({
  gatewayUrl = 'http://127.0.0.1:8080',
  registryUrl = 'http://127.0.0.1:4000',
  storefrontPublicUrl = 'http://127.0.0.1:4200',
  monitorPublicUrl = 'http://127.0.0.1:4201',
  historyFile,
  hub = createFlowHub({ historyFile }),
} = {}) {
  const gateway = gatewayUrl.replace(/\/+$/, '');
  const registry = registryUrl.replace(/\/+$/, '');

  async function proxyTracked({
    res,
    actionType,
    label,
    actor,
    method,
    upstreamPath,
    headers = {},
    rawBody,
    flowMeta = {},
    timeoutMs = 15000,
    dropResponse = false,
    summarize,
  }) {
    const requestId = newReqId();
    const flow = hub.startFlow({
      actionType,
      label,
      actor,
      method,
      path: upstreamPath,
      requestId,
      ...flowMeta,
    });

    const reqHeaders = { ...headers, 'x-request-id': requestId };
    try {
      const { res: upstream, data } = await fetchJsonSafe(`${gateway}${upstreamPath}`, {
        method,
        headers: reqHeaders,
        body: rawBody,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const gwMeta = extractGatewayMeta(upstream, data);
      const errorCode = upstream.status >= 400 ? data?.error || `http_${upstream.status}` : undefined;
      const summary = summarize ? summarize(upstream.status, data, gwMeta) : undefined;

      hub.completeFlow(flow.flowId, {
        httpStatus: upstream.status,
        ...gwMeta,
        errorCode,
        orderId: data?.orderId === headers['idempotency-key'] ? flowMeta.orderId : data?.orderId || flowMeta.orderId,
        orderState: data?.state,
        failureReason: data?.failureReason || undefined,
        reservationId: data?.reservationId || data?.reservation?.reservationId || flowMeta.reservationId,
        expiresAt: Date.parse(data?.expiresAt || data?.reservation?.expiresAt) || data?.expiresAt,
        items: data?.items || (data?.productId && data?.quantity ? [data] : undefined),
        history: data?.history,
        paymentStatus: data?.payment?.status,
        totalAmount: data?.totalAmount ?? data?.totalPrice,
        currency: data?.currency,
        availableStock: data?.availableStock,
        clientStatus: dropResponse && upstream.ok ? 502 : undefined,
        summary,
      });

      if (dropResponse && upstream.ok) {
        res.setHeader('x-flow-id', flow.flowId);
        return sendJson(res, 502, {
          error: 'demo_response_lost',
          message: 'Mô phỏng mất kết nối mạng sau khi Server đã xử lý — hãy thử gửi lại cùng Idempotency-Key',
        });
      }

      applyForwardedHeaders(res, upstream, flow.flowId);
      return sendJson(res, upstream.status, data);
    } catch (err) {
      const isTimeout = err.name === 'TimeoutError';
      const status = isTimeout ? 504 : 502;
      const code = isTimeout ? 'upstream_timeout' : 'upstream_unavailable';
      hub.completeFlow(flow.flowId, {
        httpStatus: status,
        errorCode: code,
        failed: true,
        summary: `Không kết nối được API Gateway (${code})`,
      });
      res.setHeader('x-flow-id', flow.flowId);
      return sendJson(res, status, { error: code, message: err.message });
    }
  }

  // ==================== WEB 1: E-COMMERCE STOREFRONT (:4200) ====================
  const storefrontServer = http.createServer(
    jsonHandler(async (req, res) => {
      setSecurityHeaders(res);
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');

      if (pathname === '/favicon.ico') return res.writeHead(204).end();
      if (req.method === 'GET' && (await serveStaticAsset('storefront', pathname, res))) return;
      if (req.method === 'GET' && pathname === '/api/stream') return hub.subscribeSse(res);
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { storefrontPublicUrl, monitorPublicUrl });
      }
      if (!pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not_found' });
      if (invalidBrowserOrigin(req)) return sendJson(res, 403, { error: 'invalid_origin' });

      const silent = searchParams.get('silent') === '1';
      // Browser-only actions have no Gateway request. Record counts and SKUs,
      // never the search string, a customer identity or a payment credential.
      if (req.method === 'POST' && pathname === '/api/actions') {
        const input = await readJson(req);
        const search = input?.actionType === 'search_filter';
        if (!search && input?.actionType !== 'cart_edit') return sendJson(res, 400, { error: 'invalid_action' });
        const meta = search
          ? { filter: ['all', 'available', 'low', 'reserved'].includes(input.filter) ? input.filter : 'all',
              resultCount: input.resultCount }
          : { sku: input.sku, quantity: input.quantity, previousQuantity: input.previousQuantity,
              totalAmount: input.totalAmount, currency: 'VND' };
        if (!search && (typeof meta.sku !== 'string' || !/^[\w-]{1,64}$/.test(meta.sku))) {
          return sendJson(res, 400, { error: 'invalid_sku' });
        }
        const flow = hub.startFlow({ actionType: input.actionType, ...meta });
        hub.completeFlow(flow.flowId);
        return res.writeHead(204).end();
      }

      const group = req.headers['x-demo-product'];
      const newProduct = typeof group === 'string' && /^product_[a-f0-9]{16}$/.test(group)
        ? { intent: 'new_product', groupId: group } : {};
      const retry = req.headers['x-demo-retry'] === '1' ? 'retry' : undefined;

      // GET /api/catalog — merge Pricing + Inventory via Gateway
      if (req.method === 'GET' && pathname === '/api/catalog') {
        const requestId = newReqId();
        const flow = silent
          ? null
          : hub.startFlow({
              actionType: 'catalog_load',
              method: 'GET',
              path: '/pricing/prices + /inventory/stock',
              requestId,
            });
        const headers = silent ? { 'x-console-read': '1' } : { 'x-request-id': requestId };
        try {
          const [priceResp, stockResp] = await Promise.all([
            fetchJsonSafe(`${gateway}/pricing/prices`, { headers, signal: AbortSignal.timeout(5000) }),
            fetchJsonSafe(`${gateway}/inventory/stock`, { headers, signal: AbortSignal.timeout(5000) }),
          ]);
          if (!priceResp.res.ok || !stockResp.res.ok) {
            const status = !priceResp.res.ok ? priceResp.res.status : stockResp.res.status;
            if (flow) {
              hub.completeFlow(flow.flowId, {
                httpStatus: status,
                errorCode: 'catalog_unavailable',
                failed: true,
              });
            }
            return sendJson(res, status, { error: 'catalog_unavailable' });
          }
          const pricingServedBy = priceResp.res.headers.get('x-served-by') || priceResp.data.instanceId || null;
          const inventoryServedBy = stockResp.res.headers.get('x-served-by') || stockResp.data.instanceId || null;
          const products = mergeCatalogProducts(priceResp.data.products, stockResp.data.products);
          if (flow) {
            hub.completeFlow(flow.flowId, {
              httpStatus: 200,
              pricingServedBy: pricingServedBy || undefined,
              inventoryServedBy: inventoryServedBy || undefined,
              servedBy: inventoryServedBy || pricingServedBy || undefined,
              summary: `Đã đồng bộ ${products.length} sản phẩm (${pricingServedBy || 'pricing'} & ${inventoryServedBy || 'inventory'})`,
            });
            res.setHeader('x-flow-id', flow.flowId);
          }
          return sendJson(res, 200, { products, pricingServedBy, inventoryServedBy });
        } catch (err) {
          if (flow) {
            hub.completeFlow(flow.flowId, { httpStatus: 502, errorCode: 'upstream_unavailable', failed: true });
          }
          return sendJson(res, 502, { error: 'upstream_unavailable', message: err.message });
        }
      }

      // POST /api/pricing/quote
      if (req.method === 'POST' && pathname === '/api/pricing/quote') {
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        const itemCount = Array.isArray(parsed.items) ? parsed.items.length : 1;
        return proxyTracked({
          res,
          actionType: 'cart_quote',
          method: 'POST',
          upstreamPath: '/pricing/quote',
          headers: { 'content-type': 'application/json' },
          rawBody,
          flowMeta: { sku: parsed.productId || parsed.sku, items: parsed.items },
          summarize: (status, data, gw) =>
            status < 400
              ? `Báo giá ${itemCount} dòng sản phẩm = ${data.totalAmount ?? data.totalPrice ?? 0} ${data.currency || 'VND'} (${gw.servedBy || 'pricing'})`
              : `Lỗi báo giá (${data.error || status})`,
        });
      }

      // PUT /api/pricing/prices/:sku
      const priceMatch = pathname.match(/^\/api\/pricing\/prices\/([A-Za-z0-9_-]{1,64})$/);
      if (req.method === 'PUT' && priceMatch) {
        const sku = priceMatch[1];
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        return proxyTracked({
          res,
          actionType: 'seller_update_price',
          method: 'PUT',
          upstreamPath: `/pricing/prices/${encodeURIComponent(sku)}`,
          headers: { 'content-type': 'application/json' },
          rawBody,
          flowMeta: { sku, unitPrice: parsed.unitPrice, ...newProduct },
          summarize: (status, data, gw) =>
            status < 400
              ? `Đã cập nhật giá ${sku} → ${data.unitPrice ?? parsed.unitPrice} ${data.currency || 'VND'} qua ${gw.servedBy || 'pricing'}`
              : `Cập nhật giá ${sku} thất bại (${data.error || status})`,
        });
      }

      // PUT /api/inventory/stock/:sku
      const stockMatch = pathname.match(/^\/api\/inventory\/stock\/([A-Za-z0-9_-]{1,64})$/);
      if (req.method === 'PUT' && stockMatch) {
        const sku = stockMatch[1];
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        return proxyTracked({
          res,
          actionType: 'seller_update_stock',
          method: 'PUT',
          upstreamPath: `/inventory/stock/${encodeURIComponent(sku)}`,
          headers: { 'content-type': 'application/json' },
          rawBody,
          flowMeta: { sku, totalStock: parsed.totalStock, ...newProduct,
            intent: req.headers['x-demo-reset'] === '1' ? 'reset_stock' : newProduct.intent },
          summarize: (status, data, gw) =>
            status < 400
              ? `Đã đặt tồn kho ${sku} = ${data.totalStock ?? parsed.totalStock} (khả dụng ${data.availableStock ?? data.available}) qua ${gw.servedBy || 'inventory'}`
              : `Cập nhật tồn kho ${sku} thất bại (${data.error || status})`,
        });
      }

      // GET /api/inventory/reservations
      if (req.method === 'GET' && pathname === '/api/inventory/reservations') {
        const qs = new URLSearchParams();
        for (const key of ['status', 'productId', 'orderId']) {
          const val = searchParams.get(key);
          if (val && /^[\w-]{1,120}$/.test(val)) qs.set(key, val);
        }
        const upstreamPath = '/inventory/reservations' + (qs.size ? `?${qs.toString()}` : '');
        if (silent) {
          try {
            const { res: upstream, data } = await fetchJsonSafe(`${gateway}${upstreamPath}`, {
              headers: { 'x-console-read': '1' },
              signal: AbortSignal.timeout(4500),
            });
            return sendJson(res, upstream.status, data);
          } catch {
            return sendJson(res, 502, { error: 'upstream_unavailable' });
          }
        }
        return proxyTracked({
          res,
          actionType: 'reservations_list',
          method: 'GET',
          upstreamPath,
          summarize: (status, data) =>
            status < 400 ? `Đọc ${(data.reservations || []).length} bản ghi giữ hàng Soft-State` : 'Lỗi đọc giữ hàng',
        });
      }

      // POST /api/inventory/reservations (cart TTL hold — requires Idempotency-Key)
      if (req.method === 'POST' && pathname === '/api/inventory/reservations') {
        const key = req.headers['idempotency-key'];
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        const skus = Array.isArray(parsed.items) ? parsed.items.map((i) => i.sku).filter(Boolean).join(',') : undefined;
        if (!key || !key.trim()) {
          const flow = hub.startFlow({
            actionType: 'ttl_reserve',
            method: 'POST',
            path: '/inventory/reservations',
            sku: skus,
            hasIdempotencyKey: false,
          });
          hub.completeFlow(flow.flowId, {
            httpStatus: 400,
            errorCode: 'idempotency_key_required',
            failed: true,
            summary: 'Từ chối 400: Thiếu Idempotency-Key khi giữ giỏ hàng',
          });
          return sendJson(res, 400, { error: 'idempotency_key_required' });
        }
        return proxyTracked({
          res,
          actionType: 'ttl_reserve',
          method: 'POST',
          upstreamPath: '/inventory/reservations',
          headers: { 'content-type': 'application/json', 'idempotency-key': key.trim() },
          rawBody,
          flowMeta: {
            sku: skus, items: parsed.items, intent: retry,
            orderId: parsed.orderId !== key.trim() ? parsed.orderId : undefined,
            ttlSeconds: Number.isSafeInteger(parsed.ttlSeconds) ? parsed.ttlSeconds : undefined,
            hasIdempotencyKey: true,
          },
          summarize: (status, data, gw) => {
            if (status >= 400) return `Giữ giỏ hàng thất bại (${data.error || status})`;
            if (gw.replayed) return `Idempotent Replay: Trả lại phiếu giữ hàng cũ ${data.reservationId}`;
            return `Đã giữ giỏ hàng (${data.reservationId}) qua ${gw.servedBy || 'inventory'}`;
          },
        });
      }

      // POST /api/inventory/reserve (single product TTL hold)
      if (req.method === 'POST' && pathname === '/api/inventory/reserve') {
        const key = req.headers['idempotency-key']?.trim();
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        const sku = parsed.productId || parsed.sku;
        const headers = { 'content-type': 'application/json' };
        if (key) headers['idempotency-key'] = key;
        return proxyTracked({
          res,
          actionType: 'ttl_reserve',
          method: 'POST',
          upstreamPath: '/inventory/reserve',
          headers,
          rawBody,
          flowMeta: {
            sku,
            intent: retry,
            orderId: parsed.orderId !== key ? parsed.orderId : undefined,
            quantity: Number.isSafeInteger(parsed.quantity) ? parsed.quantity : 1,
            ttlSeconds: Number.isSafeInteger(parsed.ttlSeconds) ? parsed.ttlSeconds : undefined,
            hasIdempotencyKey: Boolean(key),
          },
          summarize: (status, data, gw) => {
            if (status >= 400) return `Giữ ${sku || 'sản phẩm'} thất bại (${data.error || status})`;
            if (gw.replayed) return `Idempotent Replay: Trả lại phiếu giữ hàng ${data.reservationId}`;
            return `Đã giữ ${data.quantity || 1} × ${sku} (${data.reservationId}) qua ${gw.servedBy || 'inventory'}`;
          },
        });
      }

      // POST /api/inventory/reservations/:id/confirm or /release
      const resActionMatch = pathname.match(
        /^\/api\/inventory\/reservations\/([A-Za-z0-9_-]{1,96})\/(confirm|release)$/
      );
      if (req.method === 'POST' && resActionMatch) {
        const [, reservationId, action] = resActionMatch;
        const isConfirm = action === 'confirm';
        const key = req.headers['idempotency-key']?.trim() || `web-${action}-${reservationId}`;
        return proxyTracked({
          res,
          actionType: isConfirm ? 'ttl_confirm' : 'ttl_release',
          method: 'POST',
          upstreamPath: `/inventory/reservations/${encodeURIComponent(reservationId)}/${action}`,
          headers: { 'idempotency-key': key },
          flowMeta: { reservationId, hasIdempotencyKey: true },
          summarize: (status, data, gw) => {
            if (status >= 400) {
              return `${isConfirm ? 'Xác nhận' : 'Hủy giữ'} ${reservationId} bị từ chối (${data.error || status})`;
            }
            return isConfirm
              ? `Đã xác nhận bán ${reservationId} (trừ kho thật) qua ${gw.servedBy || 'inventory'}`
              : `Đã hủy giữ ${reservationId} & hoàn trả tồn khả dụng qua ${gw.servedBy || 'inventory'}`;
          },
        });
      }

      // POST /api/demo/race — fire 2 simultaneous reserve requests across replicas
      if (req.method === 'POST' && pathname === '/api/demo/race') {
        const rawBody = await readRawBody(req);
        const parsed = safeJsonParse(rawBody);
        const sku = typeof parsed.sku === 'string' && /^[\w-]{1,64}$/.test(parsed.sku) ? parsed.sku : 'P_LAST';
        const quantity = Number.isSafeInteger(parsed.quantity) && parsed.quantity > 0 ? parsed.quantity : 1;
        const ttlSeconds =
          Number.isSafeInteger(parsed.ttlSeconds) && parsed.ttlSeconds >= 3 && parsed.ttlSeconds <= 300
            ? parsed.ttlSeconds
            : 20;
        const raceGroupId = `race_${crypto.randomBytes(4).toString('hex')}`;

        const contenders = [
          { actor: 'Khách hàng A', tag: 'A' },
          { actor: 'Khách hàng B', tag: 'B' },
        ].map((c) => {
          const requestId = newReqId();
          const orderId = `ord_${raceGroupId}_${c.tag}`;
          const idempotencyKey = `${orderId}:reserve`;
          const flow = hub.startFlow({
            actionType: 'race_reserve',
            label: `Tranh mua ${sku} · ${c.actor}`,
            actor: c.actor,
            raceGroupId,
            method: 'POST',
            path: '/inventory/reserve',
            requestId,
            orderId,
            sku,
            quantity,
            ttlSeconds,
            hasIdempotencyKey: true,
          });
          return { ...c, requestId, orderId, idempotencyKey, flow };
        });

        const results = await Promise.all(
          contenders.map(async (c) => {
            try {
              const { res: upstream, data } = await fetchJsonSafe(`${gateway}/inventory/reserve`, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-request-id': c.requestId,
                  'idempotency-key': c.idempotencyKey,
                },
                body: JSON.stringify({ orderId: c.orderId, productId: sku, quantity, ttlSeconds }),
                signal: AbortSignal.timeout(8000),
              });
              const gwMeta = extractGatewayMeta(upstream, data);
              const won = upstream.status === 201 || upstream.status === 200;
              hub.completeFlow(c.flow.flowId, {
                httpStatus: upstream.status,
                ...gwMeta,
                reservationId: data?.reservationId,
                expiresAt: Date.parse(data?.expiresAt) || data?.expiresAt,
                errorCode: won ? undefined : data?.error || `http_${upstream.status}`,
                summary: won
                  ? `${c.actor} GIÀNH ĐƯỢC HÀNG (${data.reservationId}) trên ${gwMeta.servedBy || 'inventory'}`
                  : `${c.actor} BỊ TỪ CHỐI 409 (${data?.error || 'insufficient_stock'}) trên ${gwMeta.servedBy || 'inventory'}`,
              });
              return {
                actor: c.actor,
                flowId: c.flow.flowId,
                status: upstream.status,
                won,
                servedBy: gwMeta.servedBy || null,
                reservationId: data?.reservationId || null,
                expiresAt: data?.expiresAt || null,
                error: data?.error || null,
                data,
              };
            } catch (err) {
              hub.completeFlow(c.flow.flowId, {
                httpStatus: 502,
                errorCode: 'upstream_unavailable',
                failed: true,
                summary: `${c.actor} gặp lỗi kết nối Gateway`,
              });
              return {
                actor: c.actor,
                flowId: c.flow.flowId,
                status: 502,
                won: false,
                error: 'upstream_unavailable',
              };
            }
          })
        );

        return sendJson(res, 200, { raceGroupId, sku, quantity, ttlSeconds, results });
      }

      // POST /api/orders — Full Saga Checkout
      if (req.method === 'POST' && pathname === '/api/orders') {
        const key = req.headers['idempotency-key'];
        const rawBody = await readRawBody(req);
        if (!key || !key.trim()) {
          const flow = hub.startFlow({
            actionType: 'order_checkout',
            method: 'POST',
            path: '/orders',
            hasIdempotencyKey: false,
          });
          hub.completeFlow(flow.flowId, {
            httpStatus: 400,
            errorCode: 'idempotency_key_required',
            failed: true,
            summary: 'Từ chối 400: Đặt đơn bắt buộc phải có Idempotency-Key',
          });
          return sendJson(res, 400, { error: 'idempotency_key_required' });
        }
        return proxyTracked({
          res,
          actionType: 'order_checkout',
          method: 'POST',
          upstreamPath: '/orders',
          headers: { 'content-type': 'application/json', 'idempotency-key': key.trim() },
          rawBody,
          dropResponse: req.headers['x-demo-drop-response'] === '1',
          flowMeta: { hasIdempotencyKey: true, items: safeJsonParse(rawBody).items, intent: retry },
          summarize: (status, data, gw) => {
            if (status >= 400) return `Đặt đơn thất bại (${data.error || status})`;
            if (gw.replayed) return `Idempotent Replay: Trả đơn đã lưu ${data.orderId} (${data.state})`;
            return `Đơn ${data.orderId}: ${data.state}${data.failureReason ? ' (' + data.failureReason + ')' : ''}`;
          },
        });
      }

      // GET /api/orders/:orderId
      const orderMatch = pathname.match(/^\/api\/orders\/(ord_[A-Za-z0-9_-]{1,120})$/);
      if (req.method === 'GET' && orderMatch) {
        const orderId = orderMatch[1];
        if (silent) {
          try {
            const { res: upstream, data } = await fetchJsonSafe(`${gateway}/orders/${orderId}`, {
              headers: { 'x-console-read': '1' },
              signal: AbortSignal.timeout(4500),
            });
            return sendJson(res, upstream.status, data);
          } catch {
            return sendJson(res, 502, { error: 'upstream_unavailable' });
          }
        }
        return proxyTracked({
          res,
          actionType: 'order_lookup',
          method: 'GET',
          upstreamPath: `/orders/${orderId}`,
          flowMeta: { orderId },
          summarize: (status, data) =>
            status < 400 ? `Đơn ${orderId} đang ở trạng thái ${data.state}` : `Không tìm thấy đơn ${orderId}`,
        });
      }

      // GET /api/payments/_ledger?orderId=...
      if (req.method === 'GET' && pathname === '/api/payments/_ledger') {
        const orderId = searchParams.get('orderId') || '';
        if (!/^ord_[A-Za-z0-9_-]{1,120}$/.test(orderId)) {
          return sendJson(res, 400, { error: 'invalid_order_id' });
        }
        try {
          const { res: upstream, data } = await fetchJsonSafe(
            `${gateway}/payments/_ledger?orderId=${encodeURIComponent(orderId)}`,
            { headers: { 'x-console-read': '1' }, signal: AbortSignal.timeout(4500) }
          );
          const flowId = searchParams.get('flow');
          if (upstream.ok && flowId && hub.getFlow(flowId)?.orderId === orderId) {
            hub.updateFlow(flowId, { charges: data.charges, refunds: data.refunds, ledgerAt: Date.now() });
          }
          return sendJson(res, upstream.status, data);
        } catch {
          return sendJson(res, 502, { error: 'upstream_unavailable' });
        }
      }

      return sendJson(res, 404, { error: 'not_found' });
    })
  );

  // ==================== WEB 2: SYSTEM STEP VISUALIZER (:4201) ====================
  const monitorServer = http.createServer(
    jsonHandler(async (req, res) => {
      setSecurityHeaders(res);
      const { pathname } = new URL(req.url, 'http://localhost');

      if (pathname === '/favicon.ico') return res.writeHead(204).end();
      const page = pathname === '/' || pathname === '/index.html' ? '/trace.html'
        : pathname === '/system' ? '/index.html' : pathname;
      if (req.method === 'GET' && (await serveStaticAsset('monitor', page, res))) return;
      if (req.method === 'GET' && pathname === '/api/history') {
        return sendJson(res, 200, { flows: hub.archive.list(), persistent: hub.archive.persistent() });
      }
      if (req.method === 'GET' && pathname.startsWith('/api/flows/')) {
        const flow = hub.getFlow(pathname.slice('/api/flows/'.length));
        return flow ? sendJson(res, 200, flow) : sendJson(res, 404, { error: 'flow_not_found' });
      }
      if (req.method === 'GET' && pathname === '/api/stream') return hub.subscribeSse(res);
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { storefrontPublicUrl, monitorPublicUrl });
      }

      // Internal telemetry collector (when services point DEMO_EVENTS_URL directly here)
      if (req.method === 'POST' && pathname === '/internal/events') {
        if (req.headers.origin || !req.headers['content-type']?.startsWith('application/json')) {
          return sendJson(res, 403, { error: 'internal_only' });
        }
        const raw = await readJson(req);
        const event = hub.ingestBackendEvent(raw);
        if (!event) return sendJson(res, 400, { error: 'invalid_event' });
        return res.writeHead(204).end();
      }

      if (req.method === 'GET' && pathname === '/api/flows') {
        return sendJson(res, 200, {
          flows: hub.listFlows(),
          events: hub.listEvents().slice(-100),
        });
      }

      if (req.method === 'GET' && pathname === '/api/topology') {
        const readHeaders = { 'x-console-read': '1' };
        const safeGet = async (url) => {
          try {
            const { res: r, data } = await fetchJsonSafe(url, {
              headers: readHeaders,
              signal: AbortSignal.timeout(3500),
            });
            return r.ok ? data : null;
          } catch {
            return null;
          }
        };

        const [regData, gwHealth, gwRoutes, pricingData, stockData, resData] = await Promise.all([
          safeGet(`${registry}/services`),
          safeGet(`${gateway}/health`),
          safeGet(`${gateway}/gateway/routes`),
          safeGet(`${gateway}/pricing/prices`),
          safeGet(`${gateway}/inventory/stock`),
          safeGet(`${gateway}/inventory/reservations`),
        ]);

        return sendJson(res, 200, {
          checkedAt: Date.now(),
          registryOk: regData !== null,
          registry: regData || {},
          gatewayOk: gwHealth?.status === 'ok',
          routes: gwRoutes?.routes || [],
          prices: pricingData?.products || [],
          stock: stockData?.products || [],
          reservations: resData?.reservations || [],
        });
      }

      return sendJson(res, 404, { error: 'not_found' });
    })
  );

  return { storefrontServer, monitorServer, hub };
}

module.exports = { createDemoServers, mergeCatalogProducts };
