const { randomUUID } = require('node:crypto');
const { validateBatch } = require('./clickBatches');

const LOCK_KEY = 'click_batches:http_lock';
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

// Injected resources allow failure/recovery tests without touching production data.
async function runClickJob({ redis, store, openRabbit, process, signal, shouldContinue = () => true }) {
  const token = randomUUID();
  const result = { published: 0, processed: 0, quarantined: 0, limited: false };
  const locked = await redis.set(LOCK_KEY, token, { nx: true, ex: 90 });
  if (!locked) return { ...result, skipped: 'already_running' };
  let rabbit;
  const check = () => signal.throwIfAborted();
  try {
    check();
    rabbit = await openRabbit();
    check();
    await store.snapshot(20);
    const ids = await store.claim(5);
    for (const id of ids) {
      check();
      if (!shouldContinue()) { result.limited = true; break; }
      const batch = await store.get(id);
      if (!batch) continue;
      await rabbit.publish(validateBatch(batch));
      result.published++;
    }
    for (let i = 0; i < 5; i++) {
      check();
      if (!shouldContinue()) { result.limited = true; break; }
      const msg = await rabbit.channel.get(rabbit.queue, { noAck: false });
      if (!msg) return result;
      let batch;
      try { batch = validateBatch(JSON.parse(msg.content.toString())); }
      catch {
        await rabbit.quarantine(msg);
        rabbit.channel.ack(msg);
        result.quarantined++;
        continue;
      }
      // Failure closes the channel below, returning unacknowledged messages.
      await process(batch);
      check();
      rabbit.channel.ack(msg);
      result.processed++;
    }
    result.limited = true;
    return result;
  } finally {
    try { if (rabbit) await rabbit.close(); }
    finally {
      // Compare-and-delete cannot delete another invocation's lock after expiry.
      await redis.eval(RELEASE, [LOCK_KEY], [token]).catch(() => {});
    }
  }
}
module.exports = { runClickJob };
