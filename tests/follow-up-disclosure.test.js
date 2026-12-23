// #3264: on Social, People, the post page and Prompt coach the footer's full
// follow-up form starts folded behind one button, and every route that asks for
// the form opens it. Every other page keeps an open form and no button.
//
// Everything is read off ids, attributes and properties — never an element
// handed to assert.equal — and the page entry is imported the way the page
// loads it, once, before the footer script.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { FOLLOW_UP_TOGGLE_ID, FOLLOW_UP_TOGGLE_LABEL, initFollowUpDisclosure } from "../src/follow-up-disclosure.js";
import { initSiteFooter } from "../src/site-footer.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { loadPage, pressKey, tabSequence, textOf } from "./support/browser.js";

const PAGES = [
  ["social.html", "ask-about-shiplog-description"],
  ["profile.html", "ask-about-shiplog-description"],
  ["post.html", "site-footer-request-promise"],
  ["coach.html", "ask-about-shiplog-description"],
];
const PROMISE = "A person on the Wawalu team replies by email, usually within two working days.";

const ok = async () => new Response(JSON.stringify({ captured: true, created: true }), { status: 201 });
const refused = async () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });

async function open(t, file, { hash = "", transport = ok } = {}) {
  const page = await loadPage(new URL(`../src/${file}`, import.meta.url), { location: { hash } });
  t.after(() => page.restore());
  const { document } = page;
  const script = document.querySelector('script[src="/ask-about-shiplog-page.js"]');
  assert.ok(script, `${file}: the page does not load the module that folds the form`);
  await importPageModule("/ask-about-shiplog-page.js");
  initSiteFooter(document, transport);
  const byId = (id) => document.getElementById(id);
  return { document, byId, focused: () => document.activeElement?.getAttribute?.("id") ?? "" };
}

// Rendered: neither the node nor anything above it carries `hidden`.
function shown(node) {
  for (let at = node; at && at.getAttribute; at = at.parentNode) if (at.hidden) return false;
  return true;
}

for (const [file, promiseId] of PAGES) {
  test(`${file}: the form starts folded behind a labelled button, with the promise in view`, async (t) => {
    const { document, byId } = await open(t, file);
    const button = byId(FOLLOW_UP_TOGGLE_ID);
    assert.equal(button.tagName, "BUTTON");
    assert.equal(button.type, "button");
    assert.equal(textOf(button), FOLLOW_UP_TOGGLE_LABEL);
    assert.ok(!button.hidden, "the button is still hidden after the script ran");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.equal(button.getAttribute("aria-controls"), "site-footer-panel");
    assert.equal(button.getAttribute("aria-describedby"), promiseId);
    assert.ok(byId("site-footer-panel").hidden, "the form panel is not hidden");
    assert.equal(textOf(byId(promiseId)), PROMISE);
    assert.ok(shown(byId(promiseId)), "the response-time promise is folded away with the form");
    assert.ok(!shown(byId("site-footer-panel")), "the panel is still rendered");
    const stops = tabSequence(document).map((node) => node.getAttribute("id"));
    assert.ok(stops.includes(FOLLOW_UP_TOGGLE_ID), "the button is not a tab stop");
    assert.equal(stops.filter((id) => id === "site-footer-email").length, 0, "a folded field is still a tab stop");
    // The submit keeps its words, so the form keeps its place in the privacy invariant.
    assert.equal(textOf(byId("site-footer-form").querySelector('button[type="submit"]')), "Request a follow-up");
  });

  test(`${file}: the button opens onto the heading and folds back onto itself`, async (t) => {
    const { byId, focused } = await open(t, file);
    const button = byId(FOLLOW_UP_TOGGLE_ID);
    button.focus();
    button.click();
    assert.ok(!byId("site-footer-panel").hidden);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.equal(byId("site-footer-title").getAttribute("tabindex"), "-1");
    assert.equal(focused(), "site-footer-title");
    button.click();
    assert.ok(byId("site-footer-panel").hidden);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.equal(focused(), FOLLOW_UP_TOGGLE_ID);
  });

  test(`${file}: folding while focus is in the form lands focus on the button`, async (t) => {
    const { byId, focused } = await open(t, file);
    const button = byId(FOLLOW_UP_TOGGLE_ID);
    button.click();
    byId("site-footer-email").focus();
    assert.equal(focused(), "site-footer-email");
    button.click();
    assert.ok(byId("site-footer-panel").hidden);
    assert.equal(focused(), FOLLOW_UP_TOGGLE_ID, "focus fell out of the folded form");
  });

  test(`${file}: a link to the form opens it, on load and on hashchange`, async (t) => {
    const loaded = await open(t, file, { hash: "#site-footer-panel" });
    assert.ok(!loaded.byId("site-footer-panel").hidden, "a direct link loaded a folded form");
    assert.equal(loaded.byId(FOLLOW_UP_TOGGLE_ID).getAttribute("aria-expanded"), "true");
    assert.equal(loaded.focused(), "site-footer-title");
  });

  test(`${file}: an unknown or malformed fragment leaves the form folded`, async (t) => {
    const { byId } = await open(t, file, { hash: "#%E0%A4%A" });
    assert.ok(byId("site-footer-panel").hidden);
    for (const hash of ["#", "#site-footer-panelx", "#site-footer-intent-", "#SITE-FOOTER-PANEL", 42]) {
      window.location.hash = hash;
      window.dispatchEvent({ type: "hashchange" });
      assert.ok(byId("site-footer-panel").hidden, `${hash} opened the form`);
    }
    window.location.hash = "#site-footer-panel";
    window.dispatchEvent({ type: "hashchange" });
    assert.ok(!byId("site-footer-panel").hidden, "hashchange to the form left it folded");
  });

  test(`${file}: a failed request survives closing and reopening`, async (t) => {
    const { document, byId } = await open(t, file, { transport: refused });
    const button = byId(FOLLOW_UP_TOGGLE_ID);
    button.click();
    byId("site-footer-subject-tool").click();
    byId("site-footer-email").value = "reader@example.com";
    byId("site-footer-form").querySelector('button[type="submit"]').click();
    await waitFor(() => byId("site-footer-form").dataset.requestState === "failure", "failure");
    button.click();
    assert.ok(byId("site-footer-panel").hidden);
    button.click();
    assert.ok(!byId("site-footer-panel").hidden);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.ok(shown(byId("site-footer-status")) && textOf(byId("site-footer-status")).length > 0);
    assert.ok(shown(byId("site-footer-recovery")));
    assert.ok(shown(document.getElementById("site-footer-retry")), "the retry control was folded away");
  });

  test(`${file}: a sent receipt survives closing and reopening`, async (t) => {
    const { byId } = await open(t, file);
    const button = byId(FOLLOW_UP_TOGGLE_ID);
    button.click();
    byId("site-footer-subject-tool").click();
    byId("site-footer-email").value = "reader@example.com";
    byId("site-footer-form").querySelector('button[type="submit"]').click();
    await waitFor(() => byId("site-footer-form").dataset.requestState === "success", "success");
    button.click();
    assert.ok(byId("site-footer-panel").hidden);
    button.click();
    assert.ok(!byId("site-footer-panel").hidden);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    // The receipt replaces the form inside the panel; it is what stays in view.
    assert.ok(shown(byId("site-footer-confirmation")), "the receipt was folded away");
    assert.ok(shown(byId("site-footer-again")), "the control that reopens the form was folded away");
  });
}

