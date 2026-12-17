const KEY='tk-title-inspector.history.v1';
const strings = value => Array.isArray(value) && value.every(v => typeof v === 'string');
const validRevision = value => value === undefined || (Number.isSafeInteger(value) && value > 0);
const isResult = r => r && (r.customRuleVersion === undefined || (typeof r.customRuleVersion === 'string' && r.customRuleVersion.length > 0)) && ['id','title','createdAt','ruleVersion'].every(k => typeof r[k] === 'string')
  && ['INVALID_INPUT','REVIEW_REQUIRED'].includes(r.status)
  && Number.isFinite(r.length) && (r.error === null || typeof r.error === 'string')
  && r.input && ['title','market','language','category','brandStatus','brand','productType','features','factsSource'].every(k => typeof r.input[k] === 'string')
  && typeof r.input.factsComplete === 'boolean' && strings(r.missing)
  && r.counts && Number.isFinite(r.counts.review) && Number.isFinite(r.counts.suggestion)
  && Array.isArray(r.issues) && r.issues.every(i => i && ['id','ruleId','name','message','sourceType','sourceTitle','sourceUrl'].every(k => typeof i[k] === 'string')
    && validRevision(i.revision) && ['REVIEW','SUGGESTION'].includes(i.severity) && Array.isArray(i.spans)
    && i.spans.every(s => Array.isArray(s) && s.length === 2 && s.every(Number.isInteger) && s[0] >= 0 && s[1] >= s[0] && s[1] <= r.length))
  && Array.isArray(r.coverage) && r.coverage.every(c => c && validRevision(c.revision) && ['ruleId','name','state','reason'].every(k => typeof c[k] === 'string'));
const isRecord = r => r && isResult(r.result) && (r.candidate == null || typeof r.candidate === 'string')
  && (r.candidateResult == null || isResult(r.candidateResult)) && (r.checkedIds == null || strings(r.checkedIds))
  && (r.reviewed == null || typeof r.reviewed === 'boolean');

const conflict = '其他标签页已更改同一记录，未覆盖对方的修改。请先导出本页草稿，再刷新查看。';
const failed = '历史保存失败，未保存的记录仍可在本页导出。请勿直接关闭页面。';
const idOf = record => record.result.id;

// Never rewrite existing v1 rows into a format older builds cannot read.
// Only new rows which would otherwise fail quota can start the supplement.
const EXTRA = KEY + '.extra';
const limit = '本机历史已达500条，本次更改仅在当前页面保留，请导出备份。';
const byId = records => new Map(records.map(row => [idOf(row), row]));

function pack(records) {
  const index = new Map(), coverage = [];
  const rows = records.map(row => {
    const list = row.result.coverage;
    const signature = JSON.stringify(list);
    if (!index.has(signature)) {
      index.set(signature, coverage.length);
      coverage.push(list);
    }
    return { ...row, result: { ...row.result, coverage: index.get(signature) } };
  });
  return JSON.stringify({coverage, rows});
}

function unpack(raw) {
  const {coverage, rows} = JSON.parse(raw);
  if (!Array.isArray(coverage) || !Array.isArray(rows) || rows.length > 500) throw Error();
  for (const {result} of rows) {
    if (!Number.isInteger(result.coverage)) throw Error();
    result.coverage = coverage[result.coverage];
  }
  return rows;
}

function read() {
  const raw = localStorage.getItem(KEY);
  const extraRaw = localStorage.getItem(EXTRA);
  const base = raw === null ? [] : JSON.parse(raw);
  const extra = extraRaw === null ? [] : unpack(extraRaw);
  const records = extra.length ? extra.concat(base) : base;
  if (!Array.isArray(base) || !records.every(isRecord) ||
      new Set(records.map(idOf)).size !== records.length) throw Error();
  return {raw, extraRaw, base, extra, records};
}

export function loadHistory() {
  try {
    return { records: read().records, error: null };
  } catch {
    return { records: [], error: '无法读取本机历史，原始数据未覆盖。请导出当前记录并检查浏览器存储。' };
  }
}

// Each batch targets one key. A failed setItem leaves the entire previous batch intact.
function write(store, key, value) {
  if (localStorage.getItem(KEY) !== store.raw || localStorage.getItem(EXTRA) !== store.extraRaw) return conflict;
  localStorage.setItem(key, value);
  if (key === KEY) store.raw = value;
  return null;
}

// Every result is immutable after inspection. Only the record envelope changes on review.
function merge(records, changes) {
  const fresh = new Map(changes.map(item => [idOf(item), item]));
  const updated = records.map(item => {
    const id = idOf(item);
    const change = fresh.get(id);
    if (!change) return item;
    fresh.delete(id);
    return { ...item, ...change };
  });
  return [...fresh.values()].reverse().concat(updated);
}

export function upsertRecord(records, record) {
  return merge(records, [structuredClone(record)]);
}

// A page keeps the exact revision it opened, including during a conflicting edit.
// Only pending records may be written back. Never flush a stale whole-page snapshot.
export function openHistory() {
  const state = loadHistory();
  const pending = new Map();

  function stage(changes) {
    const prior = byId(state.records);
    state.records = merge(state.records, changes);
    for (const row of changes) {
      const id = idOf(row);
      const original = pending.has(id) ? pending.get(id).original : prior.get(id);
      pending.set(id, { original, row: { ...prior.get(id), ...row } });
    }
  }

  function flush() {
    const store = read();
    const latest = byId(store.records);
    const extraIds = new Set(store.extra.map(idOf));
    const base = [], extra = [];
    let total = latest.size;
    for (const [id, { original, row }] of pending) {
      const saved = latest.get(id);
      if (saved !== original && JSON.stringify(saved) !== JSON.stringify(original)) continue;
      if (!isRecord(row)) return failed;
      if (!saved) total++;
      if (store.extraRaw !== null && (!saved || extraIds.has(id))) extra.push(row);
      else base.push(row);
    }
    if (total > 500) return limit;

    if (base.length) {
      try {
        const error = write(store, KEY, JSON.stringify(merge(store.base, base)));
        if (error) return error;
        for (const row of base) pending.delete(idOf(row));
      } catch (error) {
        if (error.name !== 'QuotaExceededError' || base.some(row => latest.has(idOf(row)))) throw error;
        extra.push(...base);
      }
    }
    if (extra.length) {
      const error = write(store, EXTRA, pack(merge(store.extra, extra)));
      if (error) return error;
      for (const row of extra) pending.delete(idOf(row));
    }
    return pending.size ? conflict : null;
  }

  state.commit = async changes => {
    stage(changes);
    try {
      const locks = globalThis.navigator?.locks;
      state.error = locks ? await locks.request(KEY, flush) : flush();
    } catch {
      state.error = failed;
    }
    return state.error;
  };
  return state;
}

// Synchronous snapshot API retained for existing callers. UI writes use openHistory.
export function saveHistory(records) {
  try {
    const store = read();
    if (store.extraRaw !== null) return {ok:false, error:conflict};
    const ids = new Set(records.map(idOf));
    if (!records.every(isRecord) || ids.size !== records.length) throw Error('invalid history');
    if (store.base.some(row => !ids.has(idOf(row)))) return {ok:false, error:conflict};
    const error = records.length > 500 ? limit : write(store, KEY, JSON.stringify(records));
    return {ok: !error, error};
  } catch {
    return {ok:false, error:failed};
  }
}
