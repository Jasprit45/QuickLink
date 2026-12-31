// Run from server/: node benchmarks/redis-latency.js
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const express = require('express');
const cors = require('cors');
require('dotenv').config({ quiet: true });
const pool = require('../src/config/db');
const redis = require('../src/config/redis');
const model = require('../src/models/urlModel');
const { redirectUrl } = require('../src/controllers/urlController');
const code = require('nanoid').nanoid(7);
const destination = 'https://example.com/redis-latency-benchmark';
const modes = ['database', 'redis-hit', 'redis-miss'];
const samples = Object.fromEntries(modes.map(m => [m, []]));
const batches = [];
let mode, server, inserted = false;
const originalLog = console.log;
const app = express();
app.use(cors());
app.use(express.json());
app.get('/:code', async (req, res) => {
  if (mode !== 'database') return redirectUrl(req, res);
  try {
    const row = await model.findByCode(req.params.code);
    if (!row) return res.sendStatus(404);
    await model.IncrementClicks(req.params.code);
    res.redirect(301, row.original_url);
  } catch { res.sendStatus(500); }
});
async function main() {
  for (const key of ['DATABASE_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) {
    if (!process.env[key]) throw new Error(`Missing ${key}`);
  }
  await pool.query('SELECT 1');
  await redis.ping();
  await model.createUrl(destination, code);
  inserted = true;
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/${code}`;
  console.log = () => {}; // Avoid per-request logging skew.
  async function request() {
    if (mode === 'redis-miss') await redis.del(`url:${code}`);
    const start = performance.now();
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
    await response.text();
    const elapsed = performance.now() - start;
    if (response.status !== 301 || response.headers.get('location') !== destination) throw new Error('Invalid redirect');
    return elapsed;
  }
  for (let round = 0; round < 3; round++) {
    for (let offset = 0; offset < modes.length; offset++) {
      mode = modes[(round + offset) % modes.length];
      if (mode === 'redis-hit') await redis.set(`url:${code}`, destination, { ex: 3600 });
      for (let i = 0; i < 3; i++) await request();
      const values = [];
      for (let i = 0; i < 20; i++) values.push(await request());
      samples[mode].push(...values);
      batches.push({ round: round + 1, mode, meanMs: values.reduce((a,b) => a+b,0)/values.length });
      originalLog(JSON.stringify(batches.at(-1)));
    }
  }
  const summary = Object.fromEntries(modes.map(m => {
    const sorted = [...samples[m]].sort((a,b) => a-b);
    const meanMs = sorted.reduce((a,b) => a+b,0)/sorted.length;
    return [m, { count: sorted.length, meanMs, p50Ms: sorted[Math.ceil(sorted.length*.5)-1], p95Ms: sorted[Math.ceil(sorted.length*.95)-1], requestsPerSecond: 1000/meanMs }];
  }));
  const result = { timestamp: new Date().toISOString(), node: process.version, platform: process.platform, concurrency: 1, warmupPerBatch: 3, batches, summary, samples, meanImprovementPercent: 100*(1-summary['redis-hit'].meanMs/summary.database.meanMs) };
  fs.writeFileSync(path.join(__dirname, 'redis-latency-results.json'), JSON.stringify(result,null,2)+'\n');
  originalLog(JSON.stringify(summary,null,2));
}
main().catch(error => { originalLog('Benchmark failed:', error.code || error.message); process.exitCode = 1; }).finally(async () => {
  console.log = originalLog;
  if (server) await new Promise(resolve => server.close(resolve));
  if (inserted) {
    await redis.del(`url:${code}`, `click:${code}`);
    await redis.srem('active_clicks', code);
    await pool.query('DELETE FROM urls WHERE short_code = $1', [code]);
  }
  await pool.end();
});

