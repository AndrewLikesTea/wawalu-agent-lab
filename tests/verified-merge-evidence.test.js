import test from "node:test";
import assert from "node:assert/strict";
import { loadPage, textOf } from "./support/browser.js";
import { loadActivity } from "../src/agents.js";
import { EVENTS_URLS, readPublicEvents } from "../src/public-merges.js";
import { EVIDENCE_KEY, EVIDENCE_SCOPE, readEvidence, saveEvidence } from "../src/verified-merge-evidence.js";
const pageURL = new URL("../src/agents.html", import.meta.url);
const event = { type: "PullRequestEvent", created_at: "2026-12-01T00:00:00Z", payload: { action: "closed", pull_request: { number: 1, merged: true } } };
const good = async (url) => ({ ok: true, json: async () => url.includes("paint-lab") ? [event] : [] });
const bad = async () => { throw new Error("offline"); };

test("verified evidence survives initial failure and retries, and successful verification replaces it", async () => {
  const page = await loadPage(pageURL);
  try {
    const root = page.document;
    const readout = () => textOf(root.querySelector("#merged-figure-readout"));
    await loadActivity(root, bad, page.storage);
    assert.match(readout(), /No verified fallback/);
    await loadActivity(root, good, page.storage);
    assert.match(readout(), /1merged pull request/);
    const saved = readEvidence(page.storage);
    assert.equal(saved.count, 1);
    assert.match(readout(), /Last verification date:.*not an all-time|not an all-time.*Last verification date:/s);
    assert.ok(EVENTS_URLS.every(url => root.querySelectorAll("a").some(a => a.href === url)));
    assert.match(textOf(root.querySelector("#merged-figure")), /Repository-backed.*synthetic personas and prompt traces/);
    let reject;
    const pending = loadActivity(root, () => new Promise((_, no) => { reject = no; }), page.storage);
    assert.match(readout(), /Last verified fallback.*not live.*Verification in progress/);
    assert.match(readout(), /1merged pull request/);
    reject(new Error("offline"));
    await pending;
    assert.match(readout(), /keeping the prior evidence/);
    assert.equal(readEvidence(page.storage).asOf.toISOString(), saved.asOf.toISOString());
    await loadActivity(root, async () => ({ ok: true, json: async () => [{ ...event, payload: { action: "closed" } }] }), page.storage);
    assert.match(readout(), /Last verified fallback/);
    await loadActivity(root, async () => ({ ok: true, json: async () => [{ ...event, payload: { action: "closed", pull_request: { number: 1, merged: false } } }] }), page.storage);
    assert.match(readout(), /0merged pull requests/);
    assert.doesNotMatch(readout(), /Last verified fallback/);
  } finally { page.restore(); }
});

test("durable evidence is present before the initial request settles", async () => {
  const page = await loadPage(pageURL);
  try {
    saveEvidence(page.storage, { count: 2, total: 3, asOf: new Date("2026-12-01T00:00:00Z") });
    let reject;
    const pending = loadActivity(page.document, () => new Promise((_, r) => { reject = r; }), page.storage);
    assert.match(textOf(page.document.querySelector("#merged-figure-readout")), /2merged pull requests.*2026-12-01/s);
    reject(new Error("offline"));
    await pending;
  } finally { page.restore(); }
});

test("retrieval rejects partial and malformed repository responses", async () => {
  for (const fetcher of [async url => ({ ok: url.includes("paint-lab"), json: async () => [event] }),
    async () => ({ ok: true, json: async () => [{ ...event, payload: {} }] })]) {
    await assert.rejects(readPublicEvents(fetcher, undefined, { requireComplete: true }));
  }
  const storage = { getItem: () => JSON.stringify({ version: 1, count: 42 }) };
  assert.equal(readEvidence(storage), null);
  assert.equal(readEvidence({ getItem: () => JSON.stringify({ version: 1, sources: EVENTS_URLS, scope: EVIDENCE_SCOPE, count: 1, total: 1, asOf: "2999-01-01T00:00:00Z" }) }), null);
  assert.ok(EVIDENCE_KEY);
});
