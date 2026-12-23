import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  bindTeamSummary, teamSummaryText, TEAM_SUMMARY_COPY_LABEL, TEAM_SUMMARY_IDS, TEAM_SUMMARY_MESSAGES,
} from "../src/evaluation-team-summary.js";
import { DomEvent, loadPage, tabSequence, textOf } from "./support/browser.js";

const click = (node) => node.dispatchEvent(new DomEvent("click", { bubbles: true }));

const PAGE = new URL("../src/index.html", import.meta.url);
const RESOURCES = [
  ["Complete example release", "/release.html?id=demo-r-1-3-0&example=1"],
  ["Repository-backed development record", "/releases.html#repository-proof"],
  ["Evaluation brief", "#shiplog-evaluation-brief"],
  ["Blank pilot scorecard", "#shiplog-pilot-scorecard"],
];
const settle = () => new Promise((resolve) => setImmediate(resolve));
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();

async function open(t, options) {
  const home = await loadPage(PAGE);
  t.after(() => home.restore());
  const button = bindTeamSummary(home.document, options);
  return { document: home.document, button };
}

const paragraphs = (document) => document.getElementById(TEAM_SUMMARY_IDS.text).querySelectorAll("p");

test("the summary is authored after the decision form and shows with no demo step and no script", async (t) => {
  const html = await readFile(PAGE, "utf8");
  const region = html.indexOf('id="evaluation-team-summary"');
  assert.ok(region > 0, "the home page must carry the evaluation summary for a team");
  assert.ok(region > html.indexOf('id="decision-form"'), "the summary must follow the decision form");
  assert.ok(region > html.indexOf('id="record-history"'), "the summary must follow the demo steps");
  assert.match(html, /<script type="module" src="\/evaluation-team-summary.js"><\/script>/);

  const home = await loadPage(PAGE);
  t.after(() => home.restore());
  const { document } = home;
  const section = document.getElementById("evaluation-team-summary");
  assert.equal(section.getAttribute("aria-labelledby"), "evaluation-team-summary-title");
  assert.equal(clean(document.getElementById("evaluation-team-summary-title")), "Share an evaluation summary");
  // Before any script: readable claims and native resource links.
  assert.equal(paragraphs(document).length, 7);
  assert.equal(document.getElementById(TEAM_SUMMARY_IDS.actions).querySelectorAll("button").length, 0);
});

test("summary states the problem, workflow, boundary and caveat with canonical resources", async (t) => {
  const { document } = await open(t);
  const [problem, boundary, disclaimer] = paragraphs(document).map(clean);
  const brief = document.getElementById("shiplog-evaluation-brief-text").querySelectorAll("p").map(clean);
  assert.equal(problem, brief[0]);
  assert.match(problem, /explain why work shipped without reconstructing decisions from chat history/);
  assert.match(problem, /context, alternatives, and owner of a decision and links it to the release/);
  assert.equal(boundary, "In this build, records are saved in your browser and move between teammates as a file.");
  assert.equal(disclaimer, "All examples are invented demonstrations, not customer results. The repository-backed development record documents Shiplog’s own development, not customer outcomes.");
  const root = document.getElementById(TEAM_SUMMARY_IDS.text);
  const links = root.querySelectorAll("a");
  assert.deepEqual(links.map((link) => [clean(link), link.getAttribute("href")]), RESOURCES);
  const existing = document.querySelectorAll("a").filter((link) => !link.closest("#evaluation-team-summary"));
  for (const link of links) {
    const href = link.getAttribute("href");
    assert.ok(existing.some((other) => other.getAttribute("href") === href), "reuse an existing destination");
    assert.ok(clean(link.parentNode).includes(new URL(href, "https://labs.wawalu.org/").href));
    assert.ok(tabSequence(document).includes(link));
    link.click();
    assert.equal(document.navigations.at(-1), href);
  }
});

test("copying writes the whole visible summary, source URL included", async (t) => {
  const writes = [];
  const { document, button } = await open(t, {
    clipboard: () => ({ writeText: async (text) => { writes.push(text); } }),
    secure: () => true,
  });
  assert.equal(button.type, "button");
  assert.equal(textOf(button), TEAM_SUMMARY_COPY_LABEL);
  const status = document.getElementById(TEAM_SUMMARY_IDS.status);
  assert.equal(status.getAttribute("role"), "status");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.equal(button.getAttribute("aria-describedby"), TEAM_SUMMARY_IDS.status);
  assert.equal(textOf(status), "");

  click(button);
  await settle();
  assert.equal(writes.length, 1);
  const expected = ["Share an evaluation summary", ...paragraphs(document).map(clean)].join("\n\n");
  assert.equal(writes[0], expected);
  assert.equal(writes[0], teamSummaryText(document));
  for (const [, href] of RESOURCES) {
    assert.ok(writes[0].includes(new URL(href, "https://labs.wawalu.org/").href));
  }
  assert.match(writes[0], /invented demonstrations, not customer results/);
  assert.equal(textOf(status), TEAM_SUMMARY_MESSAGES.copied);
});

for (const [name, options] of [
  ["no clipboard API", { clipboard: () => undefined, secure: () => true }],
  ["a rejected writeText", { clipboard: () => ({ writeText: async () => { throw new Error("denied"); } }), secure: () => true }],
  ["a non-secure context", { clipboard: () => ({ writeText: async () => { throw new Error("must not be called"); } }), secure: () => false }],
]) {
  test(`copy failure is reported, never silent: ${name}`, async (t) => {
    const { document, button } = await open(t, options);
    click(button);
    await settle();
    const message = textOf(document.getElementById(TEAM_SUMMARY_IDS.status));
    assert.ok(message === TEAM_SUMMARY_MESSAGES.unavailable || message === TEAM_SUMMARY_MESSAGES.failed, message);
    assert.match(message, /Select the summary above and copy it by hand/);
  });
}

test("binding twice draws one button, and it sits in the tab order after the evaluation kit link", async (t) => {
  const { document, button } = await open(t);
  assert.equal(bindTeamSummary(document), null);
  assert.equal(document.getElementById(TEAM_SUMMARY_IDS.actions).querySelectorAll("button").length, 1);
  const sequence = tabSequence(document);
  const kit = sequence.indexOf(document.getElementById("hero-evaluation-link"));
  const source = sequence.indexOf(document.getElementById(TEAM_SUMMARY_IDS.text).querySelectorAll("a").at(-1));
  assert.ok(kit >= 0 && kit < source, "the source link follows the evaluation kit link");
  assert.equal(sequence.indexOf(button), source + 1, "the copy button directly follows the source link");
});
