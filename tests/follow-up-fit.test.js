// #3328: the footer's two optional Shiplog-fit questions, from the select a
// visitor sees to the column the endpoint writes and back to the receipt.
//
// Both halves read one constant, FOLLOW_UP_FIT in src/lead-capture.js, so the
// option list is asserted against it: the harness select accepts any value a
// test assigns, so a selected value alone proves nothing about the control.
import test from "node:test";
import assert from "node:assert/strict";
import { loadPage, pressEnter, textOf, typeText } from "./support/browser.js";
import { waitFor } from "./support/page-module.js";
import { createTestD1 } from "./support/d1-sqlite.js";
import { onRequest } from "../functions/api/leads.js";
import { initSiteFooter } from "../src/site-footer.js";
import { FOLLOW_UP_TOOL_TOPICS, FOLLOW_UP_TOPICS } from "../src/leads.js";
import { FOLLOW_UP_FIT } from "../src/lead-capture.js";

const EMAIL = "buyer@example.com";
const SRC = new URL("../src/", import.meta.url);
const byId = (document, id) => document.getElementById(id);

const NEUTRAL = ["Not sure", "Prefer not to say"];

test("the shared list holds the requested choices, both ending on the neutral pair", () => {
  assert.deepEqual(FOLLOW_UP_FIT.team_size, ["Team size", ["1–10", "11–50", "51–200", "201+", ...NEUTRAL]]);
  assert.deepEqual(FOLLOW_UP_FIT.evaluation_timeframe,
    ["Evaluation timeframe", ["This month", "This quarter", "Later this year", "Just exploring", ...NEUTRAL]]);
});

/* ------------------------------ the endpoint ------------------------------ */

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

test("migration 0016 adds two nullable columns", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const columns = db.raw.prepare("PRAGMA table_info(lead_submissions)").all();
  for (const name of ["team_size", "evaluation_timeframe"]) {
    const column = columns.find((row) => row.name === name);
    assert.ok(column, `${name} exists`);
    assert.equal(column.notnull, 0, `${name} is nullable`);
  }
});

test("listed choices are stored, and a missing one is stored as NULL", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const both = await post(db, coach({ team_size: "11–50", evaluation_timeframe: "This quarter" }));
  assert.equal(both.status, 201);
  const one = await post(db, coach({ email: "two@example.com", evaluation_timeframe: "Prefer not to say" }));
  assert.equal(one.status, 201);
  const none = await post(db, coach({ email: "three@example.com" }));
  assert.equal(none.status, 201);
  assert.deepEqual(rows(db), [
    { email: EMAIL, team_size: "11–50", evaluation_timeframe: "This quarter" },
    { email: "two@example.com", team_size: null, evaluation_timeframe: "Prefer not to say" },
    { email: "three@example.com", team_size: null, evaluation_timeframe: null },
  ]);
});

test("an unknown value, or one on a request that cannot ask, is a 400 and stores nothing", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  for (const body of [
    coach({ team_size: "500" }),
    coach({ evaluation_timeframe: "Next week" }),
    coach({ team_size: null }),
    coach({ team_size: ["1–10"] }),
    // A request about the separate tool asks no Shiplog question.
    { email: EMAIL, purpose: "follow_up_coach", topic: FOLLOW_UP_TOOL_TOPICS.follow_up_coach, team_size: "1–10" },
    // Nor does the homepage's email-only form.
    { email: EMAIL, purpose: "follow_up_homepage", topic: FOLLOW_UP_TOPICS.follow_up_homepage, team_size: "1–10" },
  ]) {
    const response = await post(db, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, "invalid_request");
  }
  assert.equal(rows(db).length, 0);
});

/* -------------------------------- the form -------------------------------- */

const reply = () => new Response(JSON.stringify({
  captured: true, created: true, purpose: "follow_up_coach", intent: "pilot",
}), { status: 201, headers: { "content-type": "application/json" } });

