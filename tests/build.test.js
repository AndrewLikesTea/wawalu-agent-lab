import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createManifest, headerRule, verifyArtifact, verifyEvolutionStructure,
} from "../scripts/verify-build.mjs";
import { seedFirstScreen } from "../scripts/seed-first-screen.mjs";
import {
  SAMPLE_DECISION_ID,
  SAMPLE_RELEASE_ID,
  SEED_DECISIONS,
  SEED_RELEASES,
} from "../src/seed-records.js";
import { SITE_NAV } from "../src/site-nav.js";
import { buildStandHeadline } from "../src/finops-stand.js";
import { parseHtml, pressEnter, pressTab, textOf } from "./support/browser.js";

async function copyDeployableArtifact(directory) {
  await cp(new URL("../src", import.meta.url), directory, { recursive: true });
  await cp(
    new URL("../contracts/integrations/org-query-source/v1", import.meta.url),
    resolve(directory, "contracts/integrations/org-query-source/v1"),
    { recursive: true },
  );
  await cp(
    new URL("../contracts/integrations/shiplog-delivery-history/v1", import.meta.url),
    resolve(directory, "contracts/integrations/shiplog-delivery-history/v1"),
    { recursive: true },
  );
  await mkdir(resolve(directory, "docs"), { recursive: true });
  for (const page of ["org-query-source-contract.md", "org-query-aggregate.md",
    "shiplog-delivery-history-contract.md"]) {
    await cp(new URL(`../docs/${page}`, import.meta.url), resolve(directory, "docs", page));
  }
  // The build seeds the AI FinOps first screen into its staging copy BEFORE it
  // verifies it (#944), and #1509 made `verifyArtifact` hold that screen against
  // the modules that render it. A stand-in artifact therefore has to be seeded
  // too: an unseeded copy is a document the build never promotes, so verifying
  // one would prove nothing about what Pages receives.
  await seedFirstScreen(directory);
}

test("product has a health endpoint and accessible title", async () => {
  assert.deepEqual(
    JSON.parse(await readFile(new URL("../src/healthz", import.meta.url), "utf8")),
    { status: "healthy", version: "unstamped" },
  );
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  assert.match(html, /<title>Shiplog · decision and release log<\/title>/);
  // The landmark the skip link targets — header and nav sit outside it.
  assert.match(html, /<main id="main-content" tabindex="-1">/);
  assert.match(html, /<label for="title">Decision title <span class="label-optional label-required">\(required\)<\/span><\/label>/);
  assert.match(html, /<label for="context">Context <span class="label-optional label-required">\(required\)<\/span><\/label>/);
  assert.match(html, /<label for="owner">Owner <span class="label-optional label-required">\(required\)<\/span><\/label>/);
  assert.match(html, /<label for="status">Status <span class="label-optional label-required">\(required\)<\/span><\/label>/);
  assert.match(html, /<label for="filter-status">Decision status:<\/label>/);
  // One decision-status vocabulary: the filter offers exactly these four words,
  // in lifecycle order, and the glossary below it defines every one of them
  // plus what "Current only" hides.
  assert.match(html, /<select id="filter-status" aria-describedby="filter-status-hint">\s*<option value="all">all<\/option>\s*<option value="proposed">Proposed<\/option>\s*<option value="pending">Pending<\/option>\s*<option value="accepted">Accepted<\/option>\s*<option value="superseded">Superseded<\/option>\s*<option value="unreleased">Accepted, not yet released<\/option>\s*<\/select>/);
  assert.doesNotMatch(html, /<option value="approved">/);
  // #2979's derived option is defined in the glossary like the four stored ones.
  for (const term of ["Proposed", "Pending", "Accepted", "Superseded", "Accepted, not yet released", "Current only"]) {
    assert.match(html, new RegExp(`<dt>${term}</dt><dd>[^<]+</dd>`), `the status glossary does not define ${term}`);
  }
  assert.match(html, /<legend>Record type<\/legend>\s*<div class="filter-options">/);
  assert.match(html, /<label for="filter-owner">Filter by owner:<\/label>\s*<select id="filter-owner">\s*<option value="all">all<\/option>/);
});

test("evolution structural verification accepts valid parsed structure", () => {
  assert.doesNotThrow(() => verifyEvolutionStructure(
    '<main><h1>Answer</h1><section data-decision-summary-region="authored"><h2>Detail</h2></section></main>'));
});

test("evolution structural verification rejects duplicate summaries and h2 before h1", () => {
  assert.throws(() => verifyEvolutionStructure(
    '<main><h1>Answer</h1><section data-decision-summary-region="authored"></section>'
      + '<aside data-decision-summary-region="authored"></aside></main>'), /2 decision-summary/);
  assert.throws(() => verifyEvolutionStructure("<main><h2>Detail</h2><h1>Answer</h1></main>"),
    /h1 must precede/);
});

