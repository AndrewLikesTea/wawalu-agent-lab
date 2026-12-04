// Versioned evidence, separate from the legacy count-only browser cache.
// Preserve the responses so a dated fallback remains auditable after feeds roll on.
import { EVENTS_URLS, SOURCE_REPOSITORIES, liveGithubEvents, countMergedPullRequests } from './public-merges.js';
export const EVIDENCE_KEY = 'shiplog.merge-event-evidence.v2';
export const SAMPLE_SCOPE = 'Latest 30 combined events from up to 30 events per repository; a partial sample, not an all-time total or a complete date-window total.';

export function createEvidence(payloads, asOf) {
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) return null;
  if (!Array.isArray(payloads) || payloads.length !== EVENTS_URLS.length
    || !payloads.every((batch, index) => Array.isArray(batch) && batch.length <= 30 && batch.every(event =>
      event && typeof event.type === 'string' && Number.isFinite(Date.parse(event.created_at))
      && (!event.repo?.name || event.repo.name === SOURCE_REPOSITORIES[index])
      && (event.type !== 'PullRequestEvent' || (typeof event.payload?.action === 'string'
        && typeof event.payload?.pull_request?.merged === 'boolean'))))) return null;
  // Keep only what the count is rebuilt from: raw event payloads run to
  // megabytes, too large for localStorage, a committed record or an href.
  const slim = payloads.map(batch => liveGithubEvents(batch).map(({ id, type, created_at, repo, payload }) => ({
    id: id ?? null, type, created_at, repo: { name: repo?.name ?? null },
    ...(type === 'PullRequestEvent' && { payload: { action: payload.action, pull_request: {
      number: payload.pull_request.number, merged: payload.pull_request.merged, html_url: payload.pull_request.html_url ?? null } } }),
  })));
  const events = slim.flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 30);
  const countable = liveGithubEvents(events);
  if (!countable.length) return null;
  const dates = countable.map(event => Date.parse(event.created_at));
  return {
    schemaVersion: 2, scope: SAMPLE_SCOPE, sources: [...EVENTS_URLS],
    takenAt: asOf.toISOString(), windowStart: new Date(Math.min(...dates)).toISOString(),
    windowEnd: new Date(Math.max(...dates)).toISOString(),
    count: countMergedPullRequests(countable), total: countable.length, payloads: slim,
  };
}

export function parseEvidence(value) {
  if (value?.schemaVersion !== 2 || value.scope !== SAMPLE_SCOPE
    || JSON.stringify(value.sources) !== JSON.stringify(EVENTS_URLS)) return null;
  const rebuilt = createEvidence(value.payloads, new Date(value.takenAt));
  if (!rebuilt || ['count', 'total', 'takenAt', 'windowStart', 'windowEnd'].some(key => rebuilt[key] !== value[key])) return null;
  return rebuilt;
}

export function readEvidence(storage) {
  try { return parseEvidence(JSON.parse(storage?.getItem(EVIDENCE_KEY) ?? 'null')); }
  catch { return null; }
}
export function saveEvidence(storage, evidence) {
  try { storage?.setItem(EVIDENCE_KEY, JSON.stringify(evidence)); } catch { /* Storage is optional. */ }
}
