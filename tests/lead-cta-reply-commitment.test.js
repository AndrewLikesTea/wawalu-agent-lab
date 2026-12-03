import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, textOf, tabSequence } from "./support/browser.js";

// #3248: the hero's demonstration request says who replies and when, beside
// the action, in the same words the lab caption uses — not only in the form at
// the foot of the page.
const COMMITMENT = "A person on the Wawalu team replies by email, usually within two working days.";

const CASES = [
  { page: "index.html", cta: "hero-demonstration", line: "hero-demonstration-reply" },
  { page: "releases.html", cta: "releases-demo-link", line: "releases-demo-description" },
];

for (const { page: name, cta, line } of CASES) {
  test(`${name}: #${cta} is described by the human-reply commitment`, async (t) => {
    const page = await loadPage(new URL(`../src/${name}`, import.meta.url));
    t.after(() => page.restore());
    const { document } = page;
    const link = document.getElementById(cta);
    assert.equal(link.getAttribute("aria-describedby"), line);
    const described = document.querySelectorAll(`#${line}`);
    assert.equal(described.length, 1);
    const text = textOf(described[0]);
    assert.ok(text.includes(COMMITMENT), `#${line} reads "${text}"`);
    assert.equal(described[0].hidden, false);
    assert.doesNotMatch(text, /instant|sign ?up|free|guarantee|price|\$|€|£/i);

    // Visible text, not a new tab stop.
    assert.equal(described[0].tagName, "P");
    assert.equal(described[0].getAttribute("tabindex"), null);
    assert.equal(described[0].querySelectorAll("a").length + described[0].querySelectorAll("button").length, 0);
    assert.ok(!tabSequence(document).includes(described[0]));
    assert.ok(tabSequence(document).includes(link));

    // It sits beside the action, well before the footer form.
    const html = await readFile(new URL(`../src/${name}`, import.meta.url), "utf8");
    const at = html.indexOf(`id="${line}"`);
    assert.ok(html.indexOf(`id="${cta}"`) < at);
    assert.ok(at < html.indexOf('id="site-footer-form"'));
    assert.ok(at - html.indexOf(`id="${cta}"`) < 400, "the line must sit next to its action");
  });
}

test("Releases' commitment adds no 'uncovered' above the coverage definition", async () => {
  const html = await readFile(new URL("../src/releases.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('id="releases-demo-description"') < html.indexOf('id="coverage-gap-definition"'));
  const line = html.slice(html.indexOf('id="releases-demo-description"'));
  assert.doesNotMatch(line.slice(0, line.indexOf("</p>")), /uncovered/i);
});

test("no stylesheet rule hides the commitment lines at any width", async () => {
  // The harness models no layout, so a narrow-viewport shim would test itself:
  // assert on the CSS instead. Both lines are plain .hint paragraphs.
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const rules = css.match(/[^{}]+\{[^{}]*\}/g) ?? [];
  const hiding = /display\s*:\s*none|visibility\s*:\s*hidden|clip|font-size\s*:\s*0/;
  for (const rule of rules) {
    const [selector, body] = rule.split("{");
    if (!/hero-demonstration-reply|releases-demo-description|\.hint\b|\.hero-actions\s*(>\s*)?p\b/.test(selector)) continue;
    assert.doesNotMatch(body, hiding, `rule "${selector.trim()}" hides a commitment line`);
  }
  assert.doesNotMatch(css, /hero-demonstration-reply|releases-demo-description/);
});
