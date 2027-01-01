// Sharing one recorded release as a read-only link (issue #3389).
//
// Three layers: the codec (pure), the shipped release page driven through the
// DOM harness (sender and recipient), and a source pin on the shared-view
// renderer, because the harness parses no markup and cannot catch an XSS bug.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { STORAGE_KEY } from "../src/app.js";
import { RELEASE_STORAGE_KEY, loadReleases } from "../src/releases.js";
import { loadDecisions } from "../src/app.js";
import {
  MAX_SHARE_CHARS,
  SHARE_FRAGMENT_PREFIX,
  decodeSharedRelease,
  encodeSharedRelease,
  readShareFragment,
  sharedReleaseUrl,
} from "../src/release-share-codec.js";
import {
  SHARED_ERROR_TITLE,
  SHARED_LABEL,
  SHARED_SAVED_STATUS,
  SHARE_LINK_BUTTON_LABEL,
  SHARE_LINK_COPIED_STATUS,
  SHARE_LINK_EXPLANATION,
  SHARE_LINK_FAILED_STATUS,
} from "../src/release-share-view.js";
import { initReleaseDetail } from "../src/release-page.js";
import { loadPage, tabSequence, textOf } from "./support/browser.js";

const PAGE = new URL("../src/release.html", import.meta.url);

const DECISIONS = [
  { id: "d-queue", title: "Adopt a durable job queue", context: "Work was lost on deploys.", owner: "Kai", status: "accepted", createdAt: "2026-02-01T00:00:00.000Z" },
  { id: "d-flags", title: "Ship behind feature flags", context: "Rollbacks were manual.", owner: "Priya", status: "proposed", createdAt: "2026-03-01T00:00:00.000Z" },
];
const RELEASE = {
  id: "r-mine", version: "v2.0.0", title: "Queue rollout", owner: "Ari", status: "planned",
  description: "Moves every job onto the queue.", createdAt: "2026-06-01T00:00:00.000Z",
  decisionIds: ["d-queue", "d-flags"],
};

const encode = (release = RELEASE, decisions = DECISIONS) => encodeSharedRelease(release, decisions);
const b64 = (string) => Buffer.from(string, "utf8").toString("base64url");
const settle = async () => { for (let turn = 0; turn < 3; turn += 1) await Promise.resolve(); };

// --- codec -----------------------------------------------------------------

test("a release and its decisions survive the round trip", () => {
  const encoded = encode();
  assert.match(encoded, /^[A-Za-z0-9_-]+$/, "base64url, safe in a fragment");
  assert.deepEqual(decodeSharedRelease(encoded), {
    v: 1,
    release: { title: "Queue rollout", status: "planned", owner: "Ari", summary: "Moves every job onto the queue." },
    decisions: [
      { title: "Adopt a durable job queue", status: "accepted", owner: "Kai", context: "Work was lost on deploys." },
      { title: "Ship behind feature flags", status: "proposed", owner: "Priya", context: "Rollbacks were manual." },
    ],
  });
  // Non-ASCII text goes through UTF-8, not Latin-1.
  const unicode = decodeSharedRelease(encode({ ...RELEASE, title: "Déploiement — 出荷 🚀" }, []));
  assert.equal(unicode.release.title, "Déploiement — 出荷 🚀");
});

test("only allowlisted fields go into the link", () => {
  const encoded = encode(
    { ...RELEASE, secret: "token-123", decisionIds: ["d-queue"] },
    [{ ...DECISIONS[0], alternatives: "Polling", supersedes: "x", internal: "token-456" }],
  );
  const json = Buffer.from(encoded, "base64url").toString("utf8");
  for (const leaked of ["token-123", "token-456", "r-mine", "d-queue", "createdAt", "Polling", "supersedes"]) {
    assert.ok(!json.includes(leaked), `${leaked} must not travel in the link`);
  }
  assert.deepEqual(Object.keys(JSON.parse(json)), ["v", "release", "decisions"]);
  assert.deepEqual(Object.keys(decodeSharedRelease(encoded).decisions[0]), ["title", "status", "owner", "context"]);
});

