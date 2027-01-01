const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { validateBatch, publishPending } = require('../src/services/clickBatches');
const { applyClickBatch, processBatch } = require('../src/models/clickBatchModel');
const batch = () => ({ version: 1, batchId: randomUUID(), entries: [{ code: 'abc1234', clicks: 5 }] });

test('reject malformed, duplicate, fractional and negative counts', () => {
  for (const clicks of [-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const b = batch(); b.entries[0].clicks = clicks;
    assert.throws(() => validateBatch(b));
  }
  const b = batch(); b.entries.push(b.entries[0]);
  assert.throws(() => validateBatch(b));
  assert.throws(() => validateBatch(null));
});

test('failed publisher leaves pending batches available for recovery', async () => {
  const b = batch(); let cleaned = false;
  const store = { snapshot: async () => {}, claim: async () => [b.batchId], get: async () => b,
    complete: async () => { cleaned = true; } };
  await assert.rejects(publishPending(store, async () => { throw new Error('broker offline'); }));
  assert.equal(cleaned, false);
  assert.equal(await publishPending(store, async () => {}), 1);
  assert.equal(cleaned, false);
});

function fakePool({ duplicate = false, fail = false } = {}) {
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(sql);
    if (sql.startsWith('INSERT')) return { rowCount: duplicate ? 0 : 1 };
    if (fail && sql.startsWith('UPDATE')) throw new Error('database offline');
    return {};
  }, release: () => calls.push('release') };
  return { calls, connect: async () => client };
}
test('duplicate batch does not increment clicks', async () => {
  const pool = fakePool({ duplicate: true });
  assert.equal(await applyClickBatch(pool, batch()), false);
  assert.equal(pool.calls.some(sql => sql.startsWith('UPDATE')), false);
  assert.equal(pool.calls.at(-2), 'COMMIT');
});
test('database failure rolls back and retains pending batch', async () => {
  const pool = fakePool({ fail: true }); let cleaned = false;
  await assert.rejects(processBatch(batch(), pool, { complete: async () => { cleaned = true; } }));
  assert.equal(cleaned, false);
  assert.deepEqual(pool.calls.slice(-2), ['ROLLBACK', 'release']);
});
test('cleanup runs only after commit; cleanup failure is retryable', async () => {
  const pool = fakePool();
  await assert.rejects(processBatch(batch(), pool, { complete: async () => {
    assert.ok(pool.calls.includes('COMMIT'));
    throw new Error('Redis offline');
  } }));
});