test("evolution structural verification ignores tag-like comments and script text", () => {
  assert.doesNotThrow(() => verifyEvolutionStructure(
    '<main><h1>Answer</h1><!-- <h2 data-decision-summary-region="authored">fake</h2> -->'
      + '<script>const fake = `<h2 data-decision-summary-region="authored">fake</h2>`;</script>'
      + '<section data-decision-summary-region="authored"><h2>Detail</h2></section></main>'));
});

test("homepage explains the decision-to-release value and links to live examples", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /Know why it shipped\./);
  assert.match(html, /records decisions, tracks the releases they shape/);
  assert.match(html, /id="decision-to-release"/);
  assert.match(html, /Keep reasoning with the work/);

  // The promise is made once, in the site's own plain voice. It used to be
  // restated a thousand words further down in an older marketing register that
  // told a returning reader nothing the first statement had not.
  assert.equal(
    (html.match(/records decisions, tracks the releases they shape/g) ?? []).length,
    1,
    "the home page must state the decision-to-release promise exactly once",
  );
  for (const restatement of ["preserves what the team knew", "without archaeology", "instead of memory"]) {
    assert.ok(!html.includes(restatement),
      `the home page must not restate the promise: "${restatement}"`);
  }

  // The worked example's heading says what the reader is about to be shown
  // rather than repeating the pitch above it.
  assert.match(html, /<h2 id="product-story-title">Follow one decision from record to release\.<\/h2>/);

  // One em-dash style across the site: spaced, as every other page writes it.
  assert.doesNotMatch(html, /\S—|—\S/,
    "the home page must space its em dashes, the way the rest of the site does");
  assert.match(html, /data-proof-point="decision-to-release"/);
  assert.match(html, /data-conversion-slot="hero"/);
  assert.match(html, /href="\/decision\.html\?id=demo-queue"/);
  assert.match(html, /href="\/release\.html\?id=demo-r-1-3-0"/);
});

// Since #2219 the front door opens on the decision-to-release hero and the AI
// FinOps block is the section below it. These two helpers still carry the name
// `hero` because every money guard in this file is about that block: it is the
// only place on the page where a dollar figure is typed into the markup, and
// the slice has to follow it wherever the hierarchy puts it.
const heroOf = (html) =>
  html.slice(html.indexOf('<section class="hero-finops"'), html.indexOf('<section class="landing-decision"'));

// The lead: that block down to the takeaway card, which is everything a visitor
// reads above the "Executive takeaway" heading.
const heroLeadOf = (html) =>
  heroOf(html).split('<aside class="executive-takeaway"')[0];

// The log's own entry: from its heading down to the section that follows it.
// Since #2394 that neighbour is the AI FinOps block rather than the destination
// list, because the log leads and AI FinOps reads below it. The slice ends at
// the next section either way, so nothing in this file reads the wrong block's
// markup as the log's.
const logEntryOf = (html) =>
  html.slice(html.indexOf('<section class="shiplog-entry"'), html.indexOf('<section class="hero-finops"'));

