require('dotenv').config();
const pool = require('../config/db');
const redis = require('../config/redis');
const { openRabbit } = require('../config/rabbitmq');
const { createBatchStore, validateBatch } = require('../services/clickBatches');
const { processBatch } = require('../models/clickBatchModel');
const { setTimeout: delay } = require('node:timers/promises');
let stopping = false;
let active;
let inFlight = Promise.resolve();
async function stop() {
  stopping = true;
  if (active) {
    const rabbit = active;
    await rabbit.channel.cancel('click-worker').catch(() => {});
    await inFlight.catch(() => {});
    await rabbit.close();
  }
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
async function main() {
  while (!stopping) {
    try {
      active = await openRabbit();
      const rabbit = active;
      const closed = new Promise(resolve => {
        rabbit.connection.once('close', resolve);
        rabbit.channel.once('close', resolve);
      });
      await rabbit.channel.prefetch(1);
      await rabbit.channel.consume(rabbit.queue, msg => {
        if (!msg) { void rabbit.close(); return; }
        inFlight = (async () => {
          let batch;
          try { batch = validateBatch(JSON.parse(msg.content.toString())); }
          catch {
            await rabbit.quarantine(msg);
            rabbit.channel.ack(msg);
            console.error('Invalid click batch moved to failed queue');
            return;
          }
          await processBatch(batch, pool, createBatchStore(redis));
          rabbit.channel.ack(msg);
          console.log('Click batch committed', batch.batchId);
        })().catch(async () => {
          console.error('Click processing failed; retrying after 5 seconds');
          await delay(5000);
          try { rabbit.channel.nack(msg, false, true); } catch { /* reconnect redelivers */ }
        });
      }, { noAck: false, consumerTag: 'click-worker' });
      await closed;
    } catch { console.error('Click worker connection failed; reconnecting'); }
    finally {
      await inFlight.catch(() => {});
      if (active) await active.close();
      active = undefined;
    }
    if (!stopping) await delay(5000);
  }
  await pool.end();
}
main().catch(() => { console.error('Click worker stopped unexpectedly'); process.exitCode = 1; });
