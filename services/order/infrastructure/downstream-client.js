'use strict';

class Downstream {
  constructor({ baseUrl, timeoutMs = 5000 }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  async call(method, path, { body, key } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    try {
      const response = await fetch(this.baseUrl + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* Caller validates the response. */ }
      const transient = response.status >= 500 || response.status === 408 || response.status === 429
        || (response.status === 409 && data?.error === 'idempotency_in_progress');
      return { status: response.status, data, transient };
    } catch (error) {
      return { status: 0, data: null, transient: true, error: error.message };
    }
  }
}

module.exports = { Downstream };
