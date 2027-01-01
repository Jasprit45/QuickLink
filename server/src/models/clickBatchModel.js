const { validateBatch } = require('../services/clickBatches');
async function applyClickBatch(pool, batch) {
  validateBatch(batch);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO processed_click_batches (batch_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING batch_id', [batch.batchId]);
    if (inserted.rowCount) {
      // Stable lock order avoids deadlocks across batches sharing URL rows.
      for (const entry of [...batch.entries].sort((a,b) => a.code.localeCompare(b.code))) {
        await client.query('UPDATE urls SET clicks = clicks + $1 WHERE short_code = $2', [entry.clicks, entry.code]);
      }
    }
    await client.query('COMMIT');
    return Boolean(inserted.rowCount);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
async function processBatch(batch, pool, store) {
  await applyClickBatch(pool, batch);
  await store.complete(batch.batchId);
}
module.exports = { applyClickBatch, processBatch };
