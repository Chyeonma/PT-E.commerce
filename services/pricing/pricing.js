'use strict';

/**
 * Pricing Service (Người 2) — Module barrel giữ tương thích 100% với các bài kiểm thử tích hợp.
 *
 * Cấu trúc phân tầng:
 *   - config/         : biến môi trường & danh mục giá mặc định (seed)
 *   - domain/         : quy tắc kiểm tra dữ liệu & công thức tính báo giá
 *   - infrastructure/ : lưu trữ FileStore dùng chung, phát sự kiện demo & kết nối Registry
 *   - application/    : điều phối các ca sử dụng định giá (PricingService)
 *   - api/            : HTTP router & HTTP server factory
 */

const { DEFAULT_PRODUCTS } = require('./config/seed-products');
const { loadPricingConfig } = require('./config/pricing-config');
const { FilePricingRepository } = require('./infrastructure/file-pricing-repository');
const { PricingService, PricingStore } = require('./application/pricing-service');
const { createPricingHandler } = require('./api/pricing-router');
const { createPricingServer } = require('./api/pricing-server');

module.exports = {
  PricingStore,
  PricingService,
  createPricingHandler,
  createPricingServer,
  DEFAULT_PRODUCTS,
  loadPricingConfig,
  FilePricingRepository,
};
