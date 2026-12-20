// The optional team size and evaluation timeframe on a Shiplog follow-up
// request (#3328), from the select to the row and back.
//
// One source, src/follow-up-profile.js, holds both questions: the footer draws
// the selects from it by script, and src/leads.js refuses any key outside it.
// The selects ride only on the six forms that ask an intent, appear only once
// the visitor is filling the form in about Shiplog, and are never required, so
// no page's default tab order moves. The home page's form stays email-only.

import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { loadPage, parseHtml, pressEnter, textOf, typeText } from "./support/browser.js";
import { waitFor } from "./support/page-module.js";
import { createTestD1, MIGRATIONS } from "./support/d1-sqlite.js";
import { onRequest } from "../functions/api/leads.js";
import { initSiteFooter } from "../src/site-footer.js";
import { FOLLOW_UP_PROFILE, NOT_PROVIDED } from "../src/follow-up-profile.js";
import { FOLLOW_UP_PROFILE_KEYS, FOLLOW_UP_TOOL_TOPICS, FOLLOW_UP_TOPICS } from "../src/leads.js";
import { FOLLOW_UP_PRIVACY, FOLLOW_UP_PRIVACY_WITH_MESSAGE } from "../src/lead-capture.js";

const EMAIL = "buyer@example.com";
const SRC = new URL("../src/", import.meta.url);
const byId = (document, id) => document.getElementById(id);
const CARRYING = ["agents.html", "coach.html", "post.html", "profile.html", "releases.html", "social.html"];

const post = (db, body) => onRequest({
  request: new Request("https://labs.wawalu.org/api/leads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }),
  env: { DB: db },
});
const coach = (extra = {}) => ({
  email: EMAIL, purpose: "follow_up_coach", topic: FOLLOW_UP_TOPICS.follow_up_coach, intent: "pilot", ...extra,
});
const rows = (db) => db.raw.prepare("SELECT email, team_size, evaluation_timeframe FROM lead_submissions").all()
  .map((row) => ({ ...row }));

/* ------------------------------ the endpoint ------------------------------ */

test("the two keys are the module's, with a neutral choice in each", () => {
  assert.deepEqual(FOLLOW_UP_PROFILE_KEYS, ["team_size", "evaluation_timeframe"]);
  assert.deepEqual(FOLLOW_UP_PROFILE.map(([, label]) => label), ["Team size", "Evaluation timeframe"]);
  for (const [, , choices] of FOLLOW_UP_PROFILE) assert.equal(choices.not_sure, "Not sure");
  assert.equal(FOLLOW_UP_PROFILE[0][2].no_answer, "Prefer not to say");
});

test("valid choices are stored, omitted or null ones store NULL, and a repeat overwrites only what it gives", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const response = await post(db, coach({ team_size: "11_50", evaluation_timeframe: "quarter" }));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { captured: true, created: true, purpose: "follow_up_coach", intent: "pilot" });
  assert.equal((await post(db, coach({ email: "omitted@example.com" }))).status, 201);
  assert.equal((await post(db, coach({ email: "null@example.com", team_size: null, evaluation_timeframe: null }))).status, 201);
  assert.deepEqual(rows(db), [
    { email: EMAIL, team_size: "11_50", evaluation_timeframe: "quarter" },
    { email: "omitted@example.com", team_size: null, evaluation_timeframe: null },
    { email: "null@example.com", team_size: null, evaluation_timeframe: null },
  ]);
  assert.equal((await post(db, coach({ team_size: "201_plus" }))).status, 200);
  assert.deepEqual(rows(db)[0], { email: EMAIL, team_size: "201_plus", evaluation_timeframe: "quarter" });
});

