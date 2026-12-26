'use strict';

const { publish } = require('../../../packages/service-kit/demo-events');

function publishPriceUpdated({ instanceId, sku }) {
  publish('pricing.updated', { instanceId, sku });
}

module.exports = { publishPriceUpdated };
