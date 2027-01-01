const { randomUUID } = require('node:crypto');
const RECORD = `
redis.call('INCR', KEYS[1])
redis.call('SADD', KEYS[2], ARGV[1])
return 1`;
const SNAPSHOT = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local codes = redis.call('SRANDMEMBER', KEYS[1], tonumber(ARGV[4]))
local entries = {}
for _, code in ipairs(codes) do
  local count = tonumber(redis.call('GET', ARGV[3] .. 'click:' .. code) or '0')
  if count > 0 then table.insert(entries, {code=code, clicks=count}) end
end
if #entries > 0 then
  redis.call('SET', KEYS[2], cjson.encode({version=1, batchId=ARGV[1], entries=entries}))
  redis.call('ZADD', KEYS[3], ARGV[2], ARGV[1])
end
for _, code in ipairs(codes) do
  redis.call('DEL', ARGV[3] .. 'click:' .. code)
  redis.call('SREM', KEYS[1], code)
end
return #entries`;
const CLAIM = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[3]))
for _, id in ipairs(ids) do redis.call('ZADD', KEYS[1], ARGV[2], id) end
return ids`;
const COMPLETE = `
redis.call('DEL', KEYS[1])
redis.call('ZREM', KEYS[2], ARGV[1])
return 1`;

function createBatchStore(redis, namespace = '') {
  const pending = `${namespace}click_batches:pending`;
  const batchKey = id => `${namespace}click_batch:${id}`;
  return {
    record: code => redis.eval(RECORD, [`${namespace}click:${code}`, `${namespace}active_clicks`], [code]),
    snapshot: async (limit = 100) => {
      const id = randomUUID();
      await redis.eval(SNAPSHOT, [`${namespace}active_clicks`, batchKey(id), pending], [id, Date.now(), namespace, limit]);
      return id;
    },
    claim: (limit = 20) => redis.eval(CLAIM, [pending], [Date.now(), Date.now() + 60000, limit]),
    get: id => redis.get(batchKey(id)),
    complete: id => redis.eval(COMPLETE, [batchKey(id), pending], [id]),
  };
}
function validateBatch(batch) {
  if (!batch || batch.version !== 1 || typeof batch.batchId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(batch.batchId) || !Array.isArray(batch.entries) ||
      batch.entries.length < 1 || batch.entries.length > 100) throw new Error('Invalid click batch');
  const codes = new Set();
  for (const entry of batch.entries) {
    if (!entry || typeof entry.code !== 'string' || !entry.code || entry.code.length > 255 ||
        !Number.isSafeInteger(entry.clicks) || entry.clicks < 1 || codes.has(entry.code)) throw new Error('Invalid click entry');
    codes.add(entry.code);
  }
  return batch;
}
async function publishPending(store, publish) {
  await store.snapshot();
  const ids = await store.claim();
  let published = 0;
  for (const id of ids) {
    const batch = await store.get(id);
    if (!batch) continue; // A consumer may have completed this batch.
    await publish(validateBatch(batch));
    published++;
  }
  // Retain batches until PostgreSQL processing completes, even after confirmation.
  return published;
}
module.exports = { createBatchStore, validateBatch, publishPending };
