// The completed-demo note (#3236): the finished four-step demo's pilot link
// opens the home page's follow-up request with "A pilot evaluation" chosen and
// an editable note saying the demo was completed, and says that no record
// content travels with it.
//
// Both halves of the contract run here. The stubbed transport hands the exact
// request the page built to `handleLeadRequest` over a memory store, so a note
// the endpoint would refuse cannot pass as a stubbed 201.

import test from "node:test";
import assert from "node:assert/strict";

import { STORAGE_KEY, initDecisionLog } from "../src/app.js";
import { RELEASE_STORAGE_KEY } from "../src/releases.js";
import { FOLLOW_UP_INTENTS } from "../src/lead-capture.js";
import { createMemoryLeadStore, FOLLOW_UP_TOPICS, handleLeadRequest } from "../src/leads.js";
import { loadPage, pressEnter, tabSequence, textOf, typeText } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";

const HOME = new URL("../src/index.html", import.meta.url);
const EMAIL = "evaluator@example.com";

// Distinctive strings no copy on the site contains, so finding any of them in
// the request body can only mean record content leaked into it.
const DECISION = {
  id: "d-zebra-quasar-7731",
  title: "Zebra-Quasar ledger cutover",
  context: "Marmalade-context sentence about the cutover.",
  alternatives: "Pomegranate fallback replica.",
  owner: "Ottoline Vantablack",
  status: "accepted",
  createdAt: "2026-05-02T09:00:00.000Z",
};
const RELEASE = {
  id: "r-quokka-9-8-7",
  version: "v9.8.7-quokka",
  title: "Tangerine throughput release",
  description: "Kumquat summary of what shipped.",
  owner: "Ottoline Vantablack",
  status: "completed",
  releasedOn: "2026-05-20",
  createdAt: "2026-05-20T09:00:00.000Z",
  decisionIds: [DECISION.id],
};
const RECORD_STRINGS = [
  ...Object.values(DECISION).filter((value) => typeof value === "string" && value !== "accepted"),
  ...Object.values(RELEASE).filter((value) => typeof value === "string" && value !== "completed"),
].filter((value) => !/^2026-/.test(value));

const byId = (document, id) => document.getElementById(id);

async function openHome(t, records) {
  const page = await loadPage(HOME, {
    storage: {
      [STORAGE_KEY]: JSON.stringify(records ? [DECISION] : []),
      [RELEASE_STORAGE_KEY]: JSON.stringify(records ? [RELEASE] : []),
    },
  });
  t.after(() => page.restore());
  await initDecisionLog(page.document, page.storage, {
    seed: { decisions: [], releases: [] },
    location: { pathname: "/", search: "", hash: "" },
    history: { replaceState() {} },
  });
  await importPageModule("/site-footer-page.js");
  const api = await importPageModule("/homepage-buyer-intent.js");
  return { document: page.document, api };
}

/** Route /api/leads through the real handler, and keep every body it was sent. */
function interceptLeads(t) {
  const passthrough = globalThis.fetch;
  const store = createMemoryLeadStore();
  const bodies = [];
  const statuses = [];
  globalThis.fetch = async (url, options) => {
    if (url !== "/api/leads") return passthrough(url, options);
    bodies.push(options.body);
    const response = await handleLeadRequest(new Request("https://test.invalid/api/leads", options), { store });
    statuses.push(response.status);
    return response;
  };
  t.after(() => { globalThis.fetch = passthrough; });
  return { bodies, statuses };
}

function retype(document, id, value) {
  const field = byId(document, id);
  field.focus();
  field.value = "";
  if (value) typeText(document, value);
}

async function submit(document) {
  retype(document, "site-footer-email", EMAIL);
  pressEnter(document);
  await waitFor(() => ["success", "error"].includes(byId(document, "site-footer-form").dataset.state),
    "the follow-up submission to settle");
}

test("the pilot action is absent before all four steps are done", async (t) => {
  const before = await openHome(t, false);
  assert.equal(byId(before.document, "evaluation-path-done").hidden, true);
  assert.ok(!tabSequence(before.document).some((node) => node.getAttribute("id") === "evaluation-path-pilot"),
    "the pilot action is reachable before the demo is finished");
  assert.equal(before.document.querySelectorAll("#buyer-intent-note").length, 0);
});

test("the finished demo offers the pilot action, which draws nothing until used", async (t) => {
  const after = await openHome(t, true);
  assert.equal(byId(after.document, "evaluation-path-done").hidden, false);
  const link = byId(after.document, "evaluation-path-pilot");
  assert.ok(tabSequence(after.document).includes(link), "the finished demo does not offer the pilot action");
  assert.equal(link.getAttribute("data-buyer-intent"), "pilot");
  assert.ok(link.hasAttribute("data-demo-note"));
  // Arriving draws nothing: the note waits for the action.
  assert.equal(after.document.querySelectorAll("#buyer-intent-note").length, 0);
});

