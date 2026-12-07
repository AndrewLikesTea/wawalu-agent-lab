import test from "node:test";
import assert from "node:assert/strict";
import { bindPilotResults, PILOT_RESULTS_KEY, RESULTS_DISCLOSURE } from "../src/shiplog-pilot-results.js";
import { PILOT_SCORECARD_CRITERIA } from "../src/shiplog-pilot-scorecard.js";
import { loadPage, typeText, pressEnter, textOf } from "./support/browser.js";
import { importPageModule } from "./support/page-module.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));
async function open(t, options = {}) {
  const page = await loadPage(new URL("../src/index.html", import.meta.url));
  t.after(() => page.restore());
  bindPilotResults(page.document, options);
  const get = (id) => page.document.getElementById(id);
  const enter = (i, key, text) => { get(`pilot-result-${i}-${key}`).focus(); typeText(page.document, text); };
  return { ...page, get, enter };
}

test("blank defaults, semantic per-area fields, whitespace and basis-only copy gating", async (t) => {
  const { get, enter, document } = await open(t);
  assert.deepEqual(get("pilot-results-fields").querySelectorAll("legend").map(textOf), PILOT_SCORECARD_CRITERIA.map(([title]) => title));
  for (let i = 0; i < 4; i++) for (const key of ["observation", "basis"]) {
    const id = `pilot-result-${i}-${key}`;
    assert.equal(get(id).value, "");
    assert.ok(document.querySelector(`label[for="${id}"]`));
  }
  enter(0, "observation", "   \n");
  enter(1, "basis", "5 decisions");
  assert.equal(get("copy-pilot-results").disabled, true);
  assert.equal(get("pilot-results-summary").hidden, true);
  assert.equal(get("pilot-results-status").getAttribute("role"), "status");
});

test("each area persists, reloads, copies exact disclosures and stated bases, then clears only its key", async (t) => {
  const writes = [];
  const page = await open(t, { clipboard: { writeText: async (text) => writes.push(text) } });
  const entries = PILOT_SCORECARD_CRITERIA.map((_, i) => ({ observation: `Observation ${i}`, basis: `Basis ${i}` }));
  entries.forEach((entry, i) => { page.enter(i, "observation", entry.observation); page.enter(i, "basis", entry.basis); });
  assert.deepEqual(JSON.parse(page.storage.getItem(PILOT_RESULTS_KEY)), { version: 1, entries });
  page.get("copy-pilot-results").focus(); pressEnter(page.document); await settle();
  const expected = ["Buyer-authored pilot summary", "Evaluator-provided pilot evidence, authored by the buyer. These entries are not Shiplog claims or endorsements. Data remains browser-local; it is not sent to Shiplog. Copying places this text on your clipboard for you to share. This evidence is separate from Shiplog’s repository-backed product-development proof, which documents work on Shiplog, not customer pilot outcomes.", ...entries.map((entry, i) => `${PILOT_SCORECARD_CRITERIA[i][0]}\nObservation: ${entry.observation}\nSample-size or timing basis: ${entry.basis}`)].join("\n\n");
  assert.equal(RESULTS_DISCLOSURE, expected.split("\n\n")[1]);
  assert.deepEqual(writes, [expected]);
  assert.equal(page.get("pilot-results-text").textContent, expected);
  const reloaded = await open(t, { storage: page.storage });
  assert.match(reloaded.get("pilot-results-status").textContent, /restored/);
  entries.forEach((entry, i) => assert.equal(reloaded.get(`pilot-result-${i}-observation`).value, entry.observation));
  page.storage.setItem("unrelated", "keep");
  reloaded.get("clear-pilot-results").focus(); pressEnter(reloaded.document);
  assert.equal(page.storage.getItem(PILOT_RESULTS_KEY), null);
  assert.equal(page.storage.getItem("unrelated"), "keep");
  assert.equal(reloaded.get("pilot-results-text").textContent, "");
  assert.equal(reloaded.get("copy-pilot-results").disabled, true);
  assert.equal(reloaded.get("pilot-result-0-observation").value, "");
  assert.equal(reloaded.document.activeElement, reloaded.get("clear-pilot-results"));
  const cleared = await open(t, { storage: page.storage });
  assert.equal(cleared.get("pilot-results-summary").hidden, true);
});

for (const raw of ["{broken", "null", '{"version":1,"entries":[]}', JSON.stringify({ version: 1, entries: Array(4).fill({ observation: 9, basis: "" }) })]) {
  test(`malformed storage starts blank: ${raw.slice(0, 35)}`, async (t) => {
    const storage = { getItem: () => raw, setItem() {}, removeItem() {} };
    const { get, enter } = await open(t, { storage });
    assert.match(get("pilot-results-status").textContent, /could not be read/);
    assert.equal(get("pilot-result-0-observation").value, "");
    enter(0, "observation", "New observation");
    assert.equal(get("copy-pilot-results").disabled, false);
  });
}