for (const file of ["social.html", "profile.html", "coach.html"]) {
  for (const intent of ["demo", "pilot"]) {
    test(`${file}: the ${intent} ask opens the form on Shiplog with ${intent} chosen`, async (t) => {
      const { document, byId, focused } = await open(t, file);
      // A visitor who had switched the subject to the lab tool first.
      byId(FOLLOW_UP_TOGGLE_ID).click();
      byId("site-footer-subject-tool").click();
      byId(FOLLOW_UP_TOGGLE_ID).click();
      assert.ok(byId("site-footer-panel").hidden);
      document.getElementById(`ask-about-shiplog-${intent}`).click();
      assert.ok(!byId("site-footer-panel").hidden);
      assert.equal(byId(FOLLOW_UP_TOGGLE_ID).getAttribute("aria-expanded"), "true");
      assert.ok(byId("site-footer-subject-shiplog").checked, "the subject stayed on the lab tool");
      assert.ok(byId(`site-footer-intent-${intent}`).checked, `${intent} was not chosen`);
      // #2962 still holds: the topic is chosen, so the field left to fill takes focus.
      assert.equal(focused(), "site-footer-email");
    });
  }
}

test("social.html: the in-page link to the form opens it onto the heading", async (t) => {
  const { document, byId, focused } = await open(t, "social.html");
  const links = document.querySelectorAll("a").filter((link) => link.getAttribute("href") === "#site-footer-panel");
  assert.equal(links.length, 1);
  links[0].click();
  assert.ok(!byId("site-footer-panel").hidden);
  assert.equal(focused(), "site-footer-title");
  assert.equal(window.location.hash, "#site-footer-panel");
  assert.deepEqual(document.navigations, []);
  byId(FOLLOW_UP_TOGGLE_ID).click();
  assert.equal(document.activeElement, links[0]);
});

for (const file of ["index.html", "evolution.html"]) {
  test(`${file}: ships no fold and keeps its form open`, async (t) => {
    const page = await loadPage(new URL(`../src/${file}`, import.meta.url), { location: { hash: "" } });
    t.after(() => page.restore());
    const html = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.ok(!html.includes(FOLLOW_UP_TOGGLE_ID), `${file} carries the fold's button`);
    assert.equal(initFollowUpDisclosure(page.document, window), null);
    const panels = page.document.querySelectorAll("#site-footer-panel");
    assert.equal(panels.filter((panel) => panel.hidden).length, 0);
  });
}

