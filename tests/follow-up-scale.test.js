// Team size and evaluation timeframe on the footer's Shiplog follow-up (#3328),
// from the select to the row and back to the receipt.
//
// One list, FOLLOW_UP_SCALE in src/lead-capture.js, builds the selects and is
// the endpoint's refusal. The harness's select takes any value, so the refusal
// of an unlisted one is pinned at the endpoint, not the control.

import test from "node:test";
import assert from "node:assert/strict";
import { loadPage, pressEnter, textOf, typeText } from "./support/browser.js";
import { waitFor } from "./support/page-module.js";
import { createTestD1, MIGRATIONS } from "./support/d1-sqlite.js";
import { onRequest } from "../functions/api/leads.js";
import { initSiteFooter } from "../src/site-footer.js";
import { FOLLOW_UP_TOOL_TOPICS, FOLLOW_UP_TOPICS } from "../src/leads.js";
import { FOLLOW_UP_SCALE } from "../src/lead-capture.js";

const EMAIL = "buyer@example.com";
const SRC = new URL("../src/", import.meta.url);
const byId = (document, id) => document.getElementById(id);
const FIELDS = [["team_size", "site-footer-team-size"], ["evaluation_timeframe", "site-footer-evaluation-timeframe"]];

const post = (db, body) => onRequest({
  request: new Request("https://labs.wawalu.org/api/leads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }),
  env: { DB: db },
});
const homepage = (extra = {}) => ({
  email: EMAIL, purpose: "follow_up_homepage", topic: FOLLOW_UP_TOPICS.follow_up_homepage, ...extra,
});
const rows = (db) => db.raw.prepare("SELECT email, purpose, team_size, evaluation_timeframe FROM lead_submissions").all()
  .map((row) => ({ ...row }));

/* ------------------------------ the endpoint ------------------------------ */

test("migration 0016 adds both nullable columns", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  assert.ok(MIGRATIONS.includes("0016_follow_up_scale.sql"));
  const columns = db.raw.prepare("PRAGMA table_info(lead_submissions)").all();
  for (const [key] of FIELDS) {
    const column = columns.find((entry) => entry.name === key);
    assert.equal(column?.type, "TEXT", key);
    assert.equal(column.notnull, 0, `${key} is nullable`);
  }
});

test("chosen values are stored and echoed, including the neutral answers", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const response = await post(db, homepage({ team_size: "Prefer not to say", evaluation_timeframe: "Not sure" }));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    captured: true, created: true, purpose: "follow_up_homepage", team_size: "Prefer not to say", evaluation_timeframe: "Not sure",
  });
  assert.deepEqual(rows(db), [{ email: EMAIL, purpose: "follow_up_homepage", team_size: "Prefer not to say", evaluation_timeframe: "Not sure" }]);
});

test("omitted or null values store NULL, and one chosen value stores alone", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  assert.equal((await post(db, homepage())).status, 201);
  assert.equal((await post(db, homepage({ email: "b@example.com", team_size: null, evaluation_timeframe: null }))).status, 201);
  const response = await post(db, {
    email: "c@example.com", purpose: "follow_up_releases", topic: FOLLOW_UP_TOPICS.follow_up_releases, intent: "pilot", team_size: "11–50",
  });
  assert.deepEqual(await response.json(), {
    captured: true, created: true, purpose: "follow_up_releases", intent: "pilot", team_size: "11–50", evaluation_timeframe: null,
  });
  assert.deepEqual(rows(db).map((row) => [row.team_size, row.evaluation_timeframe]), [[null, null], [null, null], ["11–50", null]]);
});

test("a repeat request reports the first row's stored values, not the new ones", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  await post(db, homepage({ team_size: "1–10" }));
  const again = await post(db, homepage({ team_size: "201+", evaluation_timeframe: "This month" }));
  assert.equal(again.status, 200);
  const body = await again.json();
  assert.equal(body.team_size, "1–10");
  assert.equal(body.evaluation_timeframe, null);
});

test("an unlisted value, a non-string, a tool question or a field-notes sign-up is refused as invalid_request", async (t) => {
  const db = await createTestD1();
  t.after(() => db.close());
  const refused = [
    homepage({ team_size: "500+" }),
    homepage({ evaluation_timeframe: "Next week" }),
    homepage({ team_size: "" }),
    homepage({ team_size: 10 }),
    { email: EMAIL, purpose: "follow_up_coach", topic: FOLLOW_UP_TOOL_TOPICS.follow_up_coach, team_size: "1–10" },
    { email: EMAIL, purpose: "field_notes", evaluation_timeframe: "This month" },
  ];
  for (const body of refused) {
    const response = await post(db, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, "invalid_request", JSON.stringify(body));
  }
  assert.equal(rows(db).length, 0, "a refused request stores nothing");
});

test("a database without migration 0016 still takes a request that chose neither", async (t) => {
  const db = await createTestD1({ migrations: MIGRATIONS.filter((name) => !name.startsWith("0016")) });
  t.after(() => db.close());
  assert.equal((await post(db, homepage())).status, 201);
  assert.equal((await post(db, { email: EMAIL, purpose: "follow_up_coach", topic: FOLLOW_UP_TOPICS.follow_up_coach, intent: "demo" })).status, 201);
});

/* ---------------------------- the six pages ------------------------------- */

// Page, purpose, whether it asks an intent, and whether a tool subject can turn the fields off.
const PAGES = [
  ["index.html", "follow_up_homepage", false, false],
  ["releases.html", "follow_up_releases", true, false],
  ["coach.html", "follow_up_coach", true, true],
  ["social.html", "follow_up_social", true, true],
  ["profile.html", "follow_up_people", true, true],
  ["agents.html", "follow_up_agents", true, true],
];

