// #3367: "Request a Shiplog demonstration" in the global header of the six
// reviewed pages, after the nav, landing in the follow-up form with Shiplog and
// "A product demonstration" chosen and the reply promise in view.
//
// Harness rules followed: counts and attributes, never element equality in an
// assert; a chosen value is checked to be a listed option as well as selected;
// `!node.open`-style truthiness for anything the harness leaves undefined.

import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

import { SITE_HEADER_DEMO_LABEL, SITE_HEADER_DEMO_PAGES, siteHeaderDemoMarkup } from "../src/site-header-demo.js";
import { FOLLOW_UP_INTENTS, FOLLOW_UP_REPLY } from "../src/lead-capture.js";
import { importPageModule } from "./support/page-module.js";
import { DomEvent, loadPage, parseHtml, pressEnter, tabSequence, textOf } from "./support/browser.js";

const SRC = new URL("../src/", import.meta.url);
const ENTRY = {
  "index.html": "/homepage-buyer-intent.js",
  "releases.html": "/releases-discussion-page.js",
  "coach.html": "/ask-about-shiplog-page.js",
  "social.html": "/ask-about-shiplog-page.js",
  "profile.html": "/ask-about-shiplog-page.js",
  "agents.html": "/ask-about-shiplog-page.js",
};
const within = (node, region) => {
  for (let at = node; at; at = at.parentNode) if (at === region) return true;
  return false;
};
const shown = (node) => {
  for (let at = node; at?.getAttribute; at = at.parentNode) if (at.hidden || at.hasAttribute("hidden")) return false;
  return true;
};

test("the six reviewed pages carry the action, and no other page does", async () => {
  assert.deepEqual(Object.keys(SITE_HEADER_DEMO_PAGES).sort(), Object.keys(ENTRY).sort());
  for (const file of (await readdir(SRC)).filter((name) => name.endsWith(".html"))) {
    const html = await readFile(new URL(file, SRC), "utf8");
    const count = html.split('id="site-header-demo"').length - 1;
    if (!Object.hasOwn(SITE_HEADER_DEMO_PAGES, file)) {
      // evolution.html included: it is not a reviewed page, and its first
      // screen has no spare tab stop.
      assert.equal(count, 0, `${file} carries the header action`);
      continue;
    }
    assert.equal(count, 1, file);
    assert.ok(html.includes(`        </nav>\n        ${siteHeaderDemoMarkup(file)}\n      </header>`),
      `${file}: the header action is not the shared markup, straight after the nav`);
  }
});

for (const file of Object.keys(SITE_HEADER_DEMO_PAGES)) {
  test(`${file}: the action is the header's last tab stop, after every nav stop`, async () => {
    const document = parseHtml(await readFile(new URL(file, SRC), "utf8"));
    const header = document.querySelector(".site-header");
    const demo = document.getElementById("site-header-demo");
    assert.equal(header.querySelectorAll("#site-header-demo").length, 1);
    assert.equal(textOf(demo), SITE_HEADER_DEMO_LABEL);
    assert.equal(demo.tagName, "A");
    assert.equal(within(demo, header.querySelector(".site-nav")), false, "the action is not a nav destination");
    const sequence = tabSequence(document);
    const at = sequence.indexOf(demo);
    assert.ok(at > 0, "the action is not a tab stop");
    const headerStops = sequence.filter((stop) => within(stop, header));
    assert.equal(headerStops.indexOf(demo), headerStops.length - 1, "a header stop follows the action");
    assert.equal(within(sequence[at - 1], header.querySelector(".site-nav")), true, "the stop before it is not the nav");
  });

  for (const activation of ["click", "keyboard"]) {
    test(`${file}: the action by ${activation} chooses Shiplog and a demonstration, then the email`, async (t) => {
      const page = await loadPage(new URL(file, SRC));
      t.after(() => page.restore());
      const { document } = page;
      // releases-discussion.js builds a change event; the harness window has
      // no Event constructor (tests/releases-discussion.test.js does the same).
      window.Event ??= DomEvent;
      await importPageModule(ENTRY[file]);
      const demo = document.getElementById("site-header-demo");
      demo.focus();
      if (activation === "keyboard") pressEnter(document);
      else demo.click();

      assert.equal(document.activeElement?.getAttribute?.("id"), "site-footer-email");
      const form = document.getElementById("site-footer-form");
      assert.ok(shown(form), "the form is still folded or hidden");
      if (file === "index.html") {
        // Home's form is email-only and fixed to Shiplog; the topic is drawn.
        const topic = document.getElementById("buyer-intent-topic");
        const options = topic.querySelectorAll("option").filter((option) => option.getAttribute("value") === "demo");
        assert.equal(options.length, 1);
        assert.equal(textOf(options[0]), FOLLOW_UP_INTENTS.demo);
        assert.equal(topic.value, "demo");
      } else {
        const radios = form.querySelectorAll('input[name="intent"]').filter((radio) => radio.checked);
        assert.deepEqual(radios.map((radio) => radio.value), ["demo"]);
        assert.equal(textOf(document.querySelector('label[for="site-footer-intent-demo"]')), FOLLOW_UP_INTENTS.demo);
        const subject = document.getElementById("site-footer-subject-shiplog");
        if (subject) assert.equal(subject.checked, true, "Shiplog is not the chosen subject");
      }
      const reply = document.getElementById("site-footer-reply");
      assert.equal(textOf(reply), FOLLOW_UP_REPLY);
      assert.ok(shown(reply), "the reply promise is hidden");
    });
  }
}

test("agents.html: a visitor who chose the lab tool is moved back to Shiplog", async (t) => {
  const page = await loadPage(new URL("agents.html", SRC));
  t.after(() => page.restore());
  const { document } = page;
  await importPageModule("/ask-about-shiplog-page.js");
  document.getElementById("site-footer-subject-tool").click();
  document.getElementById("site-header-demo").click();
  assert.equal(document.getElementById("site-footer-subject-shiplog").checked, true);
});

test("at narrow widths the action wraps below the nav instead of overlapping it", async () => {
  for (const file of ["styles.css", "agents.css"]) {
    const css = await readFile(new URL(file, SRC), "utf8");
    // The header row wraps at every width, so a third child takes a new row.
    assert.match(css, /\.site-header \{ align-items:flex-start; flex-wrap:wrap; \}/, file);
    assert.doesNotMatch(css, /\.button-link[^{]*\{[^}]*(position:absolute|display:none)/, file);
  }
  const styles = await readFile(new URL("styles.css", SRC), "utf8");
  // Phones stack the header and give the action the full width.
  assert.match(styles, /@media\(max-width:520px\) \{[^\n]*\.site-header\{align-items:flex-start;flex-direction:column/);
  assert.match(styles, /@media\(max-width:520px\) \{\n[^\n]*\.button-link\{width:100%\}/);
});
