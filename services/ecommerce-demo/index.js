'use strict';

const { createDemoServers } = require('./server');

if (require.main === module) {
  const host = process.env.DEMO_HOST || '127.0.0.1';
  const storefrontPort = Number(process.env.STOREFRONT_PORT || 4200);
  const monitorPort = Number(process.env.MONITOR_PORT || 4201);
  const gatewayUrl = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';
  const registryUrl = process.env.REGISTRY_URL || 'http://127.0.0.1:4000';
  const storefrontPublicUrl = process.env.STOREFRONT_PUBLIC_URL || `http://127.0.0.1:${storefrontPort}`;
  const monitorPublicUrl = process.env.MONITOR_PUBLIC_URL || `http://127.0.0.1:${monitorPort}`;
  const upstreamEventsUrl = process.env.UPSTREAM_EVENTS_URL || '';

  const { storefrontServer, monitorServer, hub } = createDemoServers({
    gatewayUrl,
    registryUrl,
    storefrontPublicUrl,
    monitorPublicUrl,
    historyFile: process.env.DEMO_HISTORY_FILE || 'data/pt-mall-history.jsonl',
  });

  if (upstreamEventsUrl) {
    hub.connectUpstreamSse(upstreamEventsUrl);
  }

  storefrontServer.listen(storefrontPort, host, () => {
    console.log(`[Web 1 - PT-Mall Storefront]      http://127.0.0.1:${storefrontPort}`);
  });
  monitorServer.listen(monitorPort, host, () => {
    console.log(`[Web 2 - System Step Visualizer]  http://127.0.0.1:${monitorPort}`);
  });

  const shutdown = async () => {
    await hub.close();
    storefrontServer.close();
    monitorServer.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
