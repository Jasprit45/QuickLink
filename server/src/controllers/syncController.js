const redis = require('../config/redis');
const { createBatchStore, publishPending } = require('../services/clickBatches');
const { openRabbit } = require('../config/rabbitmq');
const syncClicks = async (req, res) => {
  let rabbit;
  try {
    rabbit = await openRabbit();
    const published = await publishPending(createBatchStore(redis), rabbit.publish);
    res.json({ success: true, published });
  } catch {
    console.error('Click batch publishing failed; pending counts retained for retry');
    res.status(503).json({ success: false, message: 'Click publishing failed; retry on the next scheduled run.' });
  } finally {
    if (rabbit) await rabbit.close();
  }
};
module.exports = { syncClicks };