test("the homepage names the Decision log and explains browsing and recording", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const document = parseHtml(html);
  const hero = document.querySelector(".hero");
  assert.equal(document.querySelectorAll("h1").length, 1);
  // #2827: the promise is the page title; the log's name heads what a visitor
  // can do in it, one level down.
  assert.equal(document.querySelector("h1").textContent.trim(), "Know why it shipped. Decide what’s next.");
  assert.equal(document.querySelectorAll("#home-log-title").length, 1);
  assert.equal(document.getElementById("home-log-title").tagName, "H2");
  assert.equal(document.getElementById("home-log-title").textContent.trim(), "Decision log");
  // The introduction explains both things a visitor can do in the log. The
  // paragraph before it is the promise's explanation.
  const lede = hero.querySelectorAll("p").filter((p) => p.parentNode === hero && !p.getAttribute("class"));
  assert.equal(lede.length, 3);
  assert.match(lede[0].textContent, /^Shiplog is for engineering leads and release managers/);
  assert.match(lede[0].textContent, /It records decisions, tracks the releases they shape/);
  assert.equal(lede[1].querySelector("a").id, "hero-security-inquiry");
  const ledeText = lede[2].textContent;
  assert.match(ledeText, /Browse existing decisions or record a new one/);
  assert.doesNotMatch(ledeText, /reasoning behind shipped work/);
  assert.doesNotMatch(ledeText, /reasoning/);
  for (const term of ["context", "alternatives", "owner", "release"]) assert.match(ledeText, new RegExp(term));
  const primary = hero.querySelector(".button-link");
  assert.equal(primary.getAttribute("href"), "#decision-form-title");
  assert.match(primary.textContent, /Record a decision/);
  assert.match(hero.textContent, /invented and use no customer or production data/);
  // Distinct labels distinguish the hero's demo invitation from the
  // explanation's record-and-search shortcut to the same workspace.
  // The evidence repeats the demonstration invitation at its point of proof.
  const buttons = document.querySelectorAll(".button-link")
    // #3367: the site header repeats the demonstration ask on every reviewed page.
    .filter((link) => !link.closest("#repository-evidence-actions") && link.getAttribute("id") !== "site-header-demo")
    .map(({ textContent }) => textContent.trim());
  assert.equal(new Set(buttons).size, buttons.length, `two calls to action read the same: ${buttons}`);
  const secondary = document.querySelector("#additional-capability");
  assert.match(secondary.textContent, /Runs on your own work/);
  assert.ok(secondary.querySelector('a[href="/evolution.html"]'));
  // Counted, not compared: `assert.equal(node, null)` on a regression makes the
  // harness stringify a whole parsed subtree and the run hangs past its timeout
  // instead of failing.
  assert.equal(secondary.querySelectorAll(".button-link").length, 0);
  assert.ok(html.indexOf('id="core-demo-link"') < html.indexOf('id="additional-capability"'));
  assert.ok(document.querySelector("#site-footer-email"));
  assert.ok(document.querySelector("#record-history"));

  // AI FinOps is demoted, not withdrawn: the worked decision, the example
  // briefing, and the path for a visitor's own export all stay on the page, and
  // the site keeps one name for the surface that reads them.
  assert.match(html, /Your own numbers: <a href="\/evolution\.html">analyze a provider export in AI FinOps<\/a>/);
  assert.ok(html.indexOf("Your own numbers:") > html.indexOf('<section class="landing-decision"'));
  assert.doesNotMatch(html, /cost analyzer|spend tool/i);
});

test("the log entry's proof point ties a recorded decision to the release that shipped it", async () => {
  const [html, finops] = await Promise.all([
    readFile(new URL("../src/index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/evolution.html", import.meta.url), "utf8"),
  ]);
  const hero = heroOf(html);
  const entry = logEntryOf(html);
  // From the proof panel to the end of the log's entry. The slice used to stop
  // at an action row this section did not have, so its end bound was -1 and it
  // read to the end anyway; #2458 gave the section a real action row above the
  // panel, which would have inverted the two bounds and sliced out nothing.
  const proof = entry.slice(entry.indexOf('<article class="hero-proof"'));
  const proofDocument = parseHtml(proof);
  const facts = proofDocument.querySelector(".hero-proof-facts")
    .querySelectorAll("dd")
    .map(({ textContent }) => textContent);

  // Resolve by stable ids, never array position: fixture exports may be
  // reordered without changing which pair the homepage promises to show.
  const decision = SEED_DECISIONS.find(({ id }) => id === SAMPLE_DECISION_ID);
  const release = SEED_RELEASES.find(({ id }) => id === SAMPLE_RELEASE_ID);
  assert.ok(decision, "the homepage decision fixture must exist");
  assert.ok(release, "the homepage release fixture must exist");
  assert.ok(
    release.decisionIds.includes(decision.id),
    "the homepage release fixture must link to the homepage decision fixture",
  );

  // Pin every displayed value to that resolved pair. A renamed, partial, or
  // stale fixture now fails the build instead of leaving plausible old copy.
  assert.deepEqual(facts, [
    `${decision.title} · ${decision.status[0].toUpperCase()}${decision.status.slice(1)}`,
    `Release ${release.version} · ${release.title} · ${release.status[0].toUpperCase()}${release.status.slice(1)}`,
    decision.owner,
  ]);
  assert.equal(release.owner, decision.owner,
    "the single displayed owner must apply to both proof records");

  // Said in the same words the record list uses, in the same block as the
  // records themselves.
  assert.match(proof, /Example records/);
  assert.match(proof, /invented records demonstrate Shiplog/);
  assert.match(proof, /use no customer or production data/);

  // Money is authored into the hero now, and only on these terms. The hero may
  // state the bundled example's headline result so a first-screen visitor
  // leaves with a number they can repeat — but a dollar amount typed into this
  // markup is still a claim, so the guard moved rather than lifted. Every
  // figure the hero states must be one AI FinOps publishes, the synthetic
  // disclosure must read in the same labelled takeaway as the figure, and the words
  // this site never uses about a modelled ceiling stay barred.
  // The paragraph that holds the money moved: the hero used to state the pair
  // twice, once in this paragraph and again in the takeaway a line below it, so
  // the guard now reads the takeaway — the one place the figure is written —
  // and holds the paragraph above it empty of the same claim.
  const paragraphAt = (marker) =>
    hero.slice(hero.indexOf(marker), hero.indexOf("</p>", hero.indexOf(marker)));
  const proofPoint = paragraphAt('<p class="hero-proof-point">');
  const takeaway = hero.slice(hero.indexOf('<div id="executive-takeaway-text">'),
    hero.indexOf('<div class="executive-takeaway-actions">'));
  for (const figure of hero.match(/\$[\d,]+|\d+% of analyzed AI spend/g) ?? []) {
    assert.ok(takeaway.includes(figure),
      `the hero states ${figure} outside the takeaway that discloses the example`);
    assert.ok(finops.includes(figure), `the hero states ${figure}, which AI FinOps does not publish`);
  }
  assert.match(takeaway, /\$51,254<\/strong> of \$154,500 in analyzed AI spend is recoverable \(33%\)/,
    "the first screen must state the result, not the categories of an answer");
  assert.match(takeaway, /bundled synthetic example/,
    "a money figure in the hero must carry its disclosure in the same takeaway");
  assert.match(proofPoint, /bundled synthetic example/,
    "the paragraph that introduces the example must still say it is synthetic");
  assert.doesNotMatch(hero, /realized savings|saved \$|per month/i);

  // #1767: the department was the last thing the lead borrowed from AI FinOps,
  // and it arrived as "driving the increase" — a change this page had never
  // described, so a first-time visitor was referred to a fact they were never
  // given. The lead states the question the decision answers instead, and the
  // department stays where the numbers that explain it are.
  const headline = buildStandHeadline();
  const lead = heroLeadOf(html);
  assert.doesNotMatch(lead, /driving the increase|the (?:rise|growth|spike|trend|increase)\b/i,
    "the lead must not refer to a change this page has not described");
  assert.ok(!lead.includes(headline.team.name),
    `the lead must not name ${headline.team.name} before the takeaway explains it`);
  for (const figure of ["$51,254", "$154,500"]) {
    assert.ok(headline.recoverable.basis.includes(figure),
      `the hero repeats ${figure}, which the composed headline no longer states`);
  }
  for (const figure of ["$7,430", "$5,200 / month", "High · 760-query scored sample"]) {
    assert.ok(finops.includes(figure), `AI FinOps must still publish ${figure}`);
  }
});

