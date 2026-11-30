'use strict';

/**
 * Tiện ích HTTP dùng chung cho Order, Payment và dev-stubs (người 3).
 * Không phụ thuộc thư viện ngoài.
 */

const crypto = require('crypto');

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, status, body, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function sendError(res, status, error, message, extra = {}) {
  sendJson(res, status, { error, message, ...extra, requestId: res.requestId || null });
}

class HttpError extends Error {
  constructor(status, error, message, extra = {}) {
    super(message || error);
    this.status = status;
    this.error = error;
    this.extra = extra;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'bad_request', 'body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const data = JSON.parse(raw);
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
          return reject(new HttpError(400, 'bad_request', 'body must be a JSON object'));
        }
        resolve(data);
      } catch {
        reject(new HttpError(400, 'bad_request', 'invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** Bọc handler: gắn requestId, bắt HttpError và lỗi bất ngờ thành JSON. */
function jsonHandler(handler, logger = console) {
  return async (req, res) => {
    res.requestId = req.headers['x-request-id'] || null;
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err.status, err.error, err.message, err.extra);
      logger.warn(`[error] ${req.method} ${req.url}: ${err.stack || err.message}`);
      sendError(res, 500, 'internal_error', 'unexpected error');
    }
  };
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** JSON có thứ tự khóa cố định để băm nội dung request. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

module.exports = { sendJson, sendError, HttpError, readJson, jsonHandler, newId, sleep, canonicalJson, sha256 };
