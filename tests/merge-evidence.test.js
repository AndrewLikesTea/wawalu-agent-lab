import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createEvidence, parseEvidence, EVIDENCE_KEY } from '../src/merge-evidence.js';
import { loadActivity, EVENTS_URLS, RECORDED_COUNT_URL } from '../src/agents.js';
import { loadPage, textOf } from './support/browser.js';

const date = '2026-10-01T12:00:00.000Z';
const event = (number, merged = true) => ({
  id: String(number), type: 'PullRequestEvent', created_at: '2026-10-01T10:00:00.000Z',
  repo: { name: 'AndrewLikesTea/paint-lab' },
  payload: { action: 'closed', pull_request: { number, merged, title: 'Change', head: { ref: 'agent/fullstack/change' } } },
});
const batches = [[event(1), event(2, false)], []];
const record = createEvidence(batches, new Date(date));
const ok = payload => ({ ok: true, headers: { get: name => name === 'date' ? date : null }, json: async () => payload });
const pageURL = new URL('../src/agents.html', import.meta.url);
const state = document => document.querySelector('#merged-figure').dataset.state;
const readout = document => textOf(document.querySelector('#merged-figure-readout'));
const fetcher = (mode, saved = record) => async url => {
  if (url === RECORDED_COUNT_URL) return ok(saved);
  if (mode === 'fail') throw new Error('offline');
  return ok(url === EVENTS_URLS[0] ? batches[0] : batches[1]);
};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('evidence reconstructs the count, exact scope, sources and date; rejects tampering', () => {
  assert.deepEqual(parseEvidence(record), record);
  for (const bad of [{ count: 99 }, { total: 4 }, { sources: [] }, { windowStart: date }, { scope: 'all-time' }, { takenAt: 'bad' }]) {
    assert.equal(parseEvidence({ ...record, ...bad }), null);
  }
  assert.equal(createEvidence([batches[0]], new Date(date)), null);
  assert.equal(createEvidence([[{ ...event(1), repo: { name: 'other/repo' } }], []], new Date(date)), null);
  assert.equal(createEvidence([[{ ...event(1), created_at: 'bad' }], []], new Date(date)), null);
  const large = [Array.from({ length: 30 }, (_, i) => event(i)), Array.from({ length: 30 }, (_, i) => ({ ...event(i + 30), repo: { name: 'AndrewLikesTea/wawalu-agent-lab' } }))];
  assert.equal(createEvidence(large, new Date(date)).total, 30);
});

test('initial failure uses auditable published evidence; failed retry preserves it; success replaces it', async t => {
  const page = await loadPage(pageURL, { storage: {} });
  t.after(() => page.restore());
  const { document } = page;
  await loadActivity(document, fetcher('fail'), page.storage);
  await tick();
  assert.equal(state(document), 'fallback');
  assert.match(readout(document), /Dated last-verified fallback, not live/);
  assert.ok(readout(document).includes(date));
  assert.ok(readout(document).includes(record.windowStart));
  for (const url of EVENTS_URLS) assert.ok(document.querySelector('.merged-figure-sources').querySelectorAll('a').some(a => a.href === url));
  const audit = document.querySelector('#merged-figure-readout').querySelectorAll('a')[0];
  assert.deepEqual(JSON.parse(decodeURIComponent(audit.href.split(',').slice(1).join(','))), record);
  let reject;
  const pending = loadActivity(document, url => url === RECORDED_COUNT_URL ? Promise.resolve(ok(null)) : new Promise((_, fail) => { reject = fail; }), page.storage, { settleAfterMs: 5 });
  assert.equal(state(document), 'retrying');
  assert.match(readout(document), /Retrying verification/);
  assert.ok(readout(document).includes(date));
  reject(new Error('offline'));
  await pending;
  assert.equal(state(document), 'fallback');
  const changed = async url => url === RECORDED_COUNT_URL ? ok(record) : ok(url === EVENTS_URLS[0] ? [event(3), event(4)] : []);
  await loadActivity(document, changed, page.storage);
  assert.equal(state(document), 'live');
  assert.equal(textOf(document.querySelector('.merged-figure-count')), '2');
  assert.doesNotMatch(readout(document), /Dated last-verified fallback|Retrying/);
  assert.equal(JSON.parse(page.storage.getItem(EVIDENCE_KEY)).count, 2);
});

test('unavailable explanation survives retries and timeout without inventing a number', async t => {
  const page = await loadPage(pageURL, { storage: {} });
  t.after(() => page.restore());
  await loadActivity(page.document, fetcher('fail', null), page.storage);
  assert.equal(state(page.document), 'unavailable');
  const explanation = readout(page.document);
  void loadActivity(page.document, () => new Promise(() => {}), page.storage, { settleAfterMs: 5 });
  assert.equal(state(page.document), 'retrying');
  assert.ok(readout(page.document).includes(explanation));
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(state(page.document), 'unavailable');
  assert.equal(page.document.querySelector('.merged-figure-count'), null);
});

test('served surface separates repository evidence from synthetic personas and traces', async () => {
  const html = await readFile(pageURL, 'utf8');
  assert.match(html, /repository-backed evidence is separate from the synthetic personas and prompt traces/);
  assert.match(html, /recent activity count covers only a sample of recent public GitHub activity; the all-time count above is the one to quote/);
  assert.doesNotMatch(html, /partial event sample|never an all-time total/);
});

test('stored verified evidence survives partial and malformed live responses', async t => {
  const page = await loadPage(pageURL, { storage: {} });
  t.after(() => page.restore());
  page.storage.setItem(EVIDENCE_KEY, JSON.stringify(record));
  for (const bad of [
    { ok: false, status: 429 },
    ok([{ ...event(1), payload: {} }]),
    ok({ message: 'not events' }),
  ]) {
    await loadActivity(page.document, async url => url === RECORDED_COUNT_URL ? ok(null)
      : url === EVENTS_URLS[0] ? ok(batches[0]) : bad, page.storage);
    assert.equal(state(page.document), 'fallback');
    assert.equal(textOf(page.document.querySelector('.merged-figure-count')), '1');
    assert.ok(readout(page.document).includes(date));
  }
});

test('a late failed request cannot overwrite a newer verified response', async t => {
  const page = await loadPage(pageURL, { storage: {} });
  t.after(() => page.restore());
  let reject;
  const old = loadActivity(page.document, url => url === RECORDED_COUNT_URL ? Promise.resolve(ok(record))
    : new Promise((_, fail) => { reject = fail; }), page.storage);
  await loadActivity(page.document, fetcher('ok'), page.storage);
  reject(new Error('late failure'));
  await old;
  assert.equal(state(page.document), 'live');
});
