require('dotenv').config();
const redis = require('../src/config/redis');
const { openRabbit } = require('../src/config/rabbitmq');
const { createBatchStore, publishPending } = require('../src/services/clickBatches');
async function main() {
  const rabbit = await openRabbit();
  try { console.log('Batches published:', await publishPending(createBatchStore(redis), rabbit.publish)); }
  finally { await rabbit.close(); }
}
main().catch(() => { console.error('Publish failed; pending clicks retained'); process.exitCode = 1; });
