import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLink, normalizeLinks, togglePin } from '../src/utils/linkHistory.js';

const link = n => ({shortCode: `code${n}`, short_url: `https://short.test/code${n}`, originalUrl: `https://example.com/${n}`});

test('five favorites survive new links and a storage round trip', () => {
  let links = [];
  for (let n = 0; n < 5; n++) links = togglePin(addLink(links, link(n)), `code${n}`);
  for (let n = 5; n < 30; n++) links = addLink(links, link(n));
  links = normalizeLinks(JSON.parse(JSON.stringify(links)));
  assert.equal(links.length, 15);
  assert.deepEqual(new Set(links.filter(l => l.pinned).map(l => l.shortCode)), new Set(['code0', 'code1', 'code2', 'code3', 'code4']));
  assert.equal(links[5].shortCode, 'code29');
  assert.throws(() => togglePin(links, 'code29'), /up to 5/);
});

test('unpinning frees a slot and preserves the link as the newest recent item', () => {
  let links = normalizeLinks(Array.from({length: 15}, (_,n) => ({...link(n), pinned: n < 5})));
  links = togglePin(links, 'code0');
  assert.equal(links.filter(l => l.pinned).length, 4);
  assert.equal(links[4].shortCode, 'code0');
  links = togglePin(links, 'code5');
  assert.equal(links.filter(l => l.pinned).length, 5);
});

test('legacy storage, malformed records and duplicate links are handled', () => {
  assert.deepEqual(normalizeLinks(null), []);
  const links = normalizeLinks([null, {}, link(0), link(0), link(1)]);
  assert.equal(links.length, 2);
  assert.equal(links[0].pinned, false);
  const pinned = togglePin(links, 'code0');
  const updated = addLink(pinned, {...link(0), clicks: 10});
  assert.equal(updated.length, 2);
  assert.equal(updated[0].pinned, true);
});
