// The decision-entry workflow on the history view, driven the way a person
// drives it: the shipped markup from src/index.html, booted through
// initDecisionLog, operated by focus and keystrokes.
//
// Every assertion is something a visitor can perceive — a visible message, a
// marked control, where focus went, which rows are listed, what reached storage.
// No module state is read and no internal helper produces an expectation.
//
// Determinism: no network (the harness throws on an undeclared request), no
// sleeps, no clock thresholds. Each test parses a fresh page with its own
// storage, so order never matters.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { STORAGE_KEY, initDecisionLog } from "../src/app.js";
import {
  DECISION_ENTRY_ERRORS,
  DECISION_ENTRY_LABELS,
  DECISION_ENTRY_LIMITS,
  DECISION_ENTRY_STATUSES,
} from "../src/decision-entry.js";
import { RELEASE_STORAGE_KEY } from "../src/releases.js";
import { createShiplogExport } from "../src/shiplog-export.js";
import {
  DomEvent,
  loadPage,
  pressEnter,
  pressKey,
  pressTab,
  tabSequence,
  textOf,
  typeText,
} from "./support/browser.js";

const DECISIONS_PAGE = new URL("../src/index.html", import.meta.url);
// The examples are a module constant, so a test that wants a history holding
// only its own records hands the page an empty seed rather than stubbing a fetch.
const NO_DEMO_DATA = { decisions: [], releases: [] };

const ENTRY = {
  title: "Adopt a durable job queue",
  context: "Background work was lost on deploys; move to an at-least-once queue.",
  alternatives: "Database polling and in-process retries.",
  owner: "Tess",
  status: "accepted",
};

const REQUIRED_TEXT_FIELDS = ["title", "context", "alternatives", "owner"];

async function openHistory(t, { decisions = [], releases = [] } = {}) {
  const page = await loadPage(DECISIONS_PAGE, {
    storage: {
      [STORAGE_KEY]: JSON.stringify(decisions),
      [RELEASE_STORAGE_KEY]: JSON.stringify(releases),
    },
  });
  t.after(() => page.restore());
  await initDecisionLog(page.document, page.storage, {
    seed: NO_DEMO_DATA,
    location: { pathname: "/", search: "", hash: "" },
    history: { replaceState() {} },
  });
  assert.equal(page.document.documentElement.dataset.shiplog, "ready", "the history never rendered");
  return page;
}

const byId = (page, id) => {
  const node = page.document.querySelector(`#${id}`);
  assert.ok(node, `the recorder has no #${id}`);
  return node;
};
const fieldError = (page, field) => byId(page, `${field}-error`);
const rowTitles = (page) => byId(page, "decision-list")
  .querySelectorAll(".history-card").map((card) => textOf(card.querySelector("h3")));
const stored = (page) => JSON.parse(page.storage.getItem(STORAGE_KEY) ?? "[]");
const submitButton = (page) => byId(page, "decision-form").querySelector('button[type="submit"]');

// Filling a field the way a user does: focus it, then type. Never by assigning
// `.value`, so the page sees the same `input` events a keyboard produces.
function fill(page, values) {
  for (const [field, value] of Object.entries(values)) {
    const control = byId(page, field);
    if (control.tagName === "SELECT") {
      control.value = value;
      continue;
    }
    control.focus();
    typeText(page.document, value);
  }
}

// The fields that are currently reporting a failure, in document order, as the
// visitor sees them: a visible paragraph with text in it.
function shownErrors(page) {
  return ["title", "context", "alternatives", "owner", "status"]
    .filter((field) => fieldError(page, field).hidden === false)
    .map((field) => ({ field, message: textOf(fieldError(page, field)) }));
}

test("a complete entry is recorded, listed immediately, and reported once", async (t) => {
  const page = await openHistory(t);

  fill(page, ENTRY);
  submitButton(page).click();

  assert.deepEqual(rowTitles(page), [ENTRY.title], "the recorded decision is not in the history");
  assert.deepEqual(shownErrors(page), [], "a successful entry left an error on a field");
  assert.equal(byId(page, "decision-form-error").hidden, true, "the failure count survived a success");
  assert.equal(
    textOf(byId(page, "decision-record-status")),
    "Recorded “Adopt a durable job queue” as accepted. It is in the history below.",
    "the recorder did not say what it just did",
  );

  const [record] = stored(page);
  assert.equal(record.title, ENTRY.title, "the record did not reach this browser's storage");
  assert.equal(record.alternatives, ENTRY.alternatives);
  assert.equal(record.status, "accepted");

  // The form is empty, and focus is on the evaluation path's next step (#2371).
  // By id, not by node: a failing equal() over two parsed elements hangs.
  assert.equal(byId(page, "title").value, "", "the form kept the entry it just recorded");
  assert.equal(page.document.activeElement?.getAttribute("id"), "decision-record-release",
    "focus did not move to the next step of the evaluation path");
});