test("the home page names every nav destination and says what each one does", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const document = parseHtml(html);
  const guide = document.querySelector(".site-guide");
  assert.ok(guide, "the home page must carry the destination list");

  // The list reads near the hero, not at the foot of the page.
  assert.ok(
    html.indexOf('class="site-guide"') < html.indexOf('class="product-story"'),
    "the destination list must sit above the decision-to-release story",
  );

  // Every destination is still here, named and linked exactly as the nav names
  // and links it. The list is grouped now rather than flat, so a destination is
  // found by its href instead of by its position — but the count still has to
  // match, so a regrouping cannot quietly drop one.
  const entries = [...guide.querySelectorAll("li")];
  assert.equal(entries.length, SITE_NAV.length - 1);
  for (const { href, label } of SITE_NAV.filter((link) => link.label !== "Home")) {
    const matches = entries.filter((entry) => entry.querySelector("a").getAttribute("href") === href);
    assert.equal(matches.length, 1, `"${label}" must appear exactly once, linking to ${href}`);
    const link = matches[0].querySelector("a");
    // One name per destination: the list calls it exactly what the nav calls it.
    assert.equal(link.textContent, label, `the ${href} entry must be named "${label}"`);

    const sentence = matches[0].textContent.slice(label.length).trim();
    assert.ok(sentence.length > 0, `"${label}" needs a sentence`);
    assert.ok(
      sentence.split(/\s+/).length <= 20,
      `"${label}" runs to ${sentence.split(/\s+/).length} words`,
    );
    assert.doesNotMatch(sentence, /powerful|seamless|unlock|leverage/i, `"${label}" uses filler`);
  }

  // The section says what Shiplog is before it says where anything is, in one
  // sentence that names the product rather than reciting the list below it.
  const opener = textOf(guide.querySelector(".site-guide-intro"));
  assert.ok(opener, "the section must open by saying what Shiplog does");
  assert.ok(opener.split(/\s+/).length <= 25, `the opening sentence runs to ${opener.split(/\s+/).length} words`);
  assert.match(opener, /^Shiplog /, "the opening sentence must name the product first");
  for (const { label } of SITE_NAV) {
    assert.ok(!opener.includes(label), `the opening sentence enumerates ${label} instead of saying what Shiplog does`);
  }

  // Three groups, each under a real heading one level below the section's own:
  // the product itself, the tools that merely run in the same browser, then the
  // surfaces furnished with invented data. The nav files the first two families
  // together under one name, which is true of both and tells a buyer nothing
  // about what "getting Shiplog" would get them — so the directory draws the
  // product boundary the nav does not (#2239). The demonstrations are the one
  // family the nav does name on its own terms, and this heading is that name
  // character for character rather than a second wording for the same thing.
  const headings = [...guide.querySelectorAll("h3")];
  assert.deepEqual(headings.map(textOf), ["The Shiplog product", "Browser tools", "Demos"],
    "the destinations must be split into product, browser tools, and demonstrations, in that order");
  assert.equal(textOf(headings[2]), "Demos",
    "the demonstration group must keep the nav's name for that family, word for word");
  // The product group answers "what would I be buying" without a click, and the
  // tools group says it is neither part of that product nor required by it.
  const boundary = textOf(guide);
  assert.match(boundary, /These two pages are Shiplog itself/,
    "the product group must say which pages are the product");
  assert.match(boundary, /Asking Wawalu about getting Shiplog means asking for these\./,
    "the product group must connect the log to the one way a team gets it");
  assert.match(boundary, /neither is part of Shiplog: you can keep a decision and release log without them/,
    "the browser tools must say they are separate from the product and not required");
  assert.match(boundary, /They are demonstrations, not features of Shiplog\./,
    "the demonstration group must say these are not product capabilities");
  // The directory distinguishes invented content from visitor-published work,
  // and the two publishing surfaces state what a visitor can add.
  const guideText = textOf(guide);
  assert.match(guideText, /posts and images already published on Social and People are invented sample content/i,
    "the demonstration group must identify which existing content is invented");
  // Both halves, or the group is a half-truth a visitor acts on: what is here
  // already was invented, what they publish is not (#2154).
  assert.match(guideText, /A post you publish on Social is real: anyone who visits Shiplog can read it\./,
    "the demonstration group must say a visitor's own post is real and public");
  assert.doesNotMatch(guideText, /not tools for your data/i);

  const entrySentence = (href) => {
    const entry = entries.find((item) => item.querySelector("a").getAttribute("href") === href);
    return entry.textContent.slice(entry.querySelector("a").textContent.length).trim();
  };
  assert.equal(entrySentence("/social.html"),
    "Read posts and images, or publish your own post under a display name.");
  assert.equal(entrySentence("/paint/"),
    "Create and export your own image, then publish it in a Social post under a display name.");

  const lists = [...guide.querySelectorAll("ul")].map((list) =>
    [...list.querySelectorAll("li")].map((entry) => entry.querySelector("a").getAttribute("href")));
  assert.equal(lists.length, 3, "each group needs its own list");
  // Every destination keeps the href it had before the regrouping; only which
  // group it sits in changed.
  assert.deepEqual([...lists[0]].sort(), ["/", "/releases.html"]);
  assert.deepEqual([...lists[1]].sort(), ["/coach.html", "/evolution.html"]);
  assert.deepEqual([...lists[2]].sort(), ["/agents.html", "/paint/", "/profile.html", "/social.html"]);

  // Reading order, in the source and on the screen: the tools group is first in
  // the markup, and nothing in the stylesheet may move it after the demos.
  const section = html.slice(html.indexOf('<section class="site-guide"'), html.indexOf('<section class="coach-entry"'));
  for (const demo of ["/social.html", "/profile.html", "/paint/"]) {
    assert.ok(
      section.indexOf('"/evolution.html"') < section.indexOf(`"${demo}"`),
      `AI FinOps must be listed before ${demo}`,
    );
  }
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  for (const rule of css.split("\n").filter((line) => line.startsWith(".") && line.includes(".site-guide"))) {
    assert.doesNotMatch(rule, /[;{\s]order:|float:|position:\s*absolute/, `a .site-guide rule can reorder the groups: ${rule}`);
  }

  // The hero may not claim a count it does not then list.
  const hero = html.slice(html.indexOf('<section class="hero"'), html.indexOf('class="site-guide"'));
  assert.doesNotMatch(hero, /Shiplog does (one|two|three|four|five|six|seven|\d+) things?/i);
});