test("an unknown or non-string value is refused with invalid_request, and nothing is written", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  for (const key of FOLLOW_UP_PROFILE_KEYS) {
    for (const value of ["11–50", "huge", "", 42, ["not_sure"], "toString"]) {
      const response = await post(db, coach({ [key]: value }));
      assert.equal(response.status, 400, `${key}: ${JSON.stringify(value)}`);
      assert.equal((await response.json()).error.code, "invalid_request");
    }
  }
  // Only a Shiplog request on a form that asks an intent may carry them.
  const tool = coach({ topic: FOLLOW_UP_TOOL_TOPICS.follow_up_coach, team_size: "1_10" });
  delete tool.intent;
  assert.equal((await post(db, tool)).status, 400, "a separate-tool request sends no Shiplog answers");
  assert.equal((await post(db, { email: EMAIL, purpose: "follow_up_homepage", topic: FOLLOW_UP_TOPICS.follow_up_homepage,
    team_size: "1_10" })).status, 400, "the home page's purpose takes neither");
  assert.equal(rows(db).length, 0, "a refused request stores nothing");
});

test("a database without migration 0016 still takes a request that chose neither", async (t) => {
  const db = await createTestD1({ migrations: MIGRATIONS.filter((name) => !name.startsWith("0016")) });
  t.after(() => db.close());
  assert.equal((await post(db, coach())).status, 201);
  assert.equal((await post(db, coach())).status, 200);
});

/* -------------------------------- the form -------------------------------- */

test("the six carrying pages name both fields in their privacy sentence; the home page names neither", async () => {
  const files = (await readdir(SRC)).filter((name) => name.endsWith(".html")).sort();
  const asking = [];
  for (const file of files) {
    const document = parseHtml(await readFile(new URL(file, SRC), "utf8"));
    if (!byId(document, "site-footer-intent")) continue;
    asking.push(file);
    assert.equal(textOf(byId(document, "site-footer-note")), FOLLOW_UP_PRIVACY_WITH_MESSAGE, file);
  }
  assert.deepEqual(asking, CARRYING);
  assert.match(FOLLOW_UP_PRIVACY_WITH_MESSAGE, /team size, evaluation timeframe/);
  assert.doesNotMatch(FOLLOW_UP_PRIVACY, /team size|timeframe/i);
});

function fill(document, id, text) {
  const field = byId(document, id);
  field.value = "";
  field.focus();
  typeText(document, text);
}

async function mount(file, transport) {
  const page = await loadPage(new URL(file, SRC));
  const calls = [];
  initSiteFooter(page.document, (url, options) => {
    calls.push(JSON.parse(options.body));
    return transport(url, options);
  });
  return { page, document: page.document, calls };
}

const hidden = (document, key) => byId(document, `site-footer-${key}`).parentNode.hidden === true
  && byId(document, `site-footer-${key}`).disabled === true;

for (const file of CARRYING) {
  test(`${file}: both selects carry the shared wording, stay hidden until a Shiplog request is being filled in, and are optional`, async () => {
    const { page, document } = await mount(file, () => new Response("{}"));
    try {
      for (const [key, label, choices] of FOLLOW_UP_PROFILE) {
        const select = byId(document, `site-footer-${key}`);
        assert.equal(document.querySelectorAll(`#site-footer-${key}`).length, 1, `${file}: one ${key}`);
        assert.equal(select.getAttribute("name"), key);
        assert.equal(select.required, false, `${file}: ${key} is never required`);
        assert.equal(textOf(document.querySelector(`label[for="site-footer-${key}"]`)), `${label} (optional)`);
        assert.deepEqual(select.options.map((option) => option.value), ["", ...Object.keys(choices)]);
        assert.deepEqual(select.options.map((option) => textOf(option)), ["Choose…", ...Object.values(choices)]);
        assert.equal(select.value, "", "the default choice is the omitted one");
        assert.ok(hidden(document, key), `${file}: ${key} is hidden before the visitor starts`);
      }
      fill(document, "site-footer-email", EMAIL);
      for (const key of FOLLOW_UP_PROFILE_KEYS) assert.ok(!hidden(document, key), `${file}: ${key} shows for Shiplog`);
      const tool = byId(document, "site-footer-subject-tool");
      if (tool) {
        tool.click();
        for (const key of FOLLOW_UP_PROFILE_KEYS) assert.ok(hidden(document, key), `${file}: ${key} hides for the separate tool`);
        byId(document, "site-footer-subject-shiplog").click();
        for (const key of FOLLOW_UP_PROFILE_KEYS) assert.ok(!hidden(document, key), `${file}: ${key} returns for Shiplog`);
      }
    } finally {
      page.restore();
    }
  });
}