test("an empty submit reports every field at once, writes nothing, and focuses the first", async (t) => {
  const page = await openHistory(t);

  submitButton(page).click();

  assert.deepEqual(
    shownErrors(page).map(({ field }) => field),
    REQUIRED_TEXT_FIELDS,
    "an empty submit must report every unanswered field, not the first one only",
  );
  for (const field of REQUIRED_TEXT_FIELDS) {
    assert.equal(
      textOf(fieldError(page, field)),
      DECISION_ENTRY_ERRORS[field].missing,
      `the ${field} field reports the wrong message`,
    );
    assert.equal(
      byId(page, field).getAttribute("aria-invalid"),
      "true",
      `the ${field} control is not marked invalid`,
    );
    // Not announced on its own: one submit says one thing, and that is the
    // summary below. Each message is read with the control it describes.
    assert.equal(
      fieldError(page, field).getAttribute("role"),
      null,
      `the ${field} message announces itself as well as the summary`,
    );
    // The message is part of the field's description, so it is read with the
    // control rather than only seen next to it.
    assert.match(
      byId(page, field).getAttribute("aria-describedby") ?? "",
      new RegExp(`\\b${field}-error\\b`),
      `the ${field} control does not name its own error`,
    );
  }

  // Exactly one summary line: it names the field that is blocking the save —
  // the one focus just moved to — and counts what is left behind it.
  const summary = byId(page, "decision-form-error");
  assert.equal(summary.hidden, false, "the form-level line is not shown");
  assert.equal(
    textOf(summary),
    "Decision title is blocking this save. 3 more fields need attention.",
    "the form-level line does not name the blocking field and the remaining count",
  );
  // The live region ships in the markup and is never hidden, so the sentence
  // arriving inside it is a change a screen reader is present for. It holds
  // this one line and nothing else.
  const live = byId(page, "decision-form-live");
  assert.equal(live.getAttribute("aria-live"), "polite");
  assert.equal(live.getAttribute("role"), "status");
  assert.equal(live.getAttribute("aria-atomic"), "true", "announce the complete validation summary");
  assert.equal(live.hasAttribute("hidden"), false, "the live region is hidden when it has nothing to say");
  assert.equal(live.childElements.length, 1, "the live region carries more than the one summary line");
  assert.equal(live.childElements[0].id, "decision-form-error");

  assert.equal(page.document.activeElement, byId(page, "title"), "focus did not land on the first failure");
  assert.deepEqual(stored(page), [], "a refused entry reached storage");
  assert.deepEqual(rowTitles(page), [], "a refused entry reached the history");
  assert.equal(textOf(byId(page, "decision-record-status")), "", "a refused entry was reported as recorded");
});

test("a message clears when its own field is answered, and the count follows", async (t) => {
  const page = await openHistory(t);
  submitButton(page).click();

  fill(page, { title: ENTRY.title });

  assert.equal(fieldError(page, "title").hidden, true, "the message outlived the problem");
  assert.equal(textOf(fieldError(page, "title")), "", "the cleared message is still in the accessible description");
  assert.equal(byId(page, "title").hasAttribute("aria-invalid"), false, "the control is still marked invalid");
  // The link goes with the message: an empty paragraph is not part of a
  // control's accessible description.
  assert.equal(
    byId(page, "title").getAttribute("aria-describedby"),
    "title-hint",
    "the answered control still names its empty error paragraph",
  );
  assert.deepEqual(
    shownErrors(page).map(({ field }) => field),
    ["context", "alternatives", "owner"],
    "answering one field cleared another field's message",
  );
  assert.equal(
    textOf(byId(page, "decision-form-error")),
    "Context is blocking this save. 2 more fields need attention.",
    "the form-level line did not follow the field that was answered",
  );

  // Answering the rest empties the summary rather than leaving a stale count.
  fill(page, { context: ENTRY.context, alternatives: ENTRY.alternatives, owner: ENTRY.owner });
  assert.deepEqual(shownErrors(page), []);
  assert.equal(byId(page, "decision-form-error").hidden, true, "the count survived the last fix");
});

