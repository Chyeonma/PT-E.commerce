'use strict';

const { publish } = require('../../../packages/service-kit/demo-events');

function publishInventoryExpired(count) {
  if (count > 0) {
    publish('inventory.expired', { count });
  }
}

function publishStockUpdated({ instanceId, sku }) {
  publish('inventory.updated', { instanceId, sku });
}

function buildReservationEventPayload(instanceId, result) {
  if (!result || result.replayed) return null;
  const { orderId, idempotencyKey, reservationId } = result.reservation;
  // Older reservations could use the idempotency key as a fallback order ID.
  return {
    instanceId,
    reservationId,
    orderId: orderId === idempotencyKey ? undefined : orderId,
  };
}

function reportReservationEvent(type, instanceId, result) {
  const payload = buildReservationEventPayload(instanceId, result);
  if (payload) {
    publish(type, payload);
  }
}

module.exports = {
  publishInventoryExpired,
  publishStockUpdated,
  buildReservationEventPayload,
  reportReservationEvent,
};
