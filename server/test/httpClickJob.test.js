const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { runClickJob } = require('../src/services/httpClickJob');
const { createWorkerApp } = require('../src/workers/httpWorkerApp');

function fixture() {
  const events = [];
  const batch = { version: 1, batchId: randomUUID(), entries: [{ code: 'abc', clicks: 1 }] };
  const messages = [{ content: Buffer.from(JSON.stringify(batch)) }];
  const rabbit = {
    queue: 'test', publish: async () => events.push('publish'),
    quarantine: async () => events.push('quarantine'),
    close: async () => events.push('close'),
    channel: { get: async () => messages.shift() || false, ack: () => events.push('ack') },
  };
  const deps = {
    redis: { set: async () => 'OK', eval: async () => events.push('unlock') },
    store: { snapshot: async limit => assert.equal(limit, 20), claim: async limit => { assert.equal(limit, 5); return [batch.batchId]; }, get: async () => batch },
    openRabbit: async () => rabbit,
    process: async () => events.push('commit-and-cleanup'),
    signal: new AbortController().signal,
  };
  return { events, deps, rabbit, messages };
}

test('HTTP job commits and cleans up before acknowledgement', async () => {
  const { events, deps } = fixture();
  const result = await runClickJob(deps);
  assert.equal(result.processed, 1);
  assert.equal(result.published, 1);
  assert.deepEqual(events, ['publish', 'commit-and-cleanup', 'ack', 'close', 'unlock']);
});
test('overlapping job does not connect or release another job lock', async () => {
  const { events, deps } = fixture();
  deps.redis.set = async () => null;
  deps.openRabbit = async () => { throw new Error('must not connect'); };
  assert.equal((await runClickJob(deps)).skipped, 'already_running');
  assert.deepEqual(events, []);
});
test('database or cleanup failure leaves delivery unacknowledged', async () => {
  const { events, deps } = fixture();
  deps.process = async () => { throw new Error('database failed'); };
  await assert.rejects(runClickJob(deps));
  assert.deepEqual(events, ['publish', 'close', 'unlock']);
});
test('publisher failure releases connection and lock without processing', async () => {
  const { events, deps, rabbit } = fixture();
  rabbit.publish = async () => { throw new Error('unconfirmed'); };
  await assert.rejects(runClickJob(deps));
  assert.deepEqual(events, ['close', 'unlock']);
});
test('malformed delivery is acknowledged only after confirmed quarantine', async () => {
  const { events, deps, messages } = fixture();
  messages[0].content = Buffer.from('invalid json');
  assert.equal((await runClickJob(deps)).quarantined, 1);
  assert.deepEqual(events, ['publish', 'quarantine', 'ack', 'close', 'unlock']);
});
test('failed quarantine keeps original delivery unacknowledged', async () => {
  const { events, deps, messages, rabbit } = fixture();
  messages[0].content = Buffer.from('invalid json');
  rabbit.quarantine = async () => { throw new Error('broker failed'); };
  await assert.rejects(runClickJob(deps));
  assert.deepEqual(events, ['publish', 'close', 'unlock']);
});
test('soft budget stops before starting further message work', async () => {
  const { events, deps } = fixture();
  deps.shouldContinue = () => false;
  assert.equal((await runClickJob(deps)).limited, true);
  assert.deepEqual(events, ['close', 'unlock']);
});
test('abort after commit does not acknowledge; redelivery remains possible', async () => {
  const { events, deps } = fixture();
  const controller = new AbortController();
  deps.signal = controller.signal;
  deps.process = async () => { events.push('commit'); controller.abort(); };
  await assert.rejects(runClickJob(deps));
  assert.deepEqual(events, ['publish', 'commit', 'close', 'unlock']);
});
test('request processes at most five queued messages', async () => {
  const { deps, messages } = fixture();
  messages.push(...Array(9).fill(messages[0]));
  const result = await runClickJob(deps);
  assert.equal(result.processed, 5);
  assert.equal(result.limited, true);
  assert.equal(messages.length, 5);
});
test('HTTP routes authenticate, report overlap, and expose a non-mutating health check', async () => {
  const secret = 'a'.repeat(64);
  let calls = 0;
  let fail = false;
  const app = createWorkerApp({ secret, run: async () => {
    calls++;
    if (fail) throw new Error('private credentials must not escape');
    return { skipped: 'already_running' };
  } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/internal/process-clicks`, {method:'POST'})).status, 401);
    assert.equal(calls, 0);
    const options = {method:'POST', headers:{Authorization:`Bearer ${secret}`}};
    const response = await fetch(`${base}/internal/process-clicks`, options);
    assert.equal((await response.json()).skipped, 'already_running');
    fail = true;
    const failure = await fetch(`${base}/internal/process-clicks`, options);
    assert.equal(failure.status, 503);
    assert.equal((await failure.text()).includes('private credentials'), false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('startup refuses a missing or weak worker secret', () => {
  assert.throws(() => createWorkerApp({ secret: '', run() {} }));
  assert.throws(() => createWorkerApp({ secret: 'short', run() {} }));
});