test("alternatives is required, and the message names a way to answer it", async (t) => {
  const page = await openHistory(t);
  const { alternatives, ...withoutAlternatives } = ENTRY;

  fill(page, withoutAlternatives);
  submitButton(page).click();

  assert.deepEqual(
    shownErrors(page).map(({ field }) => field),
    ["alternatives"],
    "a decision with no alternatives was recorded, or the wrong field was blamed",
  );
  assert.match(textOf(fieldError(page, "alternatives")), /None considered/);
  assert.equal(page.document.activeElement, byId(page, "alternatives"), "focus is not on the one field to fix");
  assert.deepEqual(stored(page), []);
  // The hint said what to write when nothing else was weighed; writing it works.
  assert.match(textOf(byId(page, "alternatives-hint")), /None considered/);

  fill(page, { alternatives: "None considered" });
  submitButton(page).click();
  assert.deepEqual(rowTitles(page), [ENTRY.title]);
  assert.equal(stored(page)[0].alternatives, "None considered");
});

test("an over-long paste is refused inline instead of throwing", async (t) => {
  const page = await openHistory(t);

  // maxlength stops typing but not a scripted or pasted value, and the record
  // validator throws on one. The recorder has to answer for it in words.
  fill(page, ENTRY);
  byId(page, "context").value = "x".repeat(1001);
  submitButton(page).click();

  assert.deepEqual(shownErrors(page).map(({ field }) => field), ["context"]);
  assert.equal(
    textOf(fieldError(page, "context")),
    "Context must be 1000 characters or fewer; it is currently 1001.",
    "the message must state the limit and where the entry actually is",
  );
  assert.equal(textOf(fieldError(page, "context")), DECISION_ENTRY_ERRORS.context.tooLong(1001));
  assert.deepEqual(stored(page), [], "an over-long entry reached storage");
});

test("the status control offers exactly the statuses the recorder will accept", async (t) => {
  const page = await openHistory(t);
  // The markup and the allow-list are two places one list is written down, and
  // the failure mode of a drift between them is silent in both directions: an
  // option nobody can submit, or a status the validator would refuse. Neither
  // is visible to a person operating the page, so it is pinned here.
  assert.deepEqual(
    byId(page, "status").options.map((option) => option.value),
    [...DECISION_ENTRY_STATUSES],
    "the select offers a status the recorder does not accept, or is missing one it does",
  );
});

test("a status the form does not offer is refused, whatever set it", async (t) => {
  const page = await openHistory(t);

  // The select cannot produce this. A scripted submit, a devtools edit of an
  // option's value, or a replayed form body can — and "superseded" is the state
  // the supersede path owns, where validateSupersedes proves the replacing
  // record exists. Set this way it claims that relationship with nothing behind
  // it, so the recorder has to turn it away rather than mint it.
  fill(page, ENTRY);
  byId(page, "status").value = "superseded";
  submitButton(page).click();

  assert.deepEqual(
    shownErrors(page).map(({ field }) => field),
    ["status"],
    "a status the form does not offer was recorded, or the wrong field was blamed",
  );
  assert.equal(textOf(fieldError(page, "status")), DECISION_ENTRY_ERRORS.status.invalid);
  assert.equal(page.document.activeElement, byId(page, "status"), "focus is not on the field to fix");
  assert.deepEqual(stored(page), [], "a status the form does not offer reached storage");
  // The refusal costs the visitor nothing they typed.
  assert.equal(byId(page, "title").value, ENTRY.title, "the refused submit cleared the draft");
  assert.equal(byId(page, "context").value, ENTRY.context);
  assert.equal(byId(page, "alternatives").value, ENTRY.alternatives);
  assert.equal(byId(page, "owner").value, ENTRY.owner);

  // Choosing one the form does offer records it.
  byId(page, "status").value = "pending";
  submitButton(page).click();
  assert.deepEqual(rowTitles(page), [ENTRY.title]);
  assert.equal(stored(page)[0].status, "pending");
});

test("a field exactly at its limit is recorded whole, and one character more is refused", async (t) => {
  const page = await openHistory(t);

  // The two sides of the same bound, driven through the form. What matters on
  // the accepting side is the length that reached storage: a recorder that
  // trimmed to fit would pass every over-limit test in this file.
  const atLimit = "x".repeat(DECISION_ENTRY_LIMITS.context);
  fill(page, ENTRY);
  byId(page, "context").value = atLimit;
  submitButton(page).click();

  assert.deepEqual(shownErrors(page), [], "an entry at its limit was refused");
  const [record] = stored(page);
  assert.ok(record, "an entry at its limit was not recorded");
  assert.equal(
    record.context.length,
    DECISION_ENTRY_LIMITS.context,
    "the recorded context was shortened instead of being kept whole",
  );
  assert.equal(record.context, atLimit);

  fill(page, ENTRY);
  byId(page, "context").value = `${atLimit}x`;
  submitButton(page).click();
  assert.deepEqual(shownErrors(page).map(({ field }) => field), ["context"]);
  assert.equal(
    textOf(fieldError(page, "context")),
    DECISION_ENTRY_ERRORS.context.tooLong(DECISION_ENTRY_LIMITS.context + 1),
  );
  assert.equal(stored(page).length, 1, "an entry one character over its limit reached storage");
});

