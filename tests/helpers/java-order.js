'use strict';

const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { createInterface } = require('node:readline');

// Only test plumbing remains JavaScript: Order itself runs in a JVM.
async function startJavaOrder(t, options = {}) {
  const root = resolve(__dirname, '../..');
  const jar = resolve(root, 'services/order/target/order-service.jar');
  const classes = resolve(root, 'services/order/target/test-classes');
  if (!existsSync(jar) || !existsSync(classes)) {
    throw new Error('Build Java Order first: cd services/order && ./mvnw package');
  }
  const child = spawn(process.env.JAVA || 'java', [
    '-Dloader.path=' + classes, '-Dloader.main=vn.ptecommerce.order.api.OrderTestHost',
    '-cp', jar, 'org.springframework.boot.loader.launch.PropertiesLauncher',
  ], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  let closed = false;
  let failure;
  const pending = [];
  const fail = (error) => {
    failure = error;
    for (const waiter of pending.splice(0)) waiter.reject(error);
  };
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  child.on('error', fail);
  child.on('exit', (code) => {
    if (!closed) fail(new Error(`Java Order exited (${code}): ${stderr}`));
  });
  child.stdin.on('error', fail);
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    const waiter = pending.shift();
    if (!waiter) return fail(new Error(`Unexpected Java output: ${line}`));
    try { waiter.resolve(JSON.parse(line)); } catch (error) { waiter.reject(error); }
  });
  function response() {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  }
  t.after(async () => {
    closed = true;
    const exit = new Promise((resolve) => child.once('exit', resolve));
    child.stdin.end();
    if (child.exitCode !== null) return;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await exit; } finally { clearTimeout(timeout); lines.close(); }
  });
  const timer = setTimeout(() => fail(new Error(`Java Order startup timed out: ${stderr}`)), 20000);
  try { await response(); } finally { clearTimeout(timer); }
  return {
    async addServer(instanceId) {
      const reply = response();
      child.stdin.write(JSON.stringify({ ...options, instanceId }) + '\n');
      const { port } = await reply;
      return port;
    },
    async reconcileOnce() {
      const reply = response();
      child.stdin.write(JSON.stringify({ action: 'reconcile' }) + '\n');
      return reply;
    },
  };
}

module.exports = { startJavaOrder };