test("no developer note leaks into the copy a visitor reads", async () => {
  // Every shipped page, not a hand-kept list: the note that leaked onto the
  // Agent observatory was written long after the two pages this guard first
  // covered, so a new page has to inherit the rule rather than opt into it.
  const entries = await readdir(new URL("../src/", import.meta.url), {
    withFileTypes: true,
    recursive: true,
  });
  const pages = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".html"));
  assert.ok(pages.length > 2, "the page sweep found no pages to check");

  for (const page of pages) {
    const path = resolve(page.parentPath, page.name);
    // Named by route-relative path so a failure on /paint/ is not read as one
    // on the home page.
    const file = relative(fileURLToPath(new URL("../src/", import.meta.url)), path);
    const html = await readFile(path, "utf8");

    // A raw tag inside a comment ends it early in the browser and paints the
    // rest of the note, plus its closing marker, as body text. Keep notes plain.
    for (const [comment] of html.matchAll(/<!--[\s\S]*?-->/g)) {
      const body = comment.slice(4, -3);
      assert.doesNotMatch(
        body,
        /<\/?[a-zA-Z]/,
        `${file} has tag markup inside a comment: ${comment.slice(0, 70)}…`,
      );
      // A double hyphen inside the body is the other way these notes have
      // leaked: it reads as the start of a closing marker. Use an em dash.
      assert.doesNotMatch(
        body,
        /--/,
        `${file} has a double hyphen inside a comment: ${comment.slice(0, 70)}…`,
      );
    }
    assert.equal(
      (html.match(/<!--/g) ?? []).length,
      (html.match(/-->/g) ?? []).length,
      `${file} has an unbalanced comment`,
    );
    const text = parseHtml(html).body.textContent;
    assert.doesNotMatch(text, /-->/, `${file} paints a comment marker`);
    // The notes themselves, by their own words: a visitor may never read an
    // instruction written for whoever edits a page, or a source path.
    assert.doesNotMatch(text, /src\/[a-z-]+\.html/, `${file} paints a source path`);
    assert.doesNotMatch(text, /They are literals on both pages/, `${file} paints an editing note`);
    assert.doesNotMatch(text, /was deliberately removed because/, `${file} paints an editing note`);
  }
});