test("a refused submit keeps the whole draft, and fixing one field records it", async (t) => {
  const page = await openHistory(t);
  // Everything answered except the owner. A refusal must cost nothing already
  // typed: the four surviving answers are what gets saved on the next press.
  const draft = { ...ENTRY, owner: "" };

  fill(page, draft);
  submitButton(page).click();

  for (const field of ["title", "context", "alternatives"]) {
    assert.equal(byId(page, field).value, ENTRY[field], `the ${field} field was cleared by a refused submit`);
  }
  assert.equal(byId(page, "owner").value, "", "the owner field grew a value nobody typed");
  assert.equal(byId(page, "status").value, ENTRY.status, "the status control was reset by a refused submit");
  assert.deepEqual(stored(page), [], "a refused entry reached storage");

  // Focus is on the one field to fix, so the fix is the next keystroke.
  assert.equal(page.document.activeElement, byId(page, "owner"), "focus did not land on the failing field");
  assert.equal(
    textOf(byId(page, "decision-form-error")),
    "Owner is blocking this save. No other field needs attention.",
    "the summary did not name the field that is blocking the save",
  );
  // A field that passed carries neither mark nor message link.
  assert.equal(byId(page, "title").hasAttribute("aria-invalid"), false, "a passing field is marked invalid");
  assert.equal(byId(page, "title").getAttribute("aria-describedby"), "title-hint");
  assert.equal(byId(page, "owner").getAttribute("aria-invalid"), "true");
  assert.equal(byId(page, "owner").getAttribute("aria-describedby"), "owner-hint owner-error");
  assert.equal(
    textOf(byId(page, `${byId(page, "owner").getAttribute("aria-describedby").split(" ").pop()}`)),
    DECISION_ENTRY_ERRORS.owner.missing,
    "the described id does not resolve to the message carrying the fix",
  );

  typeText(page.document, ENTRY.owner);
  submitButton(page).click();

  const [record] = stored(page);
  assert.equal(record.title, ENTRY.title, "the surviving title is not what was saved");
  assert.equal(record.context, ENTRY.context);
  assert.equal(record.alternatives, ENTRY.alternatives);
  assert.equal(record.owner, ENTRY.owner);
  assert.equal(record.status, ENTRY.status);
  assert.equal(byId(page, "decision-form-error").hidden, true, "the blocking line survived the save");
});

test("no validation message quotes the text that was submitted", async (t) => {
  const page = await openHistory(t);
  const hostile = '<script>alert("x")</script> & \'quoted\' <b>';

  // Every field hostile, and the context over its limit so a length message is
  // produced from a value nobody would want repeated.
  fill(page, { ...ENTRY, title: hostile, alternatives: hostile, owner: "" });
  byId(page, "context").value = hostile + "x".repeat(1000);
  submitButton(page).click();

  for (const field of ["title", "context", "alternatives", "owner", "status", "decision-form"]) {
    const node = byId(page, `${field}-error`);
    assert.equal(textOf(node).includes(hostile), false, `the ${field} message quoted the submitted value`);
    assert.equal(textOf(node).includes("<"), false, `the ${field} message carries the submitted markup`);
    assert.equal(node.childElements.length, 0, `the ${field} message built elements`);
  }
});

