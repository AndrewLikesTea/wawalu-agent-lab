import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  bindTeamSummary, teamSummaryText, TEAM_SUMMARY_COPY_LABEL, TEAM_SUMMARY_IDS, TEAM_SUMMARY_MESSAGES,
} from "../src/evaluation-team-summary.js";
import { PILOT_SCORECARD_CRITERIA } from "../src/shiplog-pilot-scorecard.js";
import { DomEvent, loadPage, tabSequence, textOf } from "./support/browser.js";

const click = (node) => node.dispatchEvent(new DomEvent("click", { bubbles: true }));

const PAGE = new URL("../src/index.html", import.meta.url);
const SOURCE = "https://github.com/AndrewLikesTea/wawalu-agent-lab/pull/2547";
const settle = () => new Promise((resolve) => setImmediate(resolve));
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();

async function open(t, options) {
  const home = await loadPage(PAGE);
  t.after(() => home.restore());
  const button = bindTeamSummary(home.document, options);
  return { document: home.document, button };
}

const LINKS = "evaluation-team-summary-links";
// #3368: the four evaluation destinations, each one the page already links.
const DESTINATIONS = [
  ["Complete example release", "/release.html?id=demo-r-1-3-0&example=1", "https://labs.wawalu.org/release.html?id=demo-r-1-3-0&example=1"],
  ["Shiplog’s repository-backed development record", "/releases.html#repository-proof", "https://labs.wawalu.org/releases.html#repository-proof"],
  ["Shiplog evaluation brief", "#shiplog-evaluation-brief", "https://labs.wawalu.org/#shiplog-evaluation-brief"],
  ["Blank pilot scorecard", "#shiplog-pilot-scorecard", "https://labs.wawalu.org/#shiplog-pilot-scorecard"],
];
const STORAGE = "Nothing you record is sent to Shiplog: records stay in your browser or in files you export, unless you press “Download complete Shiplog archive”, which sends them to the Shiplog server to build that file; the server does not retain them.";
const INVENTED = "The example records on this page are invented to demonstrate Shiplog and are not customer results.";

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
  // It sits inside the evaluation kit, next to the kit's brief-and-scorecard link.
  assert.equal(section.parentNode.getAttribute("id"), "hero-evaluation-kit");
  // Before any script: seven authored paragraphs, four links, and no control yet.
  assert.equal(paragraphs(document).length, 7);
  assert.equal(document.getElementById(LINKS).querySelectorAll("a").length, 4);
  assert.equal(document.getElementById(TEAM_SUMMARY_IDS.actions).querySelectorAll("button").length, 0);
});