async function mountCoach(t) {
  const page = await loadPage(new URL("coach.html", SRC));
  t.after(() => page.restore());
  const calls = [];
  initSiteFooter(page.document, (url, options) => {
    calls.push(JSON.parse(options.body));
    return reply();
  });
  return { document: page.document, calls };
}

const fields = (document) => ["team_size", "evaluation_timeframe"].map((key) => byId(document, `site-footer-${key}`));

async function send(document) {
  const field = byId(document, "site-footer-email");
  field.focus();
  typeText(document, EMAIL);
  pressEnter(document);
  await waitFor(() => ["success", "error"].includes(byId(document, "site-footer-form").dataset.state),
    "the follow-up submission to settle");
}

test("both selects are labelled optional, list the shared choices, and are never required", async (t) => {
  const { document } = await mountCoach(t);
  for (const [select, [key, [label, choices]]] of fields(document).map((s, i) => [s, Object.entries(FOLLOW_UP_FIT)[i]])) {
    assert.equal(select.tagName, "SELECT");
    assert.equal(select.getAttribute("name"), key);
    assert.equal(textOf(document.querySelector(`label[for="${select.id}"]`)), `${label} (optional)`);
    assert.equal(select.required, false);
    assert.deepEqual(select.options.map((option) => option.value), ["", ...choices]);
    assert.deepEqual(select.options.map((option) => textOf(option)), ["No selection", ...choices]);
    assert.equal(select.value, "", "nothing is chosen for the visitor");
  }
  const order = byId(document, "site-footer-form").querySelectorAll("fieldset,select,input");
  const [team, timeframe] = fields(document);
  assert.ok(order.indexOf(byId(document, "site-footer-intent")) < order.indexOf(team));
  assert.ok(order.indexOf(team) < order.indexOf(timeframe));
  assert.ok(order.indexOf(timeframe) < order.indexOf(byId(document, "site-footer-email")));
});

test("the selects stay hidden until a Shiplog discussion is chosen, and hide again for the tool", async (t) => {
  const { document } = await mountCoach(t);
  const hidden = () => fields(document).map((select) => select.parentNode.hidden);
  assert.deepEqual(hidden(), [true, true], "hidden on first paint, so no tab stop is added");
  byId(document, "site-footer-intent-pilot").click();
  assert.deepEqual(hidden(), [false, false]);
  byId(document, "site-footer-subject-tool").click();
  assert.deepEqual(hidden(), [true, true], "a question about the separate tool asks neither");
  byId(document, "site-footer-subject-shiplog").click();
  assert.deepEqual(hidden(), [false, false]);
});

test("chosen values are sent and named in the receipt; an empty one is left out and reads not provided", async (t) => {
  const { document, calls } = await mountCoach(t);
  byId(document, "site-footer-intent-pilot").click();
  fields(document)[0].value = "51–200";
  await send(document);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].team_size, "51–200");
  assert.ok(!Object.hasOwn(calls[0], "evaluation_timeframe"), "an empty select is not sent");
  assert.ok(!Object.hasOwn(calls[0], "message"), "nothing is folded into the message");
  const receipt = textOf(byId(document, "site-footer-confirmation"));
  assert.ok(receipt.includes("Team size: 51–200."), receipt);
  assert.ok(receipt.includes("Evaluation timeframe: not provided."), receipt);
});

test("hidden selects are never submitted, and a tool request's receipt names neither", async (t) => {
  const { document, calls } = await mountCoach(t);
  byId(document, "site-footer-intent-pilot").click();
  fields(document)[0].value = "1–10";
  fields(document)[1].value = "This month";
  byId(document, "site-footer-subject-tool").click();
  await send(document);
  assert.equal(calls.length, 1);
  assert.ok(!Object.hasOwn(calls[0], "team_size"));
  assert.ok(!Object.hasOwn(calls[0], "evaluation_timeframe"));
  assert.doesNotMatch(textOf(byId(document, "site-footer-confirmation")), /Team size|Evaluation timeframe/);
});