test("a hostile entry survives storage and the export as the characters that were typed", async (t) => {
  const page = await openHistory(t);
  // Angle brackets, a script tag, an ampersand, both quote characters. The
  // record is the visitor's text: it is neither escaped into entities nor
  // stripped on the way in, because the defense is that nothing ever parses it.
  const hostile = '<script>alert("x")</script> & \'quoted\' <b>';

  fill(page, { ...ENTRY, title: hostile, context: hostile, alternatives: hostile, owner: hostile });
  submitButton(page).click();

  const [record] = stored(page);
  assert.equal(record.title, hostile, "the stored title is not byte-identical to what was typed");
  assert.equal(record.context, hostile);
  assert.equal(record.alternatives, hostile);
  assert.equal(record.owner, hostile);

  // The list row shows the characters, and produced no element from them.
  assert.deepEqual(rowTitles(page), [hostile], "the row is not the typed text");
  const list = byId(page, "decision-list");
  assert.equal(list.querySelectorAll("script").length, 0, "a recorded title produced a script element");
  assert.equal(list.querySelectorAll("b").length, 0, "a recorded title produced an element");

  // The export file carries the same string: JSON-escaped, decoding back to the
  // characters — not HTML entities, and not a sanitized shortening.
  const payload = createShiplogExport(page.storage, { generatedAt: "2026-08-06T00:00:00.000Z" });
  const [exported] = JSON.parse(JSON.stringify(payload)).decisions;
  assert.equal(exported.title, hostile, "the export did not round-trip the title");
  assert.equal(exported.context, hostile);
  assert.equal(exported.alternatives, hostile);
  assert.equal(exported.owner, hostile);
  assert.equal(
    JSON.stringify(payload).includes("&lt;"),
    false,
    "the export escaped a stored value as HTML instead of carrying it",
  );
});

test("a recorded value is rendered as text everywhere, never as markup", async (t) => {
  const page = await openHistory(t);
  const hostile = '<img src=x onerror="alert(1)">Queue';

  fill(page, { ...ENTRY, title: hostile });
  submitButton(page).click();

  // The row: the title is one piece of text, and no element came out of it.
  assert.deepEqual(rowTitles(page), [hostile], "the recorded title was not rendered verbatim as text");
  assert.equal(
    byId(page, "decision-list").querySelectorAll("img").length,
    0,
    "a recorded title produced an element",
  );
  // The status line interpolates the title, so it is the other place a stored
  // value could have reached markup.
  const status = byId(page, "decision-record-status");
  assert.ok(textOf(status).includes(hostile), "the status line did not quote the title");
  assert.equal(status.childElements.length, 0, "the status line built elements out of a stored value");
});

test("the whole entry works with the keyboard alone, failures included", async (t) => {
  const page = await openHistory(t);
  const { document } = page;

  // Tab to the submit button and press it with nothing filled in: the failure
  // has to be reachable and fixable without a pointer, so focus must move to
  // the first unanswered field.
  const stops = tabSequence(document).length + 1;
  for (let step = 0; step < stops && document.activeElement !== submitButton(page); step += 1) {
    pressTab(document);
  }
  assert.equal(document.activeElement, submitButton(page), "the record button is not reachable by keyboard");
  pressEnter(document);
  assert.equal(document.activeElement, byId(page, "title"), "a keyboard submit left focus on the button");
  assert.match(textOf(byId(page, "decision-form-error")), /^Decision title is blocking this save\./);

  // Now answer it from where focus already is, tabbing forward through the form.
  typeText(document, ENTRY.title);
  pressTab(document);
  assert.equal(document.activeElement, byId(page, "context"), "Tab does not reach the context field");
  typeText(document, ENTRY.context);
  pressTab(document);
  assert.equal(document.activeElement, byId(page, "alternatives"), "Tab does not reach the alternatives field");
  typeText(document, ENTRY.alternatives);
  pressTab(document);
  assert.equal(document.activeElement, byId(page, "owner"), "Tab does not reach the owner field");
  typeText(document, ENTRY.owner);
  pressTab(document);
  assert.equal(document.activeElement, byId(page, "status"), "Tab does not reach the status control");
  pressKey(document, "ArrowDown");
  assert.equal(document.activeElement.value, "accepted", "the status cannot be set with the arrow keys");

  // Every message cleared as its field was answered, so nothing false is left.
  assert.deepEqual(shownErrors(page), []);
  assert.equal(byId(page, "decision-form-error").hidden, true);

  // Implicit submission from a text field, the way Enter works in a form.
  byId(page, "owner").focus();
  pressEnter(document);
  assert.deepEqual(rowTitles(page), [ENTRY.title], "the keyboard-recorded decision is not in the history");
  assert.equal(stored(page).length, 1);
});

test("a decision that could not be saved is not announced as recorded", async (t) => {
  const page = await openHistory(t);
  // A full or disabled store. The decision still shows for this session — that
  // behaviour is unchanged — but the recorder must not claim it was kept.
  page.storage.setItem = () => { throw new Error("QuotaExceededError"); };

  fill(page, ENTRY);
  submitButton(page).click();

  assert.deepEqual(rowTitles(page), [ENTRY.title], "the decision was dropped instead of shown for the session");
  const notice = byId(page, "storage-notice");
  assert.equal(notice.hidden, false, "the failed save was silent");
  assert.match(textOf(notice), /could not be saved in this browser/);
  assert.equal(
    textOf(byId(page, "decision-record-status")),
    "",
    "an unsaved decision was announced as recorded, contradicting the notice",
  );
});

