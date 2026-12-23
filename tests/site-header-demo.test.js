// #3367: one "Request a Shiplog demonstration" link in the global header of the
// six reviewed pages, rendered from src/site-nav.js, landing in that page's own
// follow-up form with Shiplog and "A product demonstration" chosen.
//
// Counts and attributes throughout, never `assert.equal(node, null)`.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { HEADER_DEMO_LABEL, HEADER_DEMO_PAGES, SITE_NAV_LABELS, headerDemoMarkup } from "../src/site-nav.js";
import { FOLLOW_UP_INTENTS } from "../src/lead-capture.js";
import { FOLLOW_UP_TOPICS } from "../src/leads.js";
import { initSiteFooter } from "../src/site-footer.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { DomEvent, loadPage, pressEnter, tabSequence, textOf } from "./support/browser.js";
import { initReleaseDiscussion } from "../src/releases-discussion.js";

const REPLY = "A person replies by email, usually within two working days.";
const pageUrl = (file) => new URL(`../src/${file}`, import.meta.url);
const within = (node, ancestor) => {
  for (let at = node; at; at = at.parentNode) if (at === ancestor) return true;
  return false;
};

// [file, purpose, entry script that wires the link]
const PAGES = [
  ["index.html", "follow_up_homepage", "/homepage-buyer-intent.js"],
  ["releases.html", "follow_up_releases", null],
  ["coach.html", "follow_up_coach", "/ask-about-shiplog-page.js"],
  ["social.html", "follow_up_social", "/ask-about-shiplog-page.js"],
  ["profile.html", "follow_up_people", "/ask-about-shiplog-page.js"],
  ["agents.html", "follow_up_agents", "/ask-about-shiplog-page.js"],
];

test("the six reviewed pages are the ones the header action ships on", () => {
  assert.deepEqual(PAGES.map(([file]) => file), HEADER_DEMO_PAGES);
  assert.equal(HEADER_DEMO_LABEL, "Request a Shiplog demonstration");
  assert.equal(FOLLOW_UP_INTENTS.demo, "A product demonstration");
});

for (const [file] of PAGES) {
  test(`${file}: the header action is the shared line, straight after the nav`, async () => {
    const html = await readFile(pageUrl(file), "utf8");
    assert.ok(html.includes(`        </nav>\n${headerDemoMarkup(file)}\n      </header>`),
      `${file} does not carry headerDemoMarkup() after its nav`);
    assert.equal(html.split('id="site-header-demo"').length, 2);
  });
}

for (const [file, purpose, entry] of PAGES) {
  for (const keyboard of [false, true]) {
    test(`${file}: header demonstration by ${keyboard ? "Enter" : "click"} lands in the form with the demonstration chosen`, async (t) => {
      const page = await loadPage(pageUrl(file));
      t.after(() => page.restore());
      const { document } = page;
      const header = document.querySelector(".site-header");
      const nav = header.querySelector(".site-nav");
      const links = header.querySelectorAll("a").filter((link) => textOf(link) === HEADER_DEMO_LABEL);
      assert.equal(links.length, 1, `${file}: ${links.length} header demonstration links`);
      const [link] = links;
      assert.equal(link.tagName, "A");
      assert.equal(link.getAttribute("id"), "site-header-demo");
      assert.ok(!within(link, nav), "the action sits outside the nav");
      assert.deepEqual(nav.querySelectorAll("a").map(textOf), SITE_NAV_LABELS, "nav items unchanged");
      assert.ok(tabSequence(document).includes(link), "the action is a tab stop");

      // The href resolves inside this page's own follow-up form.
      const form = document.getElementById("site-footer-form");
      const target = document.getElementById(link.getAttribute("href").slice(1));
      assert.ok(target && (target === form || within(target, form)), `${file}: href does not resolve to the form`);
      const reply = document.getElementById("site-footer-reply");
      assert.ok(within(reply, form));
      assert.equal(textOf(reply), REPLY);

      // The harness window has no Event constructor; give releases the one its own suite does.
      if (entry) await importPageModule(entry);
      else initReleaseDiscussion(document, { Event: DomEvent, location: window.location, history: window.history, addEventListener() {} });
      const calls = [];
      initSiteFooter(document, async (_url, options) => {
        calls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ ok: true, created: true }), { status: 201 });
      });
      // A visitor who had switched the question to the lab tool still lands on Shiplog.
      const shiplog = document.getElementById("site-footer-subject-shiplog");
      const tool = document.getElementById("site-footer-subject-tool");
      if (tool) {
        tool.click();
        assert.ok(!shiplog.checked);
      }

      link.focus();
      if (keyboard) pressEnter(document); else link.click();

      assert.ok(within(document.activeElement, form), `${file}: focus is on ${document.activeElement?.id}, outside the form`);
      assert.equal(document.navigations.length, 0, "native fragment focus cannot overwrite the landing");
      if (file === "index.html") {
        // Home's form is email-only by design: the topic is a local select.
        const topic = document.getElementById("buyer-intent-topic");
        assert.equal(document.activeElement?.getAttribute("id"), "buyer-intent-topic");
        assert.equal(topic.value, "demo");
        assert.ok(topic.querySelectorAll("option").some((o) => o.getAttribute("value") === "demo" && textOf(o) === FOLLOW_UP_INTENTS.demo));
        assert.equal(document.querySelectorAll("#site-footer-subject-shiplog").length, 0, "Home asks only about Shiplog");
      } else {
        assert.equal(document.activeElement?.getAttribute("id"), "site-footer-email");
        const radios = form.querySelectorAll('input[name="intent"]');
        assert.deepEqual(radios.filter((radio) => radio.checked).map((radio) => radio.value), ["demo"]);
        const demo = radios.filter((radio) => radio.getAttribute("value") === "demo");
        assert.equal(demo.length, 1, "the chosen answer is one the form lists");
        assert.equal(textOf(document.querySelector(`label[for="${demo[0].getAttribute("id")}"]`)), FOLLOW_UP_INTENTS.demo);
        if (shiplog) assert.ok(shiplog.checked, "Shiplog is the subject");
      }

      document.getElementById("site-footer-email").value = "reader@example.com";
      form.querySelector('button[type="submit"]').click();
      await waitFor(() => calls.length === 1, "follow-up request");
      assert.equal(calls[0].purpose, purpose);
      assert.equal(calls[0].topic, FOLLOW_UP_TOPICS[purpose]);
      assert.equal(calls[0].intent ?? null, file === "index.html" ? null : "demo");
    });
  }
}

test("narrow screens: the header wraps and the action stays an in-flow text link", async () => {
  for (const sheet of ["styles.css", "agents.css"]) {
    const css = await readFile(pageUrl(sheet), "utf8");
    assert.ok(css.includes(".site-header { align-items:flex-start; flex-wrap:wrap; }"), `${sheet}: header must wrap`);
    const rule = css.match(/\.site-header-demo \{([^}]*)\}/);
    assert.ok(rule, `${sheet}: no .site-header-demo rule`);
    assert.doesNotMatch(rule[1], /position|width|white-space|z-index/, `${sheet}: the action must stay in flow and wrap`);
    const narrow = css.slice(css.indexOf("@media(max-width:600px) {\n  .site-nav { width:100%"));
    assert.ok(narrow.startsWith("@media"), `${sheet}: the nav takes its own full row on narrow screens`);
  }
});
