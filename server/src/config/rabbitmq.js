const amqp = require('amqplib');
async function openRabbit(client = amqp) {
  if (!process.env.RABBITMQ_URL) throw new Error('RABBITMQ_URL is required');
  const queue = process.env.RABBITMQ_QUEUE || 'url-shortener.click-batches.v1';
  const connection = await client.connect(process.env.RABBITMQ_URL, { timeout: 10000 });
  connection.on('error', () => console.error('RabbitMQ connection error'));
  let channel;
  try {
    channel = await connection.createConfirmChannel();
    channel.on('error', () => console.error('RabbitMQ channel error'));
    await channel.assertQueue(queue, { durable: true, arguments: { 'x-queue-type': 'quorum', 'x-delivery-limit': -1 } });
    await channel.assertQueue(`${queue}.failed`, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
  } catch (error) {
    await connection.close().catch(() => {});
    throw error;
  }
  function publishTo(target, body, id) {
    return new Promise((resolve, reject) => {
      let returned = false;
      const onReturn = msg => { if (msg.properties.messageId === id) returned = true; };
      channel.on('return', onReturn);
      const timer = setTimeout(() => finish(new Error('RabbitMQ confirmation timeout')), 10000);
      function finish(error) {
        clearTimeout(timer);
        channel.removeListener('return', onReturn);
        if (error || returned) reject(error || new Error('Unroutable click batch'));
        else resolve();
      }
      try {
        channel.sendToQueue(target, body, { persistent: true, mandatory: true, messageId: id, contentType: 'application/json' }, finish);
      } catch (error) { finish(error); }
    });
  }
  return {
    connection, channel, queue,
    publish: batch => publishTo(queue, Buffer.from(JSON.stringify(batch)), batch.batchId),
    quarantine: msg => publishTo(`${queue}.failed`, msg.content, msg.properties.messageId || 'invalid'),
    close: async () => {
      await channel.close().catch(() => {});
      await connection.close().catch(() => {});
    },
  };
}
module.exports = { openRabbit };