// --- the evaluation path (#2371) --------------------------------------------
//
// One complete demo, decision to release, guided from this page: four ordered
// steps above the recorder, and a link to Releases that only a kept decision
// earns. Everything below is asserted on the booted page.

const nextStep = (page) => byId(page, "decision-record-next");
const nextLink = (page) => byId(page, "decision-record-release");
const pathSteps = (page) => byId(page, "evaluation-path-steps").querySelectorAll("li").map(textOf);
const focusedId = (page) => page.document.activeElement?.getAttribute("id") ?? null;

test("the painted page lists the four-step evaluation path above the recorder", async (t) => {
  const page = await openHistory(t);

  const list = byId(page, "evaluation-path-steps");
  assert.equal(list.tagName, "OL", "the path is not an ordered list");
  // Each step now carries its own status in words (#2500); the instruction
  // after it is the sentence this path has always listed. The statuses
  // themselves, and how they move, are covered by demo-progress.test.js.
  assert.deepEqual(pathSteps(page), [
    "Step 1 of 4 · Do this now Record a decision with the decision form on this page.",
    "Step 2 of 4 · Not started Continue to Releases with that decision ready to link.",
    "Step 3 of 4 · Not started Record a release there and link that decision to it.",
    "Step 4 of 4 · Not started Open the release you recorded and check its summary and linked decision.",
  ]);
  // A subsection of "Record a decision", so one level below that heading.
  const title = byId(page, "evaluation-path-title");
  assert.equal(title.tagName, "H3");
  assert.equal(textOf(title), "Try the whole demo in four steps");
  const panel = byId(page, "decision-form-title").parentNode.parentNode;
  let inside = false;
  for (let cursor = list; cursor; cursor = cursor.parentNode) if (cursor === panel) inside = true;
  assert.ok(inside, "the path is not inside the recorder panel");

  const scope = textOf(byId(page, "evaluation-path-scope"));
  assert.match(scope, /stay in this browser unless you press “Download complete Shiplog archive”/);
  assert.match(scope, /demo workflow, not a customer result/);
  // Where records go, and nothing else: the recorder does not re-ask or re-defer
  // the shared-log question, which the evaluation brief answers once for the
  // whole page (shared-log-question.test.js).
  assert.equal(page.document.querySelectorAll("#shared-log-question").length, 0,
    "the recorder defers the shared-log question the brief already answers");
  assert.doesNotMatch(scope, /customers (use|trust)|\d+%|saved \$|teams report/i, "the path claims an outcome");
  // It spends no tab stop in the state a first visitor arrives in: the action
  // for step one is the form below it, and the path's own link appears only
  // once this browser holds a record to act on (demo-progress.test.js).
  // The finished state's links (#3033) ship in the path but hidden until the
  // demo is done, so they are subtracted here and their region pinned hidden.
  const finished = byId(page, "evaluation-path-done");
  assert.ok(finished.hidden, "the finished state shows before anything was recorded");
  assert.equal(list.parentNode.querySelectorAll("a").length - finished.querySelectorAll("a").length, 0,
    "the path list added a focusable");
  assert.equal(nextStep(page).hidden, true, "the next step is offered before anything was recorded");
});

test("a saved decision offers Releases for that decision, described and focused", async (t) => {
  const page = await openHistory(t);
  fill(page, ENTRY);
  submitButton(page).click();

  const [record] = stored(page);
  assert.equal(nextStep(page).hidden, false, "a kept decision left no next step");
  const href = `/releases.html?link=${encodeURIComponent(record.id)}#record-release`;
  assert.equal(nextLink(page).getAttribute("href"), href, "the link does not carry the saved decision");
  assert.equal(nextLink(page).tagName, "A");
  assert.equal(focusedId(page), "decision-record-release");
  // The confirmation is announced politely by the status line; the linking
  // sentence is read with the link that focus just landed on.
  const status = byId(page, "decision-record-status");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.match(textOf(status), /^Recorded “Adopt a durable job queue”/);
  assert.equal(nextLink(page).getAttribute("aria-describedby"), "decision-record-next-lead");
  assert.match(textOf(byId(page, "decision-record-next-lead")), /listed under Linked decisions there/);
  const kept = textOf(byId(page, "decision-record-kept"));
  // #2941: the storage promise is made once, above the form, and is still in
  // view here; the confirmation does not repeat it.
  assert.equal(kept, "This is a demo record, not a customer result.");
  assert.doesNotMatch(kept, /in this browser/);

  pressEnter(page.document);
  assert.deepEqual(page.navigations, [href], "Enter on the next step opened somewhere else");

  // Returning through the hero must not jump past the now-visible step-two
  // action above the fields. The heading is a destination, not an extra stop.
  byId(page, "core-demo-link").focus();
  pressEnter(page.document);
  assert.equal(focusedId(page), "decision-form-title");
  pressTab(page.document);
  assert.equal(focusedId(page), "evaluation-path-action");
  pressTab(page.document);
  assert.equal(focusedId(page), "title");

});