test("the pages a visitor reads spell in American English", async () => {
  // One spelling convention across the product (issue 3051). The text a reader
  // meets, plus the attributes a screen reader or tooltip reads aloud.
  const BRITISH = /labelled|summarised|organisation|behaviour|analyse|colour|favour/gi;
  for (const page of ["index", "releases", "social", "profile", "post", "coach"]) {
    const html = await readFile(new URL(`../src/${page}.html`, import.meta.url), "utf8");
    const attributes = [...html.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]*)"/g)]
      .map((match) => match[1]);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
    const text = [parseHtml(html).body.textContent, title, ...attributes].join("\n");
    assert.deepEqual(text.match(BRITISH) ?? [], [], `${page}.html paints a British spelling`);
  }
});

// An ampersand, letters, a semicolon: the shape of an HTML entity reference
// that reached a reader as characters instead of being read as punctuation.
const ENTITY_IN_TEXT = /&[A-Za-z][A-Za-z0-9]*;/g;

test("no page paints an HTML entity reference at a reader", async (t) => {
  // Asserted on the artifact a host would serve, and on its text rather than on
  // its markup: an entity reference in the source is how the source spells a
  // character, and the harness resolves the ones a browser resolves. What this
  // catches is the residue — a reference the source wrote that nothing resolves,
  // so the reader is shown "rsquo" where an apostrophe belongs. The Prompt coach
  // shipped three of those (issue 1518) while every other page wrote the real
  // character, which is why this guard sweeps the whole artifact rather than
  // that one page.
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-entity-text-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  const pages = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".html"));
  assert.ok(pages.length > 2, "the page sweep found no pages to check");

  for (const page of pages) {
    const path = resolve(page.parentPath, page.name);
    // Named by route-relative path so a failure on /paint/ is not read as one
    // on the home page.
    const file = relative(directory, path);
    const text = parseHtml(await readFile(path, "utf8")).body.textContent;
    for (const match of text.matchAll(ENTITY_IN_TEXT)) {
      // Quoted with the words either side of it, so the next reader can find the
      // string in the source on one search rather than on a guess.
      const around = text.slice(Math.max(0, match.index - 60), match.index + 60).replace(/\s+/g, " ").trim();
      assert.fail(`${file} paints the entity reference ${match[0]} at a reader: …${around}…`);
    }
  }
});

test("the core demo call to action is reachable by Tab alone and opens on Enter", async () => {
  const document = parseHtml(await readFile(new URL("../src/index.html", import.meta.url), "utf8"));
  const primary = document.querySelector('#core-demo-link');

  // From the top of the page, with nothing but Tab: the skip link, the brand,
  // the nav, and then the hero's own call to action. Leading a page with a
  // surface means reaching its control early in the natural order, not putting
  // it somewhere only a pointer finds.
  let reached = null;
  for (let press = 0; press < 20 && reached !== primary; press += 1) reached = pressTab(document);
  assert.equal(reached, primary, "the core demo link must sit in the natural tab order");
  pressEnter(document);
  assert.deepEqual(document.navigations, ["#decision-form-title"]);
});

test("security headers ship with the site", async () => {
  const headers = await readFile(new URL("../src/_headers", import.meta.url), "utf8");
  assert.match(headers, /Content-Security-Policy:.*script-src 'self'/);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /connect-src 'self' https:\/\/api\.github\.com/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
});