test("a record too long for a link is refused, never truncated", () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    ...DECISIONS[0], title: `Decision ${index}`, context: "x".repeat(900),
  }));
  assert.equal(encode(RELEASE, many), null);
  assert.ok(MAX_SHARE_CHARS >= 4000 && MAX_SHARE_CHARS <= 8000);
});

test("tampered links decode to null without throwing", () => {
  const good = encode();
  const flipped = `${good.slice(0, 10)}${good[10] === "A" ? "B" : "A"}${good.slice(11)}`;
  const payload = JSON.parse(Buffer.from(good, "base64url").toString("utf8"));
  const cases = {
    flipped,
    truncated: good.slice(0, Math.floor(good.length / 2)),
    notBase64: "%%%not*base64",
    notJson: b64("this is not json"),
    badUtf8: Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url"),
    wrongVersion: b64(JSON.stringify({ ...payload, v: 2 })),
    missingField: b64(JSON.stringify({ ...payload, release: { ...payload.release, owner: undefined } })),
    numberField: b64(JSON.stringify({ ...payload, release: { ...payload.release, title: 7 } })),
    decisionsNotArray: b64(JSON.stringify({ ...payload, decisions: {} })),
    decisionNotObject: b64(JSON.stringify({ ...payload, decisions: ["nope"] })),
    decisionNull: b64(JSON.stringify({ ...payload, decisions: [null] })),
    overlongField: b64(JSON.stringify({ ...payload, release: { ...payload.release, owner: "o".repeat(500) } })),
    empty: "",
  };
  for (const [name, input] of Object.entries(cases)) {
    assert.doesNotThrow(() => decodeSharedRelease(input), name);
    assert.equal(decodeSharedRelease(input), null, `${name} must not decode`);
  }
  assert.equal(decodeSharedRelease(undefined), null);
});

test("the record rides in the fragment, never the query string", () => {
  const url = new URL(sharedReleaseUrl("https://labs.wawalu.org", encode()));
  assert.equal(url.pathname, "/release.html");
  assert.equal(url.search, "", "a query string is sent to the server");
  assert.ok(url.hash.startsWith(SHARE_FRAGMENT_PREFIX));
  assert.equal(readShareFragment(url.hash), encode());
  assert.equal(readShareFragment("#decision-1"), null);
});

// --- sender ----------------------------------------------------------------

async function openRecorded(t, { release = RELEASE, decisions = DECISIONS, clipboard } = {}) {
  const page = await loadPage(PAGE, {
    storage: { [STORAGE_KEY]: JSON.stringify(decisions), [RELEASE_STORAGE_KEY]: JSON.stringify([release]) },
    location: { search: `?id=${release.id}` },
  });
  t.after(() => page.restore());
  initReleaseDetail({ clipboard });
  return page;
}

const shareButtons = (page) => page.document.querySelectorAll(".detail-share-link-button");

test("a recorded release offers the read-only link, keyboard-reachable and explained", async (t) => {
  const written = [];
  const page = await openRecorded(t, { clipboard: { writeText: async (text) => { written.push(text); } } });
  const buttons = shareButtons(page);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].tagName, "BUTTON");
  assert.equal(textOf(buttons[0]), SHARE_LINK_BUTTON_LABEL);
  assert.equal(SHARE_LINK_BUTTON_LABEL, "Copy read-only link to this release");
  assert.ok(tabSequence(page.document).includes(buttons[0]), "the control is in the tab order");
  const help = page.document.querySelector("#detail-share-link-help");
  assert.equal(textOf(help), SHARE_LINK_EXPLANATION);
  for (const claim of [/inside the link itself/, /not stored on the Shiplog server/, /anyone who has the link can read it/]) {
    assert.match(SHARE_LINK_EXPLANATION, claim);
  }

  buttons[0].click();
  await settle();
  assert.equal(written.length, 1);
  assert.equal(written[0], sharedReleaseUrl("https://labs.wawalu.org", encode()));
  const status = page.document.querySelector("#detail-share-link-status");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.equal(textOf(status), SHARE_LINK_COPIED_STATUS);
});