test("Tab from the recorder's last control reaches the next step", async (t) => {
  const page = await openHistory(t);
  fill(page, ENTRY);
  submitButton(page).click();

  byId(page, "exit-decision-recorder").focus();
  assert.equal(pressTab(page.document)?.getAttribute("id"), "decision-record-release",
    "the next step is not the tab stop after the recorder");
  assert.equal(page.document.querySelectorAll('[tabindex="1"]').length, 0);
});

test("the recorder's exit names the Decision log and lands there (#3331)", async (t) => {
  const page = await openHistory(t);
  const exit = page.document.querySelector("#decision-form").querySelector("#exit-decision-recorder");
  assert.equal(textOf(exit), "Go to the Decision log");
  assert.doesNotMatch(textOf(byId(page, "decision-record-release")), /Decision log/,
    "the exit and the Releases step stay distinct");
  exit.click();
  assert.equal(focusedId(page), "decisions-title");
  let panel = page.document.activeElement;
  while (panel && panel.getAttribute?.("aria-labelledby") !== "record-history-title") panel = panel.parentNode;
  assert.ok(panel, "focus lands inside the Decision log panel");
  assert.equal(textOf(byId(page, "record-history-title")), "Decision log");
});

test("a failed save, a refusal, or the next edit never leaves the next step standing", async (t) => {
  const page = await openHistory(t);

  // Refused: nothing is offered.
  submitButton(page).click();
  assert.equal(nextStep(page).hidden, true, "a refused submit offered the next step");

  // Kept, then the next edit withdraws it.
  fill(page, ENTRY);
  submitButton(page).click();
  assert.equal(nextStep(page).hidden, false);
  fill(page, { title: "Cache the read path" });
  assert.equal(nextStep(page).hidden, true, "typing the next decision left the last one's link");

  // Not kept: the decision shows for the session, no link, focus on the form.
  page.storage.setItem = () => { throw new Error("QuotaExceededError"); };
  fill(page, { context: ENTRY.context, alternatives: ENTRY.alternatives, owner: ENTRY.owner });
  submitButton(page).click();
  assert.equal(byId(page, "storage-notice").hidden, false);
  assert.equal(nextStep(page).hidden, true, "an unsaved decision offered a link to record its release");
  assert.equal(focusedId(page), "title");
});

test("after a reload the path is back and the one-time next step is not", async (t) => {
  const first = await openHistory(t);
  fill(first, ENTRY);
  submitButton(first).click();
  const decisions = stored(first);
  first.restore();

  // The link belonged to the save, not to the record: a reloaded page offers the
  // path from the top and the saved decision in the history.
  const page = await openHistory(t, { decisions });
  assert.equal(pathSteps(page).length, 4);
  assert.equal(nextStep(page).hidden, true, "the next step survived a reload");
  assert.deepEqual(rowTitles(page), [ENTRY.title]);
});

test("malformed or empty stored records still paint the path without throwing", async (t) => {
  for (const storage of [
    { [STORAGE_KEY]: "{not json", [RELEASE_STORAGE_KEY]: "[{" },
    { [STORAGE_KEY]: JSON.stringify([null, 7, { id: 3 }]), [RELEASE_STORAGE_KEY]: "{}" },
    {},
  ]) {
    const page = await loadPage(DECISIONS_PAGE, { storage });
    try {
      await initDecisionLog(page.document, page.storage, {
        seed: NO_DEMO_DATA,
        location: { pathname: "/", search: "", hash: "" },
        history: { replaceState() {} },
      });
      assert.equal(pathSteps(page).length, 4, `the path did not paint over ${JSON.stringify(storage)}`);
      assert.equal(nextStep(page).hidden, true);
    } finally {
      page.restore();
    }
  }
});

