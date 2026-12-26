'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Append only projected flows. A late event writes a newer revision of the same flow.
function createHistory(file) {
  const records = new Map();
  let pending = Promise.resolve();
  let writeError = false;
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const flow = JSON.parse(line);
          records.set(flow.flowId, flow);
        } catch {
          console.warn('Bỏ qua bản ghi lịch sử bị gián đoạn.');
        }
      }
    }
  }

  function save(flow) {
    records.set(flow.flowId, flow);
    if (!file) return;
    const line = JSON.stringify(flow);
    pending = pending.then(() => fs.promises.appendFile(file, line + '\n', { mode: 0o600 }))
      .catch((error) => {
        writeError = true;
        console.error('Không ghi được lịch sử PT-Mall:', error.code);
      });
  }

  return {
    save,
    get: (id) => records.get(id),
    list: () => Array.from(records.values(), ({ backendEvents, history, ...summary }) => summary),
    flush: () => pending,
    persistent: () => Boolean(file) && !writeError,
  };
}

module.exports = { createHistory };
