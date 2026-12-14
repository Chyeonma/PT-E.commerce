'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { sendJson, jsonHandler } = require('../../packages/service-kit');
const { createEventHub } = require('./events');

const assets = new Map([
  ['/guide.js', 'text/javascript'], ['/lessons.mjs', 'text/javascript'],
  ['/trace.js', 'text/javascript'],
  ['/index.html', 'text/html'], ['/styles.css', 'text/css'],
  ['/app.js', 'text/javascript'], ['/orders.js', 'text/javascript'], ['/ui.js', 'text/javascript'],
]);
const gatewayReads = new Set(['/health', '/gateway/routes', '/inventory/stock', '/pricing/prices']);
const forwardedHeaders = ['x-request-id', 'x-served-by', 'x-gateway-attempts', 'idempotent-replayed'];

// Keep the browser on one origin. Only expose calls used by the console.
function createConsoleServer({
  gateway = 'http://127.0.0.1:8080', registry = 'http://127.0.0.1:4000',
} = {}) {
  const events = createEventHub();
  return http.createServer(jsonHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && pathname === '/api/events') return events.subscribe(res);
    if (req.method === 'POST' && pathname === '/internal/events') return events.collect(req, res);
    if (pathname === '/favicon.ico') return res.writeHead(204).end();
    const asset = pathname === '/' ? '/index.html' : pathname;
    if (req.method === 'GET' && assets.has(asset)) {
      res.setHeader('Content-Type', assets.get(asset) + '; charset=utf-8');
      return res.end(await fs.readFile(path.join(__dirname, asset)));
    }

    let base = gateway;
    let route = pathname.slice('/api'.length);
    const options = { method: req.method, redirect: 'error', headers: {} };
    const notFound = () => sendJson(res, 404, { error: 'not_found' });
    if (!pathname.startsWith('/api/')) return notFound();
    if (req.method === 'GET') {
      options.headers['x-console-read'] = '1';
      if (route === '/services') {
        base = registry;
      } else if (route === '/payments/_ledger') {
        const id = searchParams.get('orderId');
        if (!/^ord_[a-zA-Z0-9_-]+$/.test(id || '')) return notFound();
        route += '?orderId=' + id;
      } else if (!gatewayReads.has(route) && !/^\/orders\/ord_[a-zA-Z0-9_-]+$/.test(route)) {
        return notFound();
      }
    } else if (req.method === 'POST' && route === '/orders') {
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
        return sendJson(res, 403, { error: 'invalid_origin' });
      }
      const key = req.headers['idempotency-key'];
      if (!key?.trim()) return sendJson(res, 400, { error: 'idempotency_key_required' });
      options.headers = { 'Content-Type': 'application/json', 'Idempotency-Key': key };
      // Preserve the original JSON numbers for Order's exact quantity validation.
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1024 * 1024) return sendJson(res, 413, { error: 'body_too_large' });
        chunks.push(chunk);
      }
      options.body = Buffer.concat(chunks);
    } else {
      return notFound();
    }

    try {
      options.signal = AbortSignal.timeout(req.method === 'POST' ? 15000 : 4500);
      const upstream = await fetch(new URL(route, base), options);
      const data = await upstream.json();
      // Discard the result after Order replies. Closing a reused socket can trigger
      // a transparent browser retry before the user can see the uncertain outcome.
      if (req.method === 'POST' && req.headers['x-demo-drop-response'] === '1' && upstream.ok) {
        return sendJson(res, 502, { error: 'demo_response_lost' });
      }
      for (const header of forwardedHeaders) {
        if (upstream.headers.has(header)) res.setHeader(header, upstream.headers.get(header));
      }
      sendJson(res, upstream.status, data);
    } catch (error) {
      const timeout = error.name === 'TimeoutError';
      sendJson(res, timeout ? 504 : 502, { error: timeout ? 'upstream_timeout' : 'upstream_unavailable' });
    }
  }));
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4100);
  createConsoleServer({ gateway: process.env.GATEWAY_URL, registry: process.env.REGISTRY_URL })
    .listen(port, process.env.CONSOLE_HOST || '127.0.0.1', () => {
      console.log('SOA Demo: http://127.0.0.1:' + port);
    });
}

module.exports = { createConsoleServer };