test("the next step wraps at a phone width instead of overflowing", async () => {
  // The harness models no layout, so the rule itself is what is pinned.
  const css = await readFile(new URL("../src/landing-decision.css", import.meta.url), "utf8");
  assert.match(css, /\.decision-record-next \.button-link \{[^}]*max-width:100%/);
  assert.match(css, /\.evaluation-path \{[^}]*overflow-wrap:anywhere/);
  const narrow = css.match(/@media \(max-width:520px\) \{\s*\.decision-record-next \.button-link \{([^}]*)\}/);
  assert.ok(narrow, "no narrow-width rule for the next-step link");
  assert.match(narrow[1], /white-space:normal/);
  assert.match(narrow[1], /overflow-wrap:anywhere/);
  const html = await readFile(DECISIONS_PAGE, "utf8");
  assert.doesNotMatch(html, /tabindex="[1-9]/, "a positive tabindex reorders the page");
});

test("a record the active filters hide is reported as hidden, not as listed", async (t) => {
  const page = await openHistory(t);

  // The visitor is looking at accepted decisions only; the next thing they
  // record is pending. Nothing resets their filter, so the row is not on screen.
  const filter = byId(page, "filter-status");
  filter.value = "accepted";
  filter.dispatchEvent(new DomEvent("change", { bubbles: true }));

  fill(page, { ...ENTRY, status: "pending" });
  submitButton(page).click();

  assert.deepEqual(rowTitles(page), [], "the filter stopped applying after a record was written");
  assert.match(
    textOf(byId(page, "decision-record-status")),
    /clear the filters to see it/,
    "the recorder claimed a filtered-away record was in the history",
  );
  assert.equal(stored(page).length, 1, "the record was not written");
});

test("Home decision form marks every field and names it in visible validation copy", async (t) => {
  const page = await openHistory(t);
  const form = byId(page, "decision-form");
  // The summary line names fields from DECISION_ENTRY_LABELS, so the visible
  // labels are checked against that table rather than a second copy of it.
  const labels = { ...DECISION_ENTRY_LABELS, supersedes: "Replaces" };
  assert.equal(form.querySelectorAll("label").length, 6);
  for (const [field, name] of Object.entries(labels)) {
    const optional = field === "supersedes";
    const label = form.querySelector(`label[for="${field}"]`);
    assert.equal(textOf(label), `${name} (${optional ? "optional" : "required"})`);
    assert.equal(byId(page, field).hasAttribute("required"), !optional);
    const marker = label.querySelector(".label-optional");
    assert.ok(marker);
    assert.equal(marker.hasAttribute("hidden"), false);
    assert.equal(marker.getAttribute("aria-hidden"), null);
    assert.equal(marker.classList.contains("label-required"), !optional);
  }

  const missing = {
    title: "Enter a short name in Decision title.",
    context: "In Context, describe the problem, constraints, and reasoning.",
    alternatives: "In Alternatives, name the other options considered and why they were not chosen. Write “None considered” if there were none.",
    owner: "In Owner, name the person responsible for this decision.",
    status: "Choose Pending or Accepted in Status.",
  };
  byId(page, "status").value = "";
  form.dispatchEvent(new DomEvent("submit", { bubbles: true }));
  for (const [field, message] of Object.entries(missing)) {
    assert.equal(fieldError(page, field).hidden, false);
    assert.equal(textOf(fieldError(page, field)), message);
    assert.ok(message.includes(labels[field]));
  }

  fill(page, ENTRY);
  for (const [field, limit] of Object.entries(DECISION_ENTRY_LIMITS)) {
    byId(page, field).value = "x".repeat(limit + 1);
  }
  byId(page, "status").value = "proposed";
  form.dispatchEvent(new DomEvent("submit", { bubbles: true }));
  for (const [field, limit] of Object.entries(DECISION_ENTRY_LIMITS)) {
    assert.equal(fieldError(page, field).hidden, false);
    assert.equal(textOf(fieldError(page, field)),
      `${labels[field]} must be ${limit} characters or fewer; it is currently ${limit + 1}.`);
  }
  assert.equal(textOf(fieldError(page, "status")), missing.status);

  for (const [field, value] of Object.entries(ENTRY)) byId(page, field).value = value;
  byId(page, "supersedes").value = "missing-decision";
  form.dispatchEvent(new DomEvent("submit", { bubbles: true }));
  assert.equal(byId(page, "supersedes-error").hidden, false);
  assert.equal(textOf(byId(page, "supersedes-error")),
    "In Replaces, choose a decision that is still in this log or None.");
  assert.deepEqual(stored(page), []);
});