test("the built artifact carries the AI FinOps connection policy", async (t) => {
  // Asserted on the artifact a host would serve, not on src/: a policy that
  // exists in the repository and not in dist/ protects nobody. The build copies
  // src/ into the artifact, so this is the same file that reaches the edge —
  // and `npm run verify:build` makes the same assertion against the real dist/.
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-policy-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);
  await createManifest(directory);
  await verifyArtifact(directory);

  const rule = headerRule(await readFile(resolve(directory, "_headers"), "utf8"), "/evolution.html");
  assert.ok(rule, "the artifact declares no header rule for the AI FinOps page");
  const policy = rule["Content-Security-Policy"];
  assert.match(policy, /(^|; )default-src 'self'(;|$)/);
  // The outbound boundary. 'self' rather than 'none' because the page boots by
  // fetching its own bundled fixtures; every cross-origin destination is still
  // refused, and tests/finops-import-egress.test.js is what proves the import
  // path opens no connection at all.
  assert.match(policy, /(^|; )connect-src 'self'(;|$)/,
    "the page must not be allowed to reach any origin but its own");
  assert.match(policy, /(^|; )form-action 'none'(;|$)/);
  assert.match(policy, /(^|; )frame-ancestors 'none'(;|$)/);
  assert.ok(!/connect-src[^;]*(https?:|\*)/.test(policy),
    `a remote destination was added to connect-src: ${policy}`);
});

test("artifact verification rejects a build whose FinOps connection policy went missing", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-policy-removal-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const headers = await readFile(resolve(directory, "_headers"), "utf8");
  await writeFile(resolve(directory, "_headers"),
    headers.replace("connect-src 'self';", "connect-src https://telemetry.example;"));
  await createManifest(directory);
  await assert.rejects(verifyArtifact(directory), /connect-src 'self'/);
});

test("build manifest is reproducible and detects artifact mutation", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const first = await createManifest(directory);
  const firstBytes = await readFile(resolve(directory, "build-manifest.json"), "utf8");
  const second = await createManifest(directory);
  assert.deepEqual(second, first);
  assert.equal(await readFile(resolve(directory, "build-manifest.json"), "utf8"), firstBytes);
  await verifyArtifact(directory);

  await writeFile(resolve(directory, "social.js"), "tampered\n");
  await assert.rejects(verifyArtifact(directory), /does not match build manifest/);
});

test("artifact verification rejects an executive page without its panel status module", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-executive-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "panel-status-view.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: panel-status-view\.js/,
  );
});

test("artifact verification rejects an imported briefing without its peer benchmark module", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-peer-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "imported-peer-benchmark.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: imported-peer-benchmark\.js/,
  );
});

test("artifact verification rejects AI FinOps without a department drill-down view", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-department-view-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "department-fix-pack-view.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: department-fix-pack-view\.js/,
  );
});

test("artifact verification rejects AI FinOps without its workspace navigation", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-finops-nav-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "finops-workspace-nav.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: finops-workspace-nav\.js/,
  );
});

test("artifact verification rejects a partial organizational-artifact reader", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-org-query-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "org-query-aggregate.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: org-query-aggregate\.js/,
  );
});

test("artifact verification rejects a rail door whose destination the artifact lost", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-dead-door-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // The failure this deletes: a door that survives an edit its destination did
  // not. Nothing in the markup, the manifest, or the import graph notices — the
  // anchor parses, styles, and takes focus — so the first report is a reader
  // pressing "Monthly review" on the deployed page and going nowhere.
  const page = resolve(directory, "evolution.html");
  const html = await readFile(page, "utf8");
  await writeFile(page, html.replace(
    /<section class="monthly-review-projection" id="monthly-review-projection"/,
    '<section class="monthly-review-projection" id="monthly-review-projection-renamed"',
  ));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /the "monthly-review" door points at #monthly-review-projection/,
  );
});

test("artifact verification rejects a monthly review that can never reach a decision", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-inert-review-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // A destination that only ever refuses passes the empty-state probe and every
  // other assertion on this artifact while being permanently inert. Stub the
  // projector into always returning null — the shape a narrowing change to the
  // retained-period contract would produce — and the build has to fail.
  const workspace = resolve(directory, "finops-workspace.js");
  const source = await readFile(workspace, "utf8");
  await writeFile(workspace, `${source.replace(
    "export function projectRetainedPeriod(", "function shadowedProjectRetainedPeriod(",
  )}\nexport function projectRetainedPeriod() { return null; }\n`);
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /retained months cannot reach a monthly decision/,
  );
});

test("artifact verification rejects an AI FinOps entry that stops joining its monthly review", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-review-wiring-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const entry = resolve(directory, "evolution-page.js");
  await writeFile(entry, (await readFile(entry, "utf8"))
    .replaceAll("readRetainedPeriodInputs", "readNothingAtAll"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /no longer joins readRetainedPeriodInputs into its monthly review/,
  );
});

