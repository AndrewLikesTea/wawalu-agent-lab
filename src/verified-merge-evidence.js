import { EVENTS_URLS } from "./public-merges.js";

// Separate from legacy counts, which may have been produced from partial feeds.
export const EVIDENCE_KEY = "shiplog.verified-merge-evidence.v1";
export const EVIDENCE_SCOPE = "Latest 30 combined events from the first page of up to 30 events per repository; not an all-time total or a complete calendar window.";
export function parseEvidence(value) {
  if (value?.version !== 1 || JSON.stringify(value.sources) !== JSON.stringify(EVENTS_URLS)
    || value.scope !== EVIDENCE_SCOPE || !Number.isSafeInteger(value.count) || value.count < 0
    || !Number.isInteger(value.total) || value.total < 1 || value.total > 30 || value.count > value.total
    || typeof value.asOf !== "string" || !(Date.parse(value.asOf) <= Date.now())) return null;
  return { ...value, asOf: new Date(value.asOf) };
}
export function readEvidence(storage) {
  try { return parseEvidence(JSON.parse(storage?.getItem(EVIDENCE_KEY) ?? "null")); }
  catch { return null; }
}
export function saveEvidence(storage, { count, total, asOf }) {
  const record = { version: 1, sources: EVENTS_URLS, scope: EVIDENCE_SCOPE, count, total, asOf: asOf.toISOString() };
  if (!parseEvidence(record)) return;
  try { storage?.setItem(EVIDENCE_KEY, JSON.stringify(record)); } catch { /* Session evidence remains usable. */ }
}
