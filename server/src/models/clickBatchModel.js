const { validateBatch } = require('../services/clickBatches');
async function applyClickBatch(pool, batch) {
  validateBatch(batch);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO processed_click_batches (batch_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING batch_id', [batch.batchId]);
    if (inserted.rowCount) {
      // Lock in database sort order, then update the entire batch in one round trip.
      // This also lets older 100-code batches fit a short HTTP processing window.
      await client.query('SELECT short_code FROM urls WHERE short_code = ANY($1::text[]) ORDER BY short_code FOR UPDATE',
        [batch.entries.map(entry => entry.code)]);
      await client.query(`UPDATE urls AS u SET clicks = u.clicks + e.clicks
        FROM jsonb_to_recordset($1::jsonb) AS e(code text, clicks bigint)
        WHERE u.short_code = e.code`, [JSON.stringify(batch.entries)]);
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