test("without a clipboard the link is shown in a read-only field", async (t) => {
  const page = await openRecorded(t, { clipboard: undefined });
  shareButtons(page)[0].click();
  await settle();
  assert.equal(textOf(page.document.querySelector("#detail-share-link-status")), SHARE_LINK_FAILED_STATUS);
  const field = page.document.querySelector("#detail-share-link-field");
  assert.equal(field.readOnly, true);
  assert.equal(field.value, sharedReleaseUrl("https://labs.wawalu.org", encode()));
  assert.equal(page.document.activeElement, field, "manual copy receives keyboard focus");
  assert.equal(field.getAttribute("aria-describedby"), "detail-share-link-help detail-share-link-status");
  let selections = 0;
  field.select = () => { selections += 1; };
  shareButtons(page)[0].click();
  await settle();
  assert.equal(page.document.querySelectorAll("#detail-share-link-field").length, 1);
  assert.equal(page.document.activeElement, field);
  assert.equal(selections, 1, "retry selects the existing link for copying");
});

test("an oversize release shows the file route instead of the button", async (t) => {
  const decisions = Array.from({ length: 12 }, (_, index) => ({
    ...DECISIONS[0], id: `d-${index}`, title: `Decision ${index}`, context: "x".repeat(900),
  }));
  const page = await openRecorded(t, { release: { ...RELEASE, decisionIds: decisions.map(({ id }) => id) }, decisions });
  assert.equal(shareButtons(page).length, 0);
  const message = page.document.querySelector(".detail-share-link-too-long");
  assert.match(textOf(message), /too long to fit in a link/);
  assert.match(textOf(message), /“Download this demo for a teammate”/);
  assert.equal(message.querySelector("a").getAttribute("href"), "/#demo-handoff-download");
});

test("a shipped example gets no read-only link", async (t) => {
  const page = await loadPage(PAGE, { location: { search: "?id=demo-r-1-3-0" } });
  t.after(() => page.restore());
  initReleaseDetail();
  assert.equal(page.document.querySelectorAll(".detail-share-link").length, 0);
});

// --- recipient -------------------------------------------------------------

async function openShared(t, hash) {
  const page = await loadPage(PAGE, { location: { hash } });
  t.after(() => page.restore());
  const writes = [];
  const setItem = page.storage.setItem;
  const getItem = page.storage.getItem;
  const reads = [];
  page.storage.setItem = (key, value) => { writes.push(key); setItem(key, value); };
  page.storage.getItem = (key) => { reads.push(key); return getItem(key); };
  initReleaseDetail();
  return { page, writes, reads };
}

test("a shared link renders every field read-only and writes nothing", async (t) => {
  const { page, writes, reads } = await openShared(t, `#share=${encode()}`);
  const detail = page.document.querySelector("#release-detail");
  assert.equal(detail.getAttribute("aria-busy"), "false");
  const text = textOf(detail);
  assert.match(text, new RegExp(SHARED_LABEL));
  for (const value of ["Queue rollout", "planned", "Ari", "Moves every job onto the queue.",
    "Adopt a durable job queue", "accepted", "Kai", "Work was lost on deploys.",
    "Ship behind feature flags", "proposed", "Priya", "Rollbacks were manual."]) {
    assert.ok(text.includes(value), `${value} is on the shared view`);
  }
  assert.deepEqual(writes, [], "nothing is stored before the reader asks");
  assert.deepEqual(reads, [], "the link is decoded instead of reading this browser's log");
  // The only control inside the record is the save button: no edit or delete.
  const buttons = detail.querySelectorAll("button");
  assert.equal(buttons.length, 1);
  assert.equal(textOf(buttons[0]), "Save a copy to this browser");
});