test("artifact verification rejects a module the artifact imports but does not carry", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-import-closure-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // Deliberately a module the hand-maintained required list never named. The
  // executive briefing entry imports it, so dropping it is a rejected entry
  // module: the page keeps its static "Reading…" panel and aria-busy="true" for
  // good, with the manifest and every required-asset assertion still green.
  // Closing the import graph is what turns that into a failed build.
  await (await import("node:fs/promises")).rm(resolve(directory, "finops-contact.js"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /artifact references files it does not carry:.*finops-contact\.js/s,
  );
});

test("artifact verification rejects a stylesheet a shipped page links but the artifact omits", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-linked-asset-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "styles.css"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /artifact references files it does not carry:.*styles\.css/s,
  );
});

test("artifact verification probes the executive FinOps contract and canonical fixture together", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-finops-briefing-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const fixturePath = resolve(directory, "executive-finops-briefing-fixture.json");
  const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
  fixture.briefing.recoverable.valueMinor += 1;
  await writeFile(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /executive FinOps fixture does not match its artifact contract/,
  );
});

test("artifact verification rejects a canonical FinOps decision that drifted from its derivation", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-finops-decision-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // Move the published baseline by one dollar. The contract re-derives that
  // figure from the bundled dataset rather than reading it back, so the artifact
  // check is what stands between a hand-edited decision figure and production.
  const fixturePath = resolve(directory, "finops-decision-fixture.json");
  const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
  fixture.benchmark.baselineUsd += 1;
  await writeFile(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /canonical FinOps decision fixture does not match its artifact contract/,
  );
});

test("artifact verification refuses to ship the FinOps front door without its decision", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-finops-decision-missing-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  await (await import("node:fs/promises")).rm(resolve(directory, "finops-decision-fixture.json"));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /missing required UI asset: finops-decision-fixture\.json/,
  );
});

// The two ways a provider sample can stop being real (#1067). Neither can happen
// by editing the contract's DATA — the sample and the column list are derived from
// one detection entry — so both are broken here the only way they could break in
// life: by editing the serializer that turns that entry into a file. The patched
// module is a staged copy in a temp directory; src/ is never touched.
async function patchReadinessSerializer(directory, from, to) {
  const path = resolve(directory, "provider-readiness-contract.js");
  const source = await readFile(path, "utf8");
  assert.ok(source.includes(from), `the readiness serializer no longer contains: ${from}`);
  await writeFile(path, source.replace(from, to));
  await createManifest(directory);
}

test("artifact verification rejects a provider advertised with no downloadable sample", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-provider-sample-missing-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // One provider's download becomes an empty file. The card still names it, still
  // lists its columns, and still offers the button — which is the whole point:
  // only the artifact check can tell that the button now hands over nothing.
  await patchReadinessSerializer(directory,
    'if (!entry) return "";',
    'if (!entry || entry.id === "openai") return "";');

  await assert.rejects(
    verifyArtifact(directory),
    /provider sample: openai is advertised in the readiness contract but produces no downloadable sample artifact \(wawalu-sample-openai\.csv\)/,
  );
});

test("artifact verification rejects a sample whose columns drifted from the contract", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-provider-sample-columns-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  // Rename the last column of every CSV header, and nothing else: same column
  // count, same row, a file that still parses. A string compare against a
  // remembered header would catch this too — and would also fire on a reordering
  // that changes nothing. This fires because the PARSED set disagrees.
  await patchReadinessSerializer(directory,
    "const header = entry.requiredColumns.map(csvField).join(\",\");",
    "const header = entry.requiredColumns.map((column, index) => csvField("
      + "index === entry.requiredColumns.length - 1 ? `${column}-renamed` : column)).join(\",\");");

  // Bedrock is the first CSV provider in contract order, so it is the one the
  // build names — with both halves of the disagreement in the message.
  await assert.rejects(
    verifyArtifact(directory),
    /provider sample: the bedrock sample \(wawalu-sample-bedrock\.csv\) disagrees with its columns in the readiness contract\. Required and missing: lineItem\/UsageAccountId\. Present and undeclared: lineItem\/UsageAccountId-renamed\./,
  );
});

test("artifact verification rejects AI FinOps first-paint and runtime copy drift", async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), "shiplog-finops-copy-artifact-test-"));
  t.after(async () => (await import("node:fs/promises")).rm(directory, { recursive: true, force: true }));
  await copyDeployableArtifact(directory);

  const pagePath = resolve(directory, "evolution.html");
  const page = await readFile(pagePath, "utf8");
  await writeFile(pagePath, page.replace(
    "Analyze your own export",
    "Analyze provider exports",
  ));
  await createManifest(directory);

  await assert.rejects(
    verifyArtifact(directory),
    /AI FinOps first-paint copy drifted from its runtime contract at #finops-first-run-import/,
  );
});
