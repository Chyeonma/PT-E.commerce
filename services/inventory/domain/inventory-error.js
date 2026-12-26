'use strict';

function inventoryError(status, code, message, extra = {}) {
  const err = new Error(message || code);
  err.status = status;
  err.code = code;
  err.extra = extra;
  return err;
}

module.exports = { inventoryError };