test("the pilot action selects a pilot evaluation and draws an editable, labelled note", async (t) => {
  const { document, api } = await openHome(t, true);
  byId(document, "evaluation-path-pilot").click();

  const topic = byId(document, "buyer-intent-topic");
  assert.equal(topic.value, "pilot");
  // The harness select takes any value, so the option has to really exist.
  const pilot = topic.querySelectorAll("option").filter((option) => option.getAttribute("value") === "pilot");
  assert.equal(pilot.length, 1);
  assert.equal(textOf(pilot[0]), FOLLOW_UP_INTENTS.pilot);
  assert.equal(FOLLOW_UP_INTENTS.pilot, "A pilot evaluation");

  const notes = byId(document, "site-footer-form").querySelectorAll("#buyer-intent-note");
  assert.equal(notes.length, 1, "the note is not inside the form it is sent with");
  const note = notes[0];
  assert.equal(note.tagName, "INPUT");
  assert.equal(note.getAttribute("type"), "text", "the note must be visible, not hidden");
  assert.equal(note.getAttribute("name"), "message");
  assert.equal(note.value, api.DEMO_NOTE);
  assert.match(api.DEMO_NOTE, /four-step Shiplog demo/);
  const labels = document.querySelectorAll('label[for="buyer-intent-note"]');
  assert.equal(labels.length, 1);
  assert.equal(textOf(labels[0]), api.DEMO_NOTE_LABEL);
  assert.ok(tabSequence(document).includes(note), "the note cannot be edited from the keyboard");
  // The demo note follows the address field, so focus still lands on the email.
  const stops = tabSequence(document).map((node) => node.getAttribute("id"));
  assert.ok(stops.indexOf("site-footer-email") < stops.indexOf("buyer-intent-note"));
  assert.equal(document.activeElement.getAttribute("id"), "site-footer-email");

  // What is and is not sent, said where the address is typed, and read with the note.
  const privacy = textOf(byId(document, "site-footer-note"));
  assert.equal(privacy, api.DEMO_NOTE_PRIVACY);
  assert.match(privacy, /No decision titles, release details or other records stored in this browser are included automatically\./);
  assert.doesNotMatch(privacy, /nothing else on this page is sent/);
  assert.equal(note.getAttribute("aria-describedby"), "site-footer-note");
  assert.match(textOf(byId(document, "buyer-intent-carried")), /^Discussion topic: A pilot evaluation\. The topic itself is not sent/);

  // A second activation keeps one note and does not refill an edited one.
  retype(document, "buyer-intent-note", "Kept");
  byId(document, "evaluation-path-pilot").click();
  assert.equal(document.querySelectorAll("#buyer-intent-note").length, 1);
  assert.equal(byId(document, "buyer-intent-note").value, "Kept");
});

test("the prefilled note is sent, and no record content is", async (t) => {
  const { document, api } = await openHome(t, true);
  const { bodies, statuses } = interceptLeads(t);
  // The records are really on the page, so their absence below means something.
  assert.match(textOf(byId(document, "completion-proof-lines")), /v9\.8\.7-quokka/);

  byId(document, "evaluation-path-pilot").click();
  await submit(document);

  assert.deepEqual(statuses, [201]);
  const body = JSON.parse(bodies[0]);
  assert.deepEqual(Object.keys(body).sort(), ["email", "message", "purpose", "topic"]);
  assert.equal(body.purpose, "follow_up_homepage");
  assert.equal(body.topic, FOLLOW_UP_TOPICS.follow_up_homepage);
  assert.equal(body.message, api.DEMO_NOTE);
  assert.ok(RECORD_STRINGS.length >= 8);
  for (const value of RECORD_STRINGS) {
    assert.ok(!bodies[0].includes(value), `the request carried record content: ${value}`);
  }

  // The success state: received, and when a person replies.
  const shown = textOf(byId(document, "site-footer-panel"));
  assert.match(shown, /received/);
  assert.match(shown, /two working days/);
});

test("an edited note is sent as edited", async (t) => {
  const { document } = await openHome(t, true);
  const { bodies, statuses } = interceptLeads(t);
  byId(document, "evaluation-path-pilot").click();
  retype(document, "buyer-intent-note", "We finished the demo; can we pilot with two teams?");
  await submit(document);
  assert.deepEqual(statuses, [201]);
  assert.equal(JSON.parse(bodies[0]).message, "We finished the demo; can we pilot with two teams?");
  assert.equal(byId(document, "site-footer-form").dataset.state, "success");
});

test("a cleared note sends the request with no message at all", async (t) => {
  const { document } = await openHome(t, true);
  const { bodies, statuses } = interceptLeads(t);
  byId(document, "evaluation-path-pilot").click();
  retype(document, "buyer-intent-note", "");
  assert.equal(byId(document, "buyer-intent-note").value, "");
  await submit(document);
  assert.deepEqual(statuses, [201]);
  assert.deepEqual(Object.keys(JSON.parse(bodies[0])).sort(), ["email", "purpose", "topic"]);
  assert.match(textOf(byId(document, "site-footer-panel")), /two working days/);
});

test("the endpoint takes an optional message on the homepage purpose and still refuses an over-long one", async () => {
  const send = (extra) => handleLeadRequest(new Request("https://test.invalid/api/leads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, purpose: "follow_up_homepage", topic: FOLLOW_UP_TOPICS.follow_up_homepage, ...extra }),
  }), { store: createMemoryLeadStore() });
  assert.equal((await send({})).status, 201, "a plain homepage request stopped working");
  assert.equal((await send({ message: "Completed the demo." })).status, 201);
  const long = await send({ message: "x".repeat(201) });
  assert.equal(long.status, 422);
  assert.equal((await long.json()).error.code, "invalid_message");
  // Still no intent on this purpose: the note is the only new key.
  assert.equal((await send({ intent: "pilot" })).status, 400);
});
