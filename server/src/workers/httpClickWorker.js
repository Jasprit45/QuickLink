require('dotenv').config();
const { Redis } = require('@upstash/redis');
const { Client } = require('pg');
const { createWorkerApp } = require('./httpWorkerApp');
const { runClickJob } = require('../services/httpClickJob');
const { createBatchStore } = require('../services/clickBatches');
const { processBatch } = require('../models/clickBatchModel');
const { openRabbit } = require('../config/rabbitmq');

for (const key of ['DATABASE_URL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'RABBITMQ_URL']) {
  if (!process.env[key]) throw new Error(`Missing ${key}`);
}
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
  retry: false,
  signal: () => AbortSignal.timeout(3000),
});
const controllers = new Set();
let stopping = false;
let running = false;
async function run() {
  if (running) return { skipped: 'already_running', published: 0, processed: 0, quarantined: 0, limited: false };
  running = true;
  const controller = new AbortController();
  controllers.add(controller);
  const started = Date.now();
  const timer = setTimeout(() => controller.abort(), 20000);
  let db;
  let endDb;
  const abortDb = () => { if (db) endDb = db.end().catch(() => {}); };
  controller.signal.addEventListener('abort', abortDb, { once: true });
  const pool = {
    connect: async () => {
      controller.signal.throwIfAborted();
      if (!db) {
        db = new Client({
          connectionString: process.env.DATABASE_URL,
          ssl: { rejectUnauthorized: false }, // Same database TLS configuration as API.
          connectionTimeoutMillis: 3000,
          statement_timeout: 3000,
          query_timeout: 4000,
          idle_in_transaction_session_timeout: 5000,
        });
        db.on('error', () => console.error('Click sync database connection error'));
        await db.connect();
      }
      return {
        query: (...args) => { controller.signal.throwIfAborted(); return db.query(...args); },
        release: () => {}, // Dedicated connection closed after the invocation.
      };
    },
  };
  try {
    const store = createBatchStore(redis);
    return await runClickJob({
      redis, store, signal: controller.signal,
      shouldContinue: () => Date.now() - started < 12000,
      openRabbit: () => openRabbit(undefined, { signal: controller.signal, timeout: 3000 }),
      process: batch => processBatch(batch, pool, store),
    });
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (endDb) await endDb;
    controllers.delete(controller);
    running = false;
  }
}

const app = createWorkerApp({ secret: process.env.WORKER_SECRET, run, isStopping: () => stopping });
const server = app.listen(process.env.PORT || 5001, '0.0.0.0', () => console.log('HTTP click worker ready'));
function shutdown() {
  stopping = true;
  server.close();
  for (const controller of controllers) controller.abort();
  setTimeout(() => process.exit(0), 10000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
