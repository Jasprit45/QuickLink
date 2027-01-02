const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createShortLink } = require('../src/services/createShortLink');
const { validateAlias } = require('../src/middlewares/validateAlias');
test('optional and trimmed aliases accepted; unsafe and reserved aliases rejected', () => {
  for (const value of [undefined, '', '   ', ' My-link_1 ']) {
    let passed = false;
    validateAlias({body:{customAlias:value}}, {status(){throw new Error('unexpected rejection');}}, () => {passed=true;});
    assert.equal(passed,true);
  }
  for (const value of [null, {}, 1, 'ab', 'a/b', 'has space', 'x'.repeat(21), 'API', 'health']) {
    let status;
    validateAlias({body:{customAlias:value}}, {status(n){status=n; return this;},json(){}}, () => {throw new Error('unexpected acceptance');});
    assert.equal(status,400);
  }
});
test('alias and suffix collisions retry without overwriting', async () => {
  const candidates = [], suffixes = ['aaaa','bbbb'];
  const row = await createShortLink('https://example.com','hello',async (_,code)=>{
    candidates.push(code); return candidates.length === 3 ? {short_code:code} : null;
  },undefined,()=>suffixes.shift());
  assert.deepEqual(candidates,['hello','hello-aaaa','hello-bbbb']);
  assert.equal(row.short_code,'hello-bbbb');
});
test('random collisions retry and exhaustion returns 503', async () => {
  let attempts=0;
  await assert.rejects(createShortLink('https://example.com','',async()=>{attempts++; return null;}),{status:503});
  assert.equal(attempts,6);
  const codes=['taken','fresh'];
  const row=await createShortLink('https://example.com','',async(_,code)=>code==='fresh'?{short_code:code}:null,()=>codes.shift());
  assert.equal(row.short_code,'fresh');
});
test('database failures propagate without retrying', async () => {
  let attempts=0;
  await assert.rejects(createShortLink('https://example.com','hello',async()=>{attempts++; throw new Error('offline');}),/offline/);
  assert.equal(attempts,1);
});