test("saving writes exactly one release and its decisions, with fresh ids", async (t) => {
  const { page } = await openShared(t, `#share=${encode()}`);
  page.document.querySelector(".detail-share-save-button").click();
  const releases = loadReleases(page.storage);
  const decisions = loadDecisions(page.storage);
  assert.equal(releases.length, 1);
  assert.equal(decisions.length, 2);
  assert.notEqual(releases[0].id, "r-mine");
  assert.equal(releases[0].title, "Queue rollout");
  assert.equal(releases[0].status, "planned");
  assert.deepEqual(releases[0].decisionIds, decisions.map(({ id }) => id));
  assert.deepEqual(decisions.map(({ title }) => title), ["Adopt a durable job queue", "Ship behind feature flags"]);
  assert.ok(!decisions.some(({ id }) => id === "d-queue" || id === "d-flags"));
  const status = page.document.querySelector("#detail-share-save-status");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.match(textOf(status), new RegExp(SHARED_SAVED_STATUS));
  assert.equal(page.document.querySelector(".detail-share-save-button").disabled, true, "one press, one copy");
});

test("a failed save preserves existing records and lets the reader retry", async (t) => {
  const { page } = await openShared(t, `#share=${encode()}`);
  page.storage.setItem(STORAGE_KEY, JSON.stringify(DECISIONS));
  page.storage.setItem(RELEASE_STORAGE_KEY, JSON.stringify([RELEASE]));
  const setItem = page.storage.setItem;
  page.storage.setItem = (key, value) => {
    if (key === RELEASE_STORAGE_KEY) throw new Error("Storage full");
    setItem(key, value);
  };
  const button = page.document.querySelector(".detail-share-save-button");
  button.click();
  assert.match(textOf(page.document.querySelector("#detail-share-save-status")), /Could not save/);
  assert.ok(!button.disabled, "retry stays available");
  assert.deepEqual(JSON.parse(page.storage.getItem(STORAGE_KEY)), DECISIONS);
  assert.deepEqual(JSON.parse(page.storage.getItem(RELEASE_STORAGE_KEY)), [RELEASE]);
  assert.equal(page.document.querySelectorAll(".shared-decision").length, 2);
  page.storage.setItem = setItem;
  button.click();
  assert.equal(loadReleases(page.storage).length, 2);
  assert.equal(loadDecisions(page.storage).length, 4);
});

test("a tampered link says it could not be read and links to Releases", async (t) => {
  const good = encode();
  const { page, writes } = await openShared(t, `#share=${good.slice(0, good.length - 7)}`);
  const detail = page.document.querySelector("#release-detail");
  assert.match(textOf(detail), new RegExp(SHARED_ERROR_TITLE));
  assert.equal(detail.querySelectorAll(".release-shared").length, 0, "no partial record");
  assert.ok(!textOf(detail).includes("Queue rollout"));
  const links = Array.from(detail.querySelectorAll("a"));
  assert.equal(links.filter((a) => a.getAttribute("href") === "/releases.html").length, 1);
  assert.deepEqual(writes, []);
});

// --- markup safety ---------------------------------------------------------

test("shared text is drawn as literal text", async (t) => {
  const hostile = "<b>bold</b><script>x</script>";
  const { page } = await openShared(t, `#share=${encode({ ...RELEASE, title: hostile }, [{ ...DECISIONS[0], title: hostile }])}`);
  const detail = page.document.querySelector("#release-detail");
  assert.equal(textOf(detail.querySelector(".detail-version")), hostile);
  assert.equal(textOf(detail.querySelector(".shared-decision-title")), hostile);
  assert.equal(detail.querySelectorAll("script").length, 0);
});

test("the shared-view renderer never parses markup", async () => {
  const source = await readFile(new URL("../src/release-share-view.js", import.meta.url), "utf8");
  const code = source.replace(/^\s*\/\/.*$/gm, "");
  for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "DOMParser", "createContextualFragment"]) {
    assert.ok(!code.includes(sink), `${sink} must not appear in the shared-view renderer`);
  }
});
