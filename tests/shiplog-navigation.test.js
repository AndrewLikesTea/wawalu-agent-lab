import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseHtml, pressKey, tabSequence, textOf } from "./support/browser.js";

const root = new URL(`../${process.env.SHIPLOG_E2E_BUILD_ROOT || "src"}/`, import.meta.url);
const primary = ["Home", "Decision log", "Releases"];
const tools = [
  ["AI FinOps", "/evolution.html#workspace-answer"],
  ["Prompt coach", "/coach.html"], ["Social", "/social.html"],
  ["People", "/profile.html"], ["Paint", "/paint/"],
  ["Agent observatory", "/agents.html"],
];

for (const [file, active] of [["index.html", "Home"], ["releases.html", "Releases"]]) {
  test(`${file}: product navigation and explicit boundary work before scripts or data load`, async () => {
    const document = parseHtml(await readFile(new URL(file, root), "utf8"));
    const nav = document.querySelector(".site-nav");
    const lists = nav.querySelectorAll("ul");
    assert.deepEqual(lists[0].querySelectorAll("a").map(textOf), primary);
    assert.equal(lists[0].getAttribute("aria-label"), "Primary");
    assert.equal(lists[0].closest("details"), null);
    assert.deepEqual(nav.querySelectorAll('[aria-current="page"]').map(textOf), [active]);
    const details = nav.querySelector("details");
    const summary = details.querySelector("summary");
    const boundary = document.getElementById(summary.getAttribute("aria-describedby"));
    assert.equal(textOf(summary), "Separate lab tools");
    assert.equal(textOf(boundary), "These tools are not part of Shiplog.");
    assert.equal(boundary.parentNode, nav, "boundary remains beside the closed disclosure");
    assert.equal(boundary.closest("details"), null);
    assert.equal(boundary.hasAttribute("hidden"), false);
    assert.equal(boundary.getAttribute("aria-hidden"), null);
    assert.equal(details.hasAttribute("open"), false);
    assert.equal(summary.getAttribute("aria-expanded"), null, "native state has no competing ARIA state");
    assert.deepEqual(lists[1].querySelectorAll("a").map(a => [textOf(a), a.href]), tools);
    summary.focus();
    pressKey(document, "Enter");
    assert.equal(details.hasAttribute("open"), true);
    const stops = tabSequence(document).filter(node => node.closest(".site-nav"));
    assert.deepEqual(stops.map(textOf), [...primary, "Separate lab tools", ...tools.map(([name]) => name)]);
    for (const link of lists[1].querySelectorAll("a")) {
      link.focus();
      pressKey(document, "Enter");
      assert.equal(document.navigations.at(-1), link.href);
    }
    summary.focus();
    pressKey(document, " ");
    assert.equal(details.hasAttribute("open"), false);
    assert.equal(document.activeElement, summary);
  });
}

test("Home and Releases load wrapping boundary styles alongside the responsive native disclosure", async () => {
  for (const file of ["index.html", "releases.html"]) {
    const html = await readFile(new URL(file, root), "utf8");
    assert.match(html, /href="\/shiplog-navigation.css"/);
  }
  // The existing DOM harness has no layout engine: assert the desktop/mobile
  // rules, as the site's navigation tests do, rather than claim pixel coverage.
  const css = await readFile(new URL("styles.css", root), "utf8");
  const boundary = await readFile(new URL("shiplog-navigation.css", root), "utf8");
  assert.match(css, /\.site-nav > \.nav-set:first-child a \{[^}]*font-size:14px/);
  assert.match(css, /summary\.nav-set-name \{[^}]*font-size:12px/);
  assert.match(css, /summary:focus-visible \{[^}]*outline:3px solid/);
  assert.match(css, /\.nav-set ul \{[^}]*flex-wrap:wrap/);
  const mobile = css.slice(css.lastIndexOf("@media(max-width:600px)"));
  assert.match(mobile, /\.site-nav \{[^}]*width:100%; align-items:flex-start/);
  assert.match(mobile, /details\.nav-set \{[^}]*text-align:left/);
  assert.match(boundary, /\.nav-lab-boundary \{[^}]*line-height|font:400 12px\/1.5/);
  assert.match(boundary, /overflow-wrap:anywhere/);
  assert.match(boundary, /\.site-nav > \.nav-set \{ min-width:0; max-width:100%;/);
  assert.doesNotMatch(boundary, /position:|overflow:hidden|white-space:nowrap|display:none/);
});
