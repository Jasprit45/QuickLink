const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { openRabbit } = require('../src/config/rabbitmq');
const { randomUUID } = require('node:crypto');

for (const outcome of ['confirmed', 'returned', 'nacked']) {
  test(`publisher handles ${outcome} delivery`, async () => {
    const previous = process.env.RABBITMQ_URL;
    process.env.RABBITMQ_URL = 'amqp://test';
    const channel = new EventEmitter();
    channel.assertQueue = async (name, options) => {
      assert.equal(options.durable, true);
      assert.equal(options.arguments['x-queue-type'], 'quorum');
    };
    channel.close = async () => {};
    channel.sendToQueue = (queue, body, options, callback) => {
      assert.equal(options.persistent, true);
      assert.equal(options.mandatory, true);
      if (outcome === 'returned') channel.emit('return', { properties: { messageId: options.messageId } });
      callback(outcome === 'nacked' ? new Error('not confirmed') : null);
    };
    const connection = new EventEmitter();
    connection.createConfirmChannel = async () => channel;
    connection.close = async () => {};
    let rabbit;
    try {
      rabbit = await openRabbit({ connect: async () => connection });
      const operation = rabbit.publish({ batchId: randomUUID() });
      if (outcome === 'confirmed') await operation;
      else await assert.rejects(operation);
      assert.equal(channel.listenerCount('return'), 0);
    } finally {
      if (rabbit) await rabbit.close();
      if (previous === undefined) delete process.env.RABBITMQ_URL;
      else process.env.RABBITMQ_URL = previous;
    }
  });
}