function mount(file, db) {
  return loadPage(new URL(file, SRC)).then((page) => {
    const calls = [];
    initSiteFooter(page.document, (url, options) => {
      calls.push(JSON.parse(options.body));
      return onRequest({ request: new Request(`https://labs.wawalu.org${url}`, options), env: { DB: db } });
    });
    return { page, document: page.document, calls };
  });
}

async function submit(document, asksIntent) {
  if (asksIntent) byId(document, "site-footer-intent-pilot").click();
  const field = byId(document, "site-footer-email");
  field.value = "";
  field.focus();
  typeText(document, EMAIL);
  pressEnter(document);
  await waitFor(() => ["success", "error"].includes(byId(document, "site-footer-form").dataset.state), "the submission to settle");
}

for (const [file, purpose, asksIntent, hasTool] of PAGES) {
  test(`${file}: two optional selects, named in the data-use sentence, round-trip to the row and the receipt`, async (t) => {
    const db = await createTestD1();
    t.after(() => db.close());
    const { page, document, calls } = await mount(file, db);
    try {
      const form = byId(document, "site-footer-form");
      for (const [key, id] of FIELDS) {
        const [label, values] = FOLLOW_UP_SCALE[key];
        const select = byId(document, id);
        assert.equal(select.getAttribute("name"), key, `${file}: ${key}`);
        assert.equal(select.closest("form").getAttribute("id"), "site-footer-form", `${file}: ${key} is in the footer form`);
        assert.equal(select.hasAttribute("required"), false, `${file}: ${key} is never required`);
        assert.equal(select.disabled, false, `${file}: ${key} starts enabled for Shiplog`);
        assert.deepEqual(select.options.map((option) => [option.value, textOf(option)]),
          [["", "Choose…"], ...values.map((value) => [value, value])], `${file}: ${key} options`);
        assert.equal(textOf(document.querySelector(`label[for="${id}"]`)), `${label} (optional)`, `${file}: ${key} label`);
      }
      assert.ok(FOLLOW_UP_SCALE.team_size[1].includes("Prefer not to say"));
      assert.ok(FOLLOW_UP_SCALE.evaluation_timeframe[1].includes("Not sure"));
      assert.match(textOf(byId(document, "site-footer-note")), /team size and evaluation timeframe you choose/, `${file}: data-use sentence`);
      assert.equal(form.querySelectorAll("select").filter((s) => s.getAttribute("name") === "team_size").length, 1, `${file}: mounted once`);

      byId(document, "site-footer-team-size").value = "Prefer not to say";
      await submit(document, asksIntent);
      assert.equal(form.dataset.state, "success", textOf(byId(document, "site-footer-status")));
      assert.equal(calls[0].team_size, "Prefer not to say", `${file}: a neutral answer is sent as chosen`);
      assert.equal(Object.hasOwn(calls[0], "evaluation_timeframe"), false, `${file}: an unchosen field stays off the wire`);
      assert.deepEqual(rows(db), [{ email: EMAIL, purpose, team_size: "Prefer not to say", evaluation_timeframe: null }]);
      const receipt = textOf(byId(document, "site-footer-confirmation-scale"));
      assert.equal(receipt, "Team size: Prefer not to say. Evaluation timeframe: not given.", `${file}: receipt`);
    } finally {
      page.restore();
    }
  });

  test(`${file}: choosing neither sends neither and the receipt says both were not given`, async (t) => {
    const db = await createTestD1();
    t.after(() => db.close());
    const { page, document, calls } = await mount(file, db);
    try {
      await submit(document, asksIntent);
      assert.equal(Object.hasOwn(calls[0], "team_size"), false);
      assert.equal(Object.hasOwn(calls[0], "evaluation_timeframe"), false);
      assert.deepEqual(rows(db).map((row) => [row.team_size, row.evaluation_timeframe]), [[null, null]]);
      assert.equal(textOf(byId(document, "site-footer-confirmation-scale")),
        "Team size: not given. Evaluation timeframe: not given.", `${file}: receipt`);
    } finally {
      page.restore();
    }
  });

  if (!hasTool) continue;
  test(`${file}: asking about the separate tool hides and disables both selects, and sends neither`, async (t) => {
    const db = await createTestD1();
    t.after(() => db.close());
    const { page, document, calls } = await mount(file, db);
    try {
      byId(document, "site-footer-team-size").value = "11–50";
      byId(document, "site-footer-subject-tool").click();
      for (const [, id] of FIELDS) {
        const select = byId(document, id);
        assert.equal(select.disabled, true, `${file}: ${id} disabled`);
        assert.equal(select.parentNode.hidden, true, `${file}: ${id} hidden`);
      }
      await submit(document, false);
      assert.equal(byId(document, "site-footer-form").dataset.state, "success", textOf(byId(document, "site-footer-status")));
      assert.equal(Object.hasOwn(calls[0], "team_size"), false, `${file}: a tool question sends no team size`);
      assert.equal(byId(document, "site-footer-confirmation-scale").hidden, true, `${file}: no scale line for a tool question`);

      byId(document, "site-footer-again").click();
      byId(document, "site-footer-subject-shiplog").click();
      assert.equal(byId(document, "site-footer-team-size").disabled, false, `${file}: back to Shiplog re-enables`);
      assert.ok(!byId(document, "site-footer-team-size").parentNode.hidden, `${file}: back to Shiplog shows`);
    } finally {
      page.restore();
    }
  });
}
