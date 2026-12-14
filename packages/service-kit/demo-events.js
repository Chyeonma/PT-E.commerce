'use strict';

// Observation is optional. Drop telemetry rather than queueing work behind a slow console.
let pending = 0;
function publish(type, details = {}) {
  const url = process.env.DEMO_EVENTS_URL;
  if (!url || pending >= 32) return;
  pending++;
  fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, ...details }), signal: AbortSignal.timeout(1000), redirect: 'error',
  }).then(response => response.body?.cancel()).catch(() => {}).finally(() => { pending--; });
}

module.exports = { publish };
