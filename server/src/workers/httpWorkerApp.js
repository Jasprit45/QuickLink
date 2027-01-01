const express = require('express');
const { timingSafeEqual } = require('node:crypto');

function createWorkerApp({ secret, run, isStopping = () => false }) {
  if (!secret || secret.length < 32) throw new Error('WORKER_SECRET must contain at least 32 characters');
  const expected = Buffer.from(`Bearer ${secret}`);
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (req, res) => res.status(isStopping() ? 503 : 200).json({ status: isStopping() ? 'stopping' : 'ok' }));
  app.post('/internal/process-clicks', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const actual = Buffer.from(req.get('authorization') || '');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    if (isStopping()) return res.status(503).json({ success: false, error: 'Service stopping' });
    try {
      const result = await run();
      console.log('Click sync result', JSON.stringify(result));
      return res.json({ success: true, ...result });
    } catch (error) {
      // Never log connection URLs or credentials contained in driver error messages.
      console.error('Click sync failed', error.name);
      return res.status(503).json({ success: false, error: 'Processing interrupted; pending work will be retried.' });
    }
  });
  return app;
}
module.exports = { createWorkerApp };
