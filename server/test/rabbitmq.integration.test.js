const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const { openRabbit } = require('../src/config/rabbitmq');

test('real RabbitMQ confirms persistent batches and redelivers after connection close', {
  skip: process.env.RUN_RABBIT_INTEGRATION !== '1', timeout: 45000,
}, async () => {
  const previousQueue = process.env.RABBITMQ_QUEUE;
  process.env.RABBITMQ_QUEUE = `quicklink-test-${randomUUID()}`;
  const signal = AbortSignal.timeout(35000);
  let rabbit;
  try {
    rabbit = await openRabbit(undefined, { signal, timeout: 5000 });
    const batch = { version: 1, batchId: randomUUID(), entries: [{ code: 'test', clicks: 1 }] };
    await rabbit.publish(batch);
    let msg = await rabbit.channel.get(rabbit.queue, { noAck: false });
    assert.ok(msg);
    assert.equal(JSON.parse(msg.content.toString()).batchId, batch.batchId);
    assert.equal(msg.properties.deliveryMode, 2);
    await rabbit.close(); // Deliberately leave first delivery unacknowledged.
    rabbit = await openRabbit(undefined, { signal, timeout: 5000 });
    msg = await rabbit.channel.get(rabbit.queue, { noAck: false });
    assert.ok(msg);
    assert.equal(msg.fields.redelivered, true);
    rabbit.channel.ack(msg);
    assert.equal(await rabbit.channel.get(rabbit.queue, { noAck: false }), false);
  } catch (error) {
    // Driver messages can contain connection details. Report only a safe code.
    throw new Error(`RabbitMQ integration failed (${error.code || error.name})`);
  } finally {
    if (rabbit) {
      await rabbit.channel.deleteQueue(rabbit.queue).catch(() => {});
      await rabbit.channel.deleteQueue(`${rabbit.queue}.failed`).catch(() => {});
      await rabbit.close();
    }
    if (previousQueue === undefined) delete process.env.RABBITMQ_QUEUE;
    else process.env.RABBITMQ_QUEUE = previousQueue;
  }
});
