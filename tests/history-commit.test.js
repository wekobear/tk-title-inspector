import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect, reviewRequirements, SAMPLE_INPUT } from '../src/engine.js';
import { loadHistory, openHistory } from '../src/storage.js';

const KEY = 'tk-title-inspector.history.v1';
const EXTRA = KEY + '.extra';

function replaceGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  });
}

// Count code units for the entire origin. A rejected setItem leaves its old value intact.
function storage(t, locks) {
  replaceGlobal(t, 'navigator', { locks });
  const entries = new Map();
  const store = {
    quota: Infinity,
    getItem: key => entries.get(key) ?? null,
    setItem(key, value) {
      const next = new Map(entries).set(key, String(value));
      let size = 0;
      for (const [k, v] of next) size += k.length + v.length;
      if (size > this.quota) throw new DOMException('Storage full', 'QuotaExceededError');
      entries.set(key, String(value));
    },
  };
  replaceGlobal(t, 'localStorage', store);
  return store;
}

const config = {
  schemaVersion: 1, version: 'V-review',
  rules: [{
    id: 'C-bike', revision: 3, enabled: true, name: '核验商品', message: '请检查型号',
    market: 'any', language: 'any', category: 'any', severity: 'SUGGESTION',
    type: 'contains', value: ['bike', 'café'],
  }],
};

function record(rowNumber) {
  const title = `🚲 Cafe\u0301 ${SAMPLE_INPUT.title} ${rowNumber}`;
  const result = inspect({ ...SAMPLE_INPUT, title, factsComplete: true }, config);
  return {
    rowNumber, input: result.input, result, candidate: title, candidateResult: null,
    checkedIds: [], reviewed: false, reviewedAt: null,
  };
}

function review(row) {
  const candidate = 'MERACH Indoor Cycling Bike with LCD Display';
  return {
    ...row, candidate, candidateResult: inspect({ ...row.input, title: candidate }, config),
    checkedIds: reviewRequirements(row.input).map(item => item.id),
    reviewed: true, reviewedAt: '2026-12-17T03:00:00.000Z',
  };
}

test('independent pages merge additions and preserve the first edit to a shared record', async t => {
  let queue = Promise.resolve();
  storage(t, { request(key, write) {
    assert.equal(key, KEY);
    queue = queue.then(write);
    return queue;
  } });
  const left = openHistory(), right = openHistory();
  const a = record(2), b = record(3);
  assert.deepEqual(await Promise.all([left.commit([a]), right.commit([b])]), [null, null]);
  const rows = loadHistory().records;
  assert.deepEqual([...rows].sort((x, y) => x.rowNumber - y.rowNumber), [a, b]);

  const first = openHistory(), other = openHistory();
  const accepted = review(a), draft = { ...a, candidate: 'Other draft' };
  assert.equal(await first.commit([accepted]), null);
  assert.match(await other.commit([draft]), /其他标签页/);
  assert.deepEqual(other.records.find(r => r.rowNumber === 2), draft);
  const c = record(4);
  assert.match(await other.commit([c]), /其他标签页/);
  assert.deepEqual(loadHistory().records, [c, ...rows.map(r => r.rowNumber === 2 ? accepted : r)]);
});

test('a failed batch remains available and retry saves its latest version exactly once', async t => {
  const store = storage(t);
  const page = openHistory(), a = record(2), b = record(3);
  store.quota = 0;
  assert.ok(await page.commit([a, b]));
  assert.deepEqual(page.records, [b, a]);
  assert.deepEqual(loadHistory(), { records: [], error: null });
  store.quota = Infinity;
  const updated = review(a);
  assert.equal(await page.commit([updated]), null);
  assert.equal(page.error, null);
  assert.deepEqual(loadHistory(), { records: [b, updated], error: null });
});

test('quota fallback preserves v1 and round-trips original, review, rule and row metadata', async t => {
  const store = storage(t);
  const old = record(2), a = record(4), b = record(6);
  delete old.result.customRuleVersion;
  const raw = JSON.stringify([old]);
  store.setItem(KEY, raw);
  store.quota = KEY.length + JSON.stringify([b, a, old]).length - 1;
  assert.equal(await openHistory().commit([a, b]), null);
  assert.equal(store.getItem(KEY), raw);
  assert.ok(store.getItem(EXTRA));
  assert.deepEqual(loadHistory(), { records: [b, a, old], error: null });

  const page = openHistory(), updated = review(a);
  const extra = store.getItem(EXTRA);
  store.quota = 0;
  assert.ok(await page.commit([updated]));
  assert.equal(store.getItem(EXTRA), extra);
  assert.deepEqual(loadHistory().records, [b, a, old]);
  store.quota = Infinity;
  const c = record(8);
  assert.equal(await page.commit([c]), null);
  assert.equal(store.getItem(KEY), raw);
  assert.deepEqual(loadHistory(), { records: [c, b, updated, old], error: null });
});

test('malformed base data and damaged coverage references block writes to both keys', async t => {
  const store = storage(t);
  const row = record(2);
  for (const [raw, extra] of [
    ['{broken', JSON.stringify({ coverage: [], rows: [] })],
    ['[]', JSON.stringify({ coverage: [], rows: [{ ...row, result: { ...row.result, coverage: 1 } }] })],
  ]) {
    store.setItem(KEY, raw);
    store.setItem(EXTRA, extra);
    const page = openHistory();
    assert.ok(page.error);
    const pending = record(4);
    assert.ok(await page.commit([pending]));
    assert.deepEqual(page.records, [pending]);
    assert.equal(store.getItem(KEY), raw);
    assert.equal(store.getItem(EXTRA), extra);
  }
});

test('500 counts both keys and rejects an overflowing batch without saving a partial row', async t => {
  const store = storage(t);
  const result = inspect({ title: '' });
  const base = Array.from({ length: 497 }, (_, i) => ({ result: { ...result, id: String(i) } }));
  const a = record(499), b = record(500);
  store.setItem(KEY, JSON.stringify(base));
  store.quota = KEY.length + JSON.stringify([b, a, ...base]).length - 1;
  assert.equal(await openHistory().commit([a, b]), null);
  assert.ok(store.getItem(EXTRA));
  store.quota = Infinity;
  const page = openHistory();
  const c = record(501), d = record(502);
  assert.match(await page.commit([c, d]), /500/);
  assert.equal(page.records.length, 501);
  assert.deepEqual(loadHistory().records, [b, a, ...base]);
  assert.equal(await openHistory().commit([c]), null);
  assert.deepEqual(loadHistory().records, [c, b, a, ...base]);
});