test("every part reuses Home's own wording, in order", async (t) => {
  const { document } = await open(t);
  const [problem, proof, boundary, storage, invented, areas, disclaimer] = paragraphs(document).map(clean);
  // The buyer problem and the decision-to-release workflow.
  assert.match(problem, /explain why work shipped/);
  assert.match(problem, /links it to the release it shaped/);
  // The storage boundary names the one control that does send records, so the
  // summary promises nothing the archive endpoint contradicts.
  assert.equal(storage, STORAGE);
  assert.equal(clean(document.getElementById("download-shiplog-archive")), "Download complete Shiplog archive");
  assert.equal(invented, INVENTED);
  // (a) is the evaluation brief's opening paragraph. Not the hero's promise:
  // build.test.js holds that sentence to one occurrence on the page.
  const brief = document.getElementById("shiplog-evaluation-brief-text").querySelectorAll("p").map(clean);
  assert.equal(problem, brief[0]);
  // (c) is the hero's storage sentence, the last of its opening paragraph. Not
  // a "stays in this browser" claim: homepage-archive-boundary.test.js allows
  // that only where it names the server-built archive.
  const hero = document.querySelector(".hero");
  const lede = clean(hero.querySelectorAll("p").filter((p) => p.parentNode === hero && !p.getAttribute("class"))[0]);
  assert.ok(lede.endsWith(` ${boundary}`));
  assert.equal(boundary, "In this build, records are saved in your browser and move between teammates as a file.");

  // (b) labelled as Shiplog's repository record, with the hero's provenance
  // wording and the same public source, linked and readable as plain text.
  assert.match(proof, /^Shiplog's repository record, not a customer result:/);
  const provenance = clean(document.getElementById("repository-last-verified").querySelectorAll("p")[0]);
  const ownHistory = "comes from Shiplog's own public development history: not a customer outcome or testimonial, not data from any team using Shiplog, and not a claim about what runs today.";
  assert.ok(provenance.includes(ownHistory.replace("comes from", "It comes from")));
  assert.ok(proof.includes(ownHistory));
  assert.ok(proof.includes("“Mark every record row with whose record it is”"));
  const hrefs = document.getElementById("repository-last-verified").querySelectorAll("a").map((a) => a.getAttribute("href"));
  assert.ok(hrefs.includes(SOURCE), "the source is the hero's own public link");
  const source = document.getElementById("evaluation-team-summary-source");
  assert.equal(source.getAttribute("href"), SOURCE);
  assert.equal(clean(source), SOURCE);

  // (d) the four areas, by the scorecard's own names and in its order.
  const names = PILOT_SCORECARD_CRITERIA.map(([name]) => name);
  assert.equal(areas, `Pilot evaluation areas: ${names.join("; ")}.`);
  const preview = document.getElementById("hero-evaluation-kit").querySelector("ol").querySelectorAll("h3").map(clean);
  assert.deepEqual(preview, names);

  // (e)
  assert.equal(disclaimer, "This summary contains no customer result, benchmark, guarantee or testimonial.");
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
  const links = DESTINATIONS.map(([label, , url]) => `${label}: ${url}`).join("\n");
  const expected = ["Share an evaluation summary", ...paragraphs(document).map(clean), links].join("\n\n");
  assert.equal(writes[0], expected);
  assert.equal(writes[0], teamSummaryText(document));
  assert.ok(writes[0].includes(`Source: ${SOURCE}`));
  assert.ok(writes[0].includes(STORAGE) && writes[0].includes(INVENTED));
  for (const [, , url] of DESTINATIONS) assert.ok(writes[0].includes(url), url);
  for (const [name] of PILOT_SCORECARD_CRITERIA) assert.ok(writes[0].includes(name), name);
  assert.match(writes[0], /no customer result, benchmark, guarantee or testimonial/);
  assert.equal(textOf(status), TEAM_SUMMARY_MESSAGES.copied);
  assert.equal(TEAM_SUMMARY_MESSAGES.copied, "Summary copied.");
  assert.equal(TEAM_SUMMARY_COPY_LABEL, "Copy summary");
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

test("the four destination links are the page's own, with the expected hrefs", async (t) => {
  const { document } = await open(t);
  const anchors = document.getElementById(LINKS).querySelectorAll("a");
  assert.deepEqual(anchors.map((a) => [clean(a), a.getAttribute("href")]), DESTINATIONS.map(([label, href]) => [label, href]));
  // No new routes: every href is already linked from elsewhere on Home.
  const elsewhere = document.querySelectorAll("a").filter((a) => a.parentNode.parentNode.getAttribute?.("id") !== LINKS);
  for (const [, href] of DESTINATIONS) {
    assert.ok(elsewhere.some((a) => a.getAttribute("href") === href), `${href} is not an existing destination`);
  }
});

test("the summary makes no unsourced claim: no outcome, testimonial, adoption, savings or performance", async (t) => {
  const { document } = await open(t);
  // Only these disclaimers may name a customer or testimonial, and only the
  // storage sentence may say "saved" (of records, not of time or money).
  const allowed = [
    "not a customer result", "not a customer outcome or testimonial", "are not customer results",
    "no customer result, benchmark, guarantee or testimonial", "records are saved in your browser",
  ];
  let text = clean(document.getElementById(TEAM_SUMMARY_IDS.text));
  for (const phrase of allowed) text = text.split(phrase).join("");
  assert.doesNotMatch(text, /customer|testimonial|saved|savings|adopt|faster|%|\bROI\b/i);
});

test("binding twice draws one button; the tab order runs kit link, source, four destinations, copy", async (t) => {
  const { document, button } = await open(t);
  assert.equal(bindTeamSummary(document), null);
  assert.equal(document.getElementById(TEAM_SUMMARY_IDS.actions).querySelectorAll("button").length, 1);
  const sequence = tabSequence(document);
  const kit = sequence.indexOf(document.getElementById("hero-evaluation-link"));
  const source = sequence.indexOf(document.getElementById("evaluation-team-summary-source"));
  assert.ok(kit >= 0 && kit < source, "the source link follows the evaluation kit link");
  const links = document.getElementById(LINKS).querySelectorAll("a").map((a) => sequence.indexOf(a));
  assert.deepEqual(links, [1, 2, 3, 4].map((n) => source + n), "the destinations follow the source link");
  assert.equal(sequence.indexOf(button), source + 5, "the copy button directly follows the destinations");
});
