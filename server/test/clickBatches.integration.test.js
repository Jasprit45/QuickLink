const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ quiet: true });

test('real Redis snapshots and PostgreSQL retries preserve counts', { skip: process.env.RUN_CLICK_INTEGRATION !== '1', timeout: 120000 }, async () => {
  const { Pool } = require('pg');
  const { Redis } = require('@upstash/redis');
  const { createBatchStore } = require('../src/services/clickBatches');
  const { applyClickBatch, processBatch } = require('../src/models/clickBatchModel');
  const name = `click_test_${randomUUID().replaceAll('-', '')}`;
  const prefix = `${name}:`;
  const redis = Redis.fromEnv();
  const store = createBatchStore(redis, prefix);
  const config = { connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } };
  const admin = new Pool(config);
  let pool;
  const ids = [];
  try {
    await admin.query(`CREATE SCHEMA ${name}`);
    pool = new Pool({ ...config, options: `-c search_path=${name}` });
    await pool.query('CREATE TABLE urls (short_code TEXT PRIMARY KEY, clicks BIGINT NOT NULL DEFAULT 0)');
    await pool.query(fs.readFileSync(path.join(__dirname, '../migrations/001_click_batches.sql'), 'utf8'));
    await pool.query("INSERT INTO urls (short_code) VALUES ('test')");
    await Promise.all(Array.from({length: 20}, () => store.record('test')));
    // Snapshot and recording overlap, followed by two competing producers.
    const [id] = await Promise.all([store.snapshot(), ...Array.from({length: 20}, () => store.record('test'))]);
    ids.push(id, ...await Promise.all([store.snapshot(), store.snapshot()]));
    const batches = (await Promise.all(ids.map(id => store.get(id)))).filter(Boolean);
    assert.equal(batches.flatMap(b => b.entries).reduce((sum,e) => sum + e.clicks, 0), 40);
    const [claim1, claim2] = await Promise.all([store.claim(), store.claim()]);
    assert.equal(new Set([...claim1, ...claim2]).size, claim1.length + claim2.length);
    // Replay concurrently, simulating lost acknowledgements and multiple workers.
    for (const b of batches) await Promise.all([applyClickBatch(pool, b), applyClickBatch(pool, b)]);
    for (const b of batches) await processBatch(b, pool, store);
    assert.equal(Number((await pool.query("SELECT clicks FROM urls WHERE short_code='test'")).rows[0].clicks), 40);
    assert.deepEqual(await store.claim(), []);
    // Failure midway through a multi-row batch must roll back its receipt and all updates.
    await pool.query("INSERT INTO urls (short_code) VALUES ('zzz')");
    await pool.query("ALTER TABLE urls ADD CHECK (short_code <> 'zzz' OR clicks < 2)");
    const failing = { version: 1, batchId: randomUUID(), entries: [{code:'test',clicks:1},{code:'zzz',clicks:2}] };
    await assert.rejects(applyClickBatch(pool, failing));
    assert.equal(Number((await pool.query("SELECT clicks FROM urls WHERE short_code='test'")).rows[0].clicks), 40);
    assert.equal((await pool.query('SELECT * FROM processed_click_batches WHERE batch_id=$1', [failing.batchId])).rowCount, 0);
  } finally {
    for (const id of ids) await store.complete(id);
    await redis.del(`${prefix}active_clicks`, `${prefix}click:test`, `${prefix}click_batches:pending`);
    if (pool) await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
    await admin.end();
  }
});