test("index.html's email-only form gains neither select", async () => {
  const { page, document } = await mount("index.html", () => new Response("{}"));
  try {
    fill(document, "site-footer-email", EMAIL);
    for (const key of FOLLOW_UP_PROFILE_KEYS) assert.equal(document.querySelectorAll(`#site-footer-${key}`).length, 0);
  } finally {
    page.restore();
  }
});

/* ------------------------------ the receipt ------------------------------- */

const settled = (document) => waitFor(
  () => ["success", "error"].includes(byId(document, "site-footer-form").dataset.state),
  "the follow-up submission to settle");

test("coach.html: a chosen value goes on the wire as its key, and the receipt names it and the omitted one", async () => {
  const { page, document, calls } = await mount("coach.html", () => new Response(JSON.stringify({
    captured: true, created: true, purpose: "follow_up_coach", intent: "pilot",
  }), { status: 201, headers: { "content-type": "application/json" } }));
  try {
    byId(document, "site-footer-intent-pilot").click();
    fill(document, "site-footer-email", EMAIL);
    byId(document, "site-footer-team_size").value = "11_50";
    pressEnter(document);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "success", textOf(byId(document, "site-footer-status")));
    assert.equal(calls[0].team_size, "11_50");
    assert.equal(Object.hasOwn(calls[0], "evaluation_timeframe"), false, "an omitted answer stays off the wire");
    const receipt = textOf(byId(document, "site-footer-confirmation"));
    assert.ok(receipt.includes("Team size: 11–50."), receipt);
    assert.ok(receipt.includes(`Evaluation timeframe: ${NOT_PROVIDED}.`), receipt);
  } finally {
    page.restore();
  }
});

test("coach.html: a request about the separate tool sends neither answer and the receipt claims none", async () => {
  const { page, document, calls } = await mount("coach.html", () => new Response(JSON.stringify({
    captured: true, created: true, purpose: "follow_up_coach",
  }), { status: 201, headers: { "content-type": "application/json" } }));
  try {
    fill(document, "site-footer-email", EMAIL);
    byId(document, "site-footer-team_size").value = "11_50";
    byId(document, "site-footer-subject-tool").click();
    pressEnter(document);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "success", textOf(byId(document, "site-footer-status")));
    assert.equal(Object.hasOwn(calls[0], "team_size"), false);
    assert.doesNotMatch(textOf(byId(document, "site-footer-confirmation")), /Team size|Evaluation timeframe/);
  } finally {
    page.restore();
  }
});

/* --------------------------- the whole path ------------------------------- */

test("releases.html: the chosen answers reach the real endpoint and land in the row", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const page = await loadPage(new URL("releases.html", SRC));
  const { document } = page;
  initSiteFooter(document, (url, options) => onRequest({
    request: new Request(`https://labs.wawalu.org${url}`, options), env: { DB: db },
  }));
  try {
    byId(document, "site-footer-intent-demo").click();
    fill(document, "site-footer-email", EMAIL);
    byId(document, "site-footer-evaluation_timeframe").value = "exploring";
    pressEnter(document);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "success", textOf(byId(document, "site-footer-status")));
    assert.deepEqual(rows(db), [{ email: EMAIL, team_size: null, evaluation_timeframe: "exploring" }]);
    const receipt = textOf(byId(document, "site-footer-confirmation"));
    assert.ok(receipt.includes(`Team size: ${NOT_PROVIDED}.`) && receipt.includes("Evaluation timeframe: Just exploring."), receipt);
  } finally {
    page.restore();
  }
});
