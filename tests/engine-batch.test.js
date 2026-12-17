import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect, prepareBatch, SAMPLE_INPUT } from '../src/engine.js';
import { issueGuidance } from '../src/issue-guidance.js';

const rule = {
  id: 'C-bike', revision: 1, enabled: true, name: '检查词句', message: '请核验',
  market: 'any', language: 'any', category: 'any', severity: 'REVIEW',
  type: 'contains', value: ['bike'],
};
const rules = (...items) => ({ schemaVersion: 1, version: 'v1', rules: items });
const issue = (result, id) => result.issues.find(i => i.ruleId === id);

test('batch validates a private snapshot and keeps row results independent', () => {
  assert.throws(() => prepareBatch(rules(rule, rule)), /无效/);
  const config = { ...rules(structuredClone(rule)), builtinDisabled: ['T03'] };
  const check = prepareBatch(config);
  config.version = 'v2';
  config.builtinDisabled.pop();
  config.rules[0].value[0] = 'rower';
  const first = check(SAMPLE_INPUT);
  assert.equal(first.customRuleVersion, 'v1');
  assert.equal(issue(first, 'T03'), undefined);
  assert.ok(issue(first, rule.id));
  issue(first, rule.id).spans.length = 0;
  const second = check(SAMPLE_INPUT);
  assert.notEqual(second.id, first.id);
  assert.equal(issue(second, rule.id).spans.length, 1);
  assert.equal(issue(check({ title: 'Rower' }), rule.id), undefined);
  assert.ok(issue(inspect(SAMPLE_INPUT, config), 'T03'));
});

test('a known import error takes precedence and preserves a complete failed snapshot', () => {
  const config = rules(rule, { ...rule, id: 'C-off', enabled: false });
  const check = prepareBatch(config);
  const error = '列数与表头不一致，请检查空单元格或分隔符。';
  for (const title of [SAMPLE_INPUT.title, '', '🚲'.repeat(5001)]) {
    const input = { ...SAMPLE_INPUT, title };
    const original = inspect(input, config);
    const result = check(input, error);
    assert.deepEqual(result, {
      ...original, id: result.id, createdAt: result.createdAt,
      error, status: 'INVALID_INPUT', issues: [], counts: { review: 0, suggestion: 0 },
      coverage: original.coverage.map(c => ({
        ...c, state: 'SKIPPED', reason: '导入行数据无效，未执行检查',
      })),
    });
  }
});

test('lowercase matching preserves grapheme boundaries, original ranges and per-grapheme sigma', () => {
  const check = prepareBatch(rules(
    { ...rule, value: ['i\u0307', 'é', 'σσ', 'bike'] },
    { ...rule, id: 'C-required', type: 'missing', value: ['other', 'bike'] },
  ));
  const result = check({ title: '🚲 İ e\u0301 ΣΣ\r\nBIKE' });
  assert.deepEqual(issue(result, rule.id).spans, [[2, 3], [4, 6], [7, 9], [11, 15]]);
  assert.equal(issue(result, 'C-required'), undefined);
  const ascii = check({ title: 'a\r\nb' });
  assert.deepEqual(issue(ascii, 'T07').spans, [[1, 3], [1, 3]]);
  assert.deepEqual(issue(ascii, 'C-required').spans, []);
});

test('URLs, adjacent email matches and repeated word groups keep their order', () => {
  const check = prepareBatch();
  const samples = [
    ['HTTPS://example.org/a', 'www.example.org/b'],
    ['https://a@b.co', 'A.B+tag@c.cc'],
    ['a@b.cc', '2c@d.co'],
  ];
  for (const [i, expected] of samples.entries()) {
    const title = expected.join(i === 2 ? '' : ' ');
    const result = check({ title });
    assert.deepEqual(issue(result, 'T03').spans.map(s => title.slice(...s)), expected);
  }
  const title = 'Bike FAN BIKE Fan fan bike';
  const repeated = issue(check({ title }), 'T08');
  assert.deepEqual(repeated.spans.map(s => title.slice(...s)), ['Bike', 'BIKE', 'bike', 'FAN', 'Fan', 'fan']);
});

test('dense hits remain lossless while displayed fragments are unique', () => {
  const value = Array.from({ length: 20 }, (_, i) => 'a'.repeat(i + 1));
  const title = 'a'.repeat(5000);
  const result = prepareBatch(rules({ ...rule, value }))({ title });
  const hit = issue(result, rule.id);
  assert.equal(hit.spans.length, 17983);
  assert.deepEqual(hit.spans[5000], [0, 2]);
  assert.deepEqual(hit.spans.at(-1), [4980, 5000]);
  assert.deepEqual(issueGuidance(hit, title).fragments, value);
});
