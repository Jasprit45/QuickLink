const { findByCode } = require('../models/urlModel');
const redis = require('../config/redis');
const { createBatchStore } = require('./clickBatches');
const clicks = createBatchStore(redis);
const findUrlByCode = async code => {
  let url = await redis.get(`url:${code}`);
  if (!url) {
    const row = await findByCode(code);
    if (!row) return null;
    url = row.original_url;
    await redis.set(`url:${code}`, url, { ex: 3600 });
  }
  await clicks.record(code);
  return url;
};
module.exports = { findUrlByCode };
