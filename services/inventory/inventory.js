'use strict';

/**
 * Inventory Service (Người 2) — Module barrel giữ tương thích 100% với các bài kiểm thử tích hợp.
 *
 * Cấu trúc phân tầng:
 *   - config/         : biến môi trường, cấu hình TTL & tồn kho mặc định (seed)
 *   - domain/         : tính toán tồn kho khả dụng, quét TTL soft-state & máy trạng thái giữ hàng
 *   - infrastructure/ : kho FileStore dùng chung (atomic lock/write), sự kiện demo & Registry
 *   - application/    : điều phối nghiệp vụ tồn kho & giữ hàng (InventoryService)
 *   - api/            : HTTP router & HTTP server kèm bộ quét TTL định kỳ
 */

const { DEFAULT_STOCK } = require('./config/seed-stock');
const {
  loadInventoryConfig,
  DEFAULT_RESERVATION_TTL_SECONDS,
  MAX_RESERVATION_TTL_SECONDS,
} = require('./config/inventory-config');
const { FileInventoryRepository } = require('./infrastructure/file-inventory-repository');
const { InventoryService, InventoryStore } = require('./application/inventory-service');
const { createInventoryHandler } = require('./api/inventory-router');
const { createInventoryServer } = require('./api/inventory-server');

module.exports = {
  InventoryStore,
  InventoryService,
  createInventoryHandler,
  createInventoryServer,
  DEFAULT_STOCK,
  DEFAULT_RESERVATION_TTL_SECONDS,
  MAX_RESERVATION_TTL_SECONDS,
  loadInventoryConfig,
  FileInventoryRepository,
};