// The harness lays nothing out, so the 390px / 200% zoom promise is held on
// the rules the button and its row use: a wrapping flex row, and a button with
// no fixed width and no forced single line.
test("the button's row wraps and the button sets no width", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const rule = (selector) => css.split("\n").find((line) => line.startsWith(`${selector} {`)) ?? "";
  assert.match(rule(".hero-actions"), /flex-wrap:wrap/);
  assert.doesNotMatch(rule(".secondary-button"), /(?:^|[;{ ])(?:min-)?width:|white-space:nowrap/);
});

for (const file of ["social.html", "profile.html", "post.html"]) {
  test(`${file}: only one follow-up entry remains in the collapsed tab order`, async (t) => {
    const { document, byId, focused } = await open(t, file);
    const stops = tabSequence(document).filter((node) => node.closest("#site-footer"));
    assert.equal(stops[0].id, FOLLOW_UP_TOGGLE_ID);
    assert.ok(!stops.some((node) => node.hasAttribute("data-follow-up-intent")));
    for (const key of ["Enter", " "]) {
      byId(FOLLOW_UP_TOGGLE_ID).focus();
      pressKey(document, key);
      assert.equal(focused(), "site-footer-title");
      assert.equal(byId("site-footer-panel").hidden, false);
      const expanded = tabSequence(document).map((node) => node.id);
      for (const id of ["site-footer-email", "site-footer-message", "site-footer-name", "site-footer-organization"]) {
        assert.ok(expanded.indexOf(id) > expanded.indexOf(FOLLOW_UP_TOGGLE_ID), `${id} follows the disclosure`);
      }
      byId(FOLLOW_UP_TOGGLE_ID).focus();
      pressKey(document, key);
      assert.equal(focused(), FOLLOW_UP_TOGGLE_ID);
      assert.equal(byId("site-footer-panel").hidden, true);
    }
  });

  for (const hash of ["#site-footer-email", "#site-footer-intent-pilot", "#site-footer-title", "#site-footer-%65mail"]) {
    test(`${file}: ${hash} focuses its destination initially and on history traversal`, async (t) => {
      const { byId, focused } = await open(t, file, { hash });
      const expected = hash.endsWith("title") ? "site-footer-title" : "site-footer-email";
      assert.equal(byId("site-footer-panel").hidden, false);
      assert.equal(focused(), expected);
      byId(FOLLOW_UP_TOGGLE_ID).click();
      window.dispatchEvent({ type: "popstate" });
      assert.equal(byId("site-footer-panel").hidden, false);
      assert.equal(focused(), expected);
      if (hash.includes("intent")) assert.equal(byId("site-footer-intent-pilot").checked, true);
    });
  }

  test(`${file}: validation, pending request, retry and receipt survive folding`, async (t) => {
    let finish;
    let calls = 0;
    const { byId, focused } = await open(t, file, { transport: () => {
      calls++;
      return new Promise((resolve) => { finish = resolve; });
    } });
    const toggle = byId(FOLLOW_UP_TOGGLE_ID);
    const form = byId("site-footer-form");
    const submit = form.querySelector('button[type="submit"]');
    toggle.click();
    submit.click();
    assert.equal(byId("site-footer-email").getAttribute("aria-invalid"), "true");
    const error = textOf(byId("site-footer-error"));
    toggle.click();
    assert.equal(focused(), FOLLOW_UP_TOGGLE_ID);
    toggle.click();
    assert.equal(textOf(byId("site-footer-error")), error);
    byId("site-footer-subject-tool").click();
    byId("site-footer-email").value = "reader@example.com";
    submit.click();
    assert.equal(form.dataset.requestState, "submitting");
    toggle.click();
    toggle.click();
    assert.equal(form.dataset.requestState, "submitting");
    assert.equal(byId("site-footer-email").value, "reader@example.com");
    submit.click();
    assert.equal(calls, 1);
    finish(await refused());
    await waitFor(() => form.dataset.requestState === "failure", "failure");
    toggle.click();
    toggle.click();
    assert.equal(byId("site-footer-retry").hidden, false);
    byId("site-footer-retry").click();
    assert.equal(calls, 2);
    toggle.click();
    finish(await ok());
    await waitFor(() => form.dataset.requestState === "success", "receipt");
    assert.equal(focused(), FOLLOW_UP_TOGGLE_ID);
    assert.equal(byId("site-footer-panel").hidden, true);
    toggle.click();
    assert.ok(textOf(byId("site-footer-confirmation")).includes("reader@example.com"));
    window.location.hash = "#site-footer-email";
    window.dispatchEvent({ type: "hashchange" });
    assert.equal(focused(), "site-footer-confirmation");
    byId("site-footer-again").click();
    assert.equal(focused(), "site-footer-email");
  });
}