test("unavailable storage preserves usable page state and accurately reports failed clear", async (t) => {
  const fail = () => { throw new Error("Denied"); };
  const { get, enter } = await open(t, { storage: { getItem: fail, setItem: fail, removeItem: fail } });
  enter(2, "observation", "Handed off a record");
  assert.match(get("pilot-results-status").textContent, /could not be saved/);
  assert.equal(get("copy-pilot-results").disabled, false);
  get("clear-pilot-results").click();
  assert.match(get("pilot-results-status").textContent, /may return on reload/);
  assert.equal(get("pilot-results-text").textContent, "");
});

test("partial entries explicitly disclose missing basis; copy failure is selectable and retryable", async (t) => {
  let fail = true;
  const { get, enter, document } = await open(t, { clipboard: { writeText: async () => { if (fail) throw new Error("Denied"); } } });
  enter(0, "observation", "<b>Evaluator words</b>");
  enter(1, "basis", "Only a sample size");
  get("copy-pilot-results").click(); await settle();
  assert.equal(get("pilot-results-fallback").hidden, false);
  assert.equal(document.activeElement, get("pilot-results-manual"));
  assert.equal(get("pilot-results-manual").value, get("pilot-results-text").textContent);
  assert.match(get("pilot-results-manual").value, /Not provided by evaluator\./);
  assert.doesNotMatch(get("pilot-results-manual").value, /Only a sample size/);
  assert.equal(get("pilot-results-text").querySelector("b"), null);
  fail = false;
  get("copy-pilot-results").click(); await settle();
  assert.match(get("pilot-results-status").textContent, /summary copied/);
  assert.equal(get("pilot-results-fallback").hidden, true);
  get("clear-pilot-results").click();
  assert.equal(get("pilot-results-manual").value, "");
  assert.equal(get("pilot-results-fallback").hidden, true);
});

test("clearing during a pending copy never restores stale summary or fallback", async (t) => {
  let finish;
  const { get, enter } = await open(t, { clipboard: { writeText: () => new Promise((resolve) => { finish = resolve; }) } });
  enter(0, "observation", "Earlier observation");
  get("copy-pilot-results").click();
  get("clear-pilot-results").click();
  finish(); await settle();
  assert.equal(get("pilot-results-summary").hidden, true);
  assert.equal(get("pilot-results-manual").value, "");
  assert.match(get("pilot-results-status").textContent, /earlier summary was copied/);
});

test("summary follow-up preselects the existing topic without transferring observations", async (t) => {
  const { get, enter, document } = await open(t);
  await importPageModule("/homepage-buyer-intent.js");
  enter(0, "observation", "PRIVATE PILOT OBSERVATION");
  enter(0, "basis", "PRIVATE BASIS");
  get("pilot-results-follow-up").focus(); pressEnter(document);
  assert.equal(get("buyer-intent-topic").value, "pilot");
  assert.equal(document.activeElement, get("buyer-intent-topic"));
  assert.equal(get("buyer-intent-note"), null);
  assert.doesNotMatch(textOf(get("site-footer-panel")), /PRIVATE/);
  assert.equal(get("site-footer-email").value, "");
  assert.equal(get("pilot-result-0-observation").value, "PRIVATE PILOT OBSERVATION");
});

for (const clipboard of [null, {}]) test("missing clipboard exposes manual text", async (t) => {
  const { get, enter } = await open(t, { clipboard });
  enter(3, "observation", "Reviewed requirements");
  get("copy-pilot-results").click(); await settle();
  assert.equal(get("pilot-results-fallback").hidden, false);
  assert.match(get("pilot-results-manual").value, /Reviewed requirements/);
});

test("storage access itself may throw without preventing editing", async (t) => {
  const page = await loadPage(new URL("../src/index.html", import.meta.url));
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => { Object.defineProperty(globalThis, "localStorage", descriptor); page.restore(); });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("Denied getter"); } });
  assert.equal(bindPilotResults(page.document), true);
  const field = page.document.getElementById("pilot-result-0-observation");
  field.focus(); typeText(page.document, "Still usable");
  assert.match(page.document.getElementById("pilot-results-status").textContent, /could not be saved/);
  assert.equal(page.document.getElementById("copy-pilot-results").disabled, false);
});

test("write failure after successful restore keeps edits and warns about older saved entries", async (t) => {
  const entries = PILOT_SCORECARD_CRITERIA.map(() => ({ observation: "Saved", basis: "A stated basis" }));
  const storage = { getItem: () => JSON.stringify({ version: 1, entries }), setItem() { throw new Error("Quota"); } };
  const { get, enter } = await open(t, { storage });
  enter(0, "observation", " with new edits");
  assert.equal(get("pilot-result-0-observation").value, "Saved with new edits");
  assert.match(get("pilot-results-text").textContent, /Saved with new edits/);
  assert.match(get("pilot-results-status").textContent, /older saved entries may return/);
});
