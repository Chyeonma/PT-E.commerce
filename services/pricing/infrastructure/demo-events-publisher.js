'use strict';

const { publish } = require('../../../packages/service-kit/demo-events');

function publishPriceUpdated({ instanceId, sku, requestId }) {
  publish('pricing.updated', { instanceId, sku, requestId });
}

module.exports = { publishPriceUpdated };
