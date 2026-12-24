import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, textOf, pressEnter, pressSpace, pressTab, tabSequence } from "./support/browser.js";
import { SEED_DECISIONS, SEED_RELEASES, SAMPLE_DECISION_ID, SAMPLE_RELEASE_ID, REPOSITORY_DECISIONS } from "../src/seed-records.js";
import { initDecisionLog } from "../src/app.js";
import { PILOT_SCORECARD_CRITERIA } from "../src/shiplog-pilot-scorecard.js";

const root = process.env.SHIPLOG_E2E_BUILD_ROOT || "src";
const file = (name) => new URL(`../${root}/${name}`, import.meta.url);

test("homepage presents the promise, demo and proof before evaluation material", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const html = await readFile(file("index.html"), "utf8");
  const markers = ['id="top"', 'id="core-demo-link"',
    'class="hero-boundary"',
    'id="record-history"', 'id="evaluation-path-title"', 'id="decision-form"', 'id="hero-demonstration"',
    'id="repository-last-verified"', 'id="hero-evaluation-kit"',
    'id="evaluation-team-summary"', 'id="shiplog-entry"', 'One recorded decision, and the release that shipped it',
    'id="deployment-status"', 'id="reasoning-kept-title"', 'id="shiplog-evaluation-brief"',
    'id="shiplog-pilot-scorecard"', 'id="additional-capability"'];
  let previous = -1;
  for (const marker of markers) {
    const position = html.indexOf(marker);
    assert.ok(position > previous, `${marker} must follow the previous section`);
    previous = position;
  }
  await initDecisionLog(doc, page.storage, { readHealth: async () => { throw new Error("offline"); } });
  const order = [];
  const visit = (node) => { for (const child of node.children) { order.push(child); visit(child); } };
  visit(doc.getElementById("main-content"));
  const ids = ["home-log-title", "evaluation-path-title", "decision-form", "decision-record-next",
    "home-evaluation-asks", "decision-list", "repository-last-verified", "hero-evaluation-kit", "evaluation-team-summary", "repository-evidence", "featured-decision", "deployment-status", "reasoning-kept-title"];
  for (let i = 1; i < ids.length; i++) {
    const before = order.indexOf(doc.getElementById(ids[i - 1]));
    const after = order.indexOf(doc.getElementById(ids[i]));
    assert.ok(before >= 0 && after > before, `${ids[i]} follows ${ids[i - 1]} after rendering`);
  }
  const headings = order.filter((node) => /^H[1-6]$/.test(node.tagName));
  for (let i = 1; i < headings.length; i++) {
    assert.ok(Number(headings[i].tagName[1]) <= Number(headings[i - 1].tagName[1]) + 1,
      `heading level must not skip at ${headings[i].id}`);
  }
  const hero = doc.getElementById("top");
  assert.deepEqual(hero.querySelectorAll("a").map((a) => a.getAttribute("href")),
    ["#site-footer-form", "#decision-form-title", "/release.html?id=demo-r-1-3-0&example=1", "/releases.html#repository-proof"]);
  assert.deepEqual(doc.getElementById("home-evaluation-asks").querySelectorAll("a").map((a) => a.getAttribute("href")),
    ["#site-footer-form", "?discussion=availability_pricing#site-footer-panel", "#shiplog-pilot-scorecard", "#site-footer-panel"]);

  const sections = doc.getElementById("main-content").children.filter((node) => node.tagName === "SECTION");
  assert.deepEqual(sections.slice(0, 5).map((node) => node.id),
    ["top", "record-history", "shiplog-entry", "shiplog-evaluation-brief", "shiplog-pilot-scorecard"]);
});

test("all five hero actions stay visible and keyboard accessible before repository proof", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const hero = doc.getElementById("top");
  const actionArea = hero.querySelector(".hero-actions");
  const proof = doc.getElementById("repository-last-verified");
  const evaluation = doc.getElementById("hero-evaluation-kit");
  const opening = doc.getElementById("home-reference").childElements;
  assert.equal(opening[0], proof, "proof leads the evidence after the workflow");
  assert.ok(actionArea.closest("#top"));
  assert.equal(opening[opening.indexOf(proof) + 1], evaluation, "evaluation follows proof");
  assert.equal(doc.querySelectorAll("#repository-last-verified").length, 1, "reuse the single proof block");
  // #3379: the hero keeps the three ways into the demo; the two asks follow the form.
  const actions = [...doc.getElementById("top").querySelector(".hero-actions").querySelectorAll("a"),
    ...doc.getElementById("home-evaluation-asks").querySelector(".hero-actions").querySelectorAll("a")];
  assert.deepEqual(actions.map((link) => [textOf(link), link.getAttribute("href")]), [
    ["Record a decision →", "#decision-form-title"],
    ["Explore a complete example release →", "/release.html?id=demo-r-1-3-0&example=1"],
    ["Explore Shiplog’s own public development record →", "/releases.html#repository-proof"],
    ["Request a Shiplog demonstration", "#site-footer-form"],
    ["Ask about availability or pricing", "?discussion=availability_pricing#site-footer-panel"],
  ]);
  const sequence = tabSequence(doc);
  const firstProofLink = doc.getElementById("repository-last-verified").querySelector("a");
  for (const link of actions) {
    assert.ok(sequence.includes(link));
    assert.ok(sequence.indexOf(link) < sequence.indexOf(firstProofLink));
    assert.equal(link.getAttribute("tabindex"), null);
    for (let node = link; node; node = node.parentNode) {
      assert.equal(node.hidden, false);
      assert.notEqual(node.getAttribute("aria-hidden"), "true");
      assert.notEqual(node.tagName, "DETAILS");
    }
    link.focus();
    pressEnter(doc);
    assert.equal(doc.navigations.at(-1), link.getAttribute("href"));
    if (link.getAttribute("href").startsWith("#")) {
      assert.ok(doc.getElementById(link.getAttribute("href").slice(1)), "fragment destination exists");
    }
  }
});

test("scorecard headings stay visible and native instructions toggle with Enter and Space", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const rows = doc.getElementById("shiplog-pilot-scorecard").querySelectorAll("li");
  assert.equal(rows.length, 4);
  rows.forEach((row, index) => {
    const heading = row.querySelector("h3");
    const details = row.querySelector("details");
    const summary = details.querySelector("summary");
    assert.equal(textOf(heading), PILOT_SCORECARD_CRITERIA[index][0]);
    assert.equal(heading.closest("details"), null, "row name stays outside collapsed content");
    // The intro claims every target, result and owner below is blank, so the
    // fields carrying that claim stay in flow. textOf reads through a closed
    // disclosure, so only this structural check can catch them folding away.
    assert.equal(row.querySelector("dl").closest("details"), null, "blank fields stay outside collapsed content");
    assert.equal(details.hasAttribute("open"), false);
    assert.equal(textOf(summary), `Instructions for ${textOf(heading)}`);
    assert.equal(summary.parentNode, details);
    assert.equal(summary.getAttribute("role"), null);
    assert.equal(summary.getAttribute("tabindex"), null);
    assert.equal(summary.getAttribute("aria-expanded"), null, "native expanded state owns semantics");
    assert.equal(details.querySelectorAll("a,button,input,textarea,select,[tabindex]").length, 0,
      "collapsed instructions contain no extra focus targets");
    assert.ok(tabSequence(doc).includes(summary));
    summary.focus();
    for (const activate of [pressEnter, pressSpace]) {
      activate(doc);
      assert.equal(details.hasAttribute("open"), true);
      assert.equal(textOf(details.querySelector("p")), PILOT_SCORECARD_CRITERIA[index][1]);
      activate(doc);
      assert.equal(details.hasAttribute("open"), false);
      assert.equal(doc.activeElement, summary);
    }
  });
});

for (const name of ["releases.html", "coach.html", "social.html", "profile.html", "agents.html"]) {
  test(`${name} still links directly to the visible, focusable relocated brief`, async (t) => {
    const source = await loadPage(file(name));
    t.after(() => source.restore());
    const href = source.document.getElementById("site-footer-assets").getAttribute("href");
    assert.equal(href, "/#shiplog-evaluation-brief");
    const home = await loadPage(file("index.html"), { location: { hash: href.slice(1) } });
    t.after(() => home.restore());
    const target = home.document.getElementById(href.split("#")[1]);
    assert.equal(target.getAttribute("tabindex"), "-1", "native fragment focus without an extra tab stop");
    for (let node = target; node; node = node.parentNode) {
      assert.ok(!node.hidden);
      assert.notEqual(node.tagName, "DETAILS");
    }
    target.focus();
    assert.equal(home.document.activeElement, target);
    assert.ok(!tabSequence(home.document).includes(target));
  });
}

test("evaluation styles retain narrow layouts, wrapping, touch targets and focus outlines", async () => {
  const css = await readFile(file("shiplog-pilot-scorecard.css"), "utf8");
  assert.match(css, /@media\(max-width:520px\).*grid-template-columns:1fr/);
  assert.match(css, /\.pilot-scorecard-criteria summary \{[^}]*min-height:44px/);
  assert.match(css, /summary:focus-visible,[\s\S]*?outline:3px solid var\(--focus-ring\)/);
  assert.match(css, /#shiplog-evaluation-brief \{ overflow-wrap:anywhere/);
  assert.match(css, /#shiplog-pilot-scorecard \{ overflow-wrap:anywhere/);
  assert.match(css, /#shiplog-pilot-scorecard \.share-button \{[^}]*max-width:100%;[^}]*min-height:44px;[^}]*white-space:normal/);
});

test("hero focuses the form heading with pointer and native Enter activation", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const hero = doc.getElementById("core-demo-link");
  const heading = doc.getElementById(hero.getAttribute("href").slice(1));
  assert.equal(heading.tagName, "H2");
  assert.equal(heading.getAttribute("tabindex"), "-1");
  assert.equal(hero.tagName, "A");
  await initDecisionLog(doc, page.storage);
  const workspace = doc.getElementById("record-history");
  assert.equal(workspace.getAttribute("aria-labelledby"), "record-history-title");
  for (let node = heading; node; node = node.parentNode) {
    assert.equal(node.hidden, false);
    assert.notEqual(node.tagName, "DETAILS");
  }
  for (const activate of [() => pressEnter(doc), () => hero.click()]) {
    hero.focus();
    activate();
    assert.equal(doc.activeElement, heading);
    pressTab(doc);
    assert.equal(doc.activeElement.id, "title");
    pressTab(doc);
    assert.equal(doc.activeElement.id, "context");
    pressTab(doc, { shift: true });
    assert.equal(doc.activeElement.id, "title");
  }
  hero.focus();
  pressSpace(doc);
  assert.equal(doc.activeElement.id, hero.id, "Space retains native link behavior");
  const sequence = tabSequence(doc);
  assert.ok(!sequence.includes(heading), "the heading adds no extra tab stop");
  for (const node of doc.querySelectorAll("[tabindex]")) {
    assert.ok(Number(node.getAttribute("tabindex")) <= 0, "no positive tabindex overrides DOM order");
  }
  const controls = workspace.querySelectorAll("input,textarea,select,button,a,summary");
  const stops = sequence.filter((node) => controls.includes(node));
  assert.ok(stops.length > 10, "recording and browsing controls remain reachable");
  const briefCopy = sequence.indexOf(doc.getElementById("copy-shiplog-evaluation-brief"));
  for (const control of stops) assert.ok(sequence.indexOf(control) < briefCopy);
  for (const id of ["export-shiplog", "export-shiplog-scope", "import-shiplog-file"]) {
    const control = doc.getElementById(id);
    assert.ok(controls.includes(control), `${id} travels with the workspace`);
    assert.ok(sequence.includes(control), `${id} remains keyboard reachable`);
  }
  assert.ok(workspace.querySelector("#sample-release-list"), "linked release experience travels too");
  const css = await readFile(file("styles.css"), "utf8");
  assert.match(css, /input:focus-visible,[^}]*outline:3px solid var\(--focus-ring\)/);
  const landing = await readFile(file("landing-decision.css"), "utf8");
  assert.match(landing, /#decision-form-title \{ scroll-margin-top:24px/);
  assert.match(landing, /#decision-form-title:focus \{ outline:3px solid var\(--focus-ring\)/);
});


test("featured proof exposes the seed reasoning and full record without interaction", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const proof = doc.getElementById("featured-decision");
  const decision = SEED_DECISIONS.find((record) => record.id === SAMPLE_DECISION_ID);
  const release = SEED_RELEASES.find((record) => record.id === SAMPLE_RELEASE_ID);
  assert.equal(proof.tagName, "ARTICLE");
  assert.equal(doc.getElementById(proof.getAttribute("aria-labelledby")).tagName, "H3");
  const fields = new Map(proof.querySelectorAll("dl").flatMap((dl) => dl.querySelectorAll("div"))
    .map((row) => [textOf(row.querySelector("dt")), textOf(row.querySelector("dd"))]));
  assert.equal(fields.get("Decision"), `${decision.title} · Accepted`);
  assert.equal(fields.get("Context"), decision.context);
  assert.equal(fields.get("Considered alternatives"), decision.alternatives);
  assert.equal(fields.get("Shipped in"), `Release ${release.version} · ${release.title} · Completed`);
  assert.ok(release.decisionIds.includes(decision.id));
  const disclosure = proof.querySelector(".hero-proof-boundary");
  assert.match(textOf(disclosure), /Example records These invented records demonstrate Shiplog. They use no customer or production data./);
  assert.ok(proof.children.indexOf(disclosure) < proof.children.indexOf(proof.querySelector("dl")));
  const link = proof.querySelector("a");
  assert.equal(textOf(link), `Inspect the full decision record: ${decision.title}`);
  assert.equal(link.getAttribute("href"), `/decision.html?id=${decision.id}`);
  assert.ok(tabSequence(doc).includes(link));
  link.focus();
  pressEnter(doc);
  assert.deepEqual(doc.navigations, [link.getAttribute("href")]);
  for (const element of [proof, disclosure, link, ...proof.querySelectorAll("dd")]) {
    for (let node = element; node; node = node.parentNode) {
      assert.equal(node.hidden, false);
      assert.notEqual(node.getAttribute("aria-hidden"), "true");
      assert.notEqual(node.tagName, "DETAILS");
    }
  }
});

test("featured proof uses fluid wrapping and the shared visible link focus treatment", async () => {
  const css = await readFile(file("landing-decision.css"), "utf8");
  assert.match(css, /#featured-decision \{ overflow-wrap:anywhere/);
  assert.match(css, /minmax\(min\(150px,100%\),1fr\)/);
  assert.match(css, /\.featured-decision-reasoning \{ display:grid; gap:14px/);
  const shared = await readFile(file("styles.css"), "utf8");
  assert.match(shared, /a:focus-visible \{ outline:3px solid var\(--focus-ring\)/);
});

test("homepage workflow uses one column at every width and existing responsive fields", async () => {
  const page = await loadPage(file("index.html"));
  try {
    assert.ok(page.document.getElementById("record-history").querySelector(".workspace").classList.contains("workspace-single"));
    assert.equal(page.document.getElementById("evaluation-path-steps").querySelectorAll("li").length, 4);
    const css = await readFile(file("styles.css"), "utf8");
    assert.match(css, /\.workspace-single \{ grid-template-columns:1fr/);
    assert.match(css, /#record-history \.form-panel \{ position:static/);
    assert.match(css, /@media\(max-width:520px\)[^\n]*form\{grid-template-columns:1fr\}/);
    assert.match(css, /\.hero-actions\s*\{[^}]*flex-wrap:wrap/);
  } finally { page.restore(); }
});

 test("hero demonstration retains wrapping, touch size and visible focus", async () => {
  const css = await readFile(file("styles.css"), "utf8");
  assert.match(css, /\.hero-actions \{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.button-link \{[^}]*min-height:48px/);
  const landing = await readFile(file("landing-decision.css"), "utf8");
  assert.match(landing, /#hero-demonstration \{[^}]*max-width:100%;[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/);
  assert.match(css, /a:focus-visible \{ outline:3px solid var\(--focus-ring\)/);});

test("evaluation kit previews the canonical blank criteria without interaction", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const kit = doc.getElementById("hero-evaluation-kit");
  assert.equal(kit.tagName, "SECTION");
  assert.equal(doc.getElementById(kit.getAttribute("aria-labelledby")).tagName, "H2");
  // The criteria list only: the evaluation summary's link list sits in the kit too (#3368).
  const rows = kit.querySelector("ol").querySelectorAll("li");
  assert.deepEqual(rows.map((row) => textOf(row.querySelector("h3"))),
    PILOT_SCORECARD_CRITERIA.map(([name]) => name));
  const descriptions = [
    "Time how long your team takes to find a release’s linked decision, its context, and the alternatives considered.",
    "Count sampled decisions with context, alternatives, owner, and status, and releases with expected decision links. Record counts and sample sizes.",
    "Use “Export history” to download every record, and have a teammate load the file with “Import history” in their own browser. Count unanswered questions about why the work shipped and who owns it.",
    "Compare browser-local storage, retention controls, and export behavior with your team’s requirements. Record what you checked and any gaps.",
  ];
  assert.deepEqual(rows.map((row) => textOf(row.querySelector("p"))), descriptions);
  const disclaimer = kit.querySelector(".evaluation-framework");
  assert.equal(textOf(disclaimer), "Blank evaluation framework. These criteria are not customer results, benchmarks, guarantees, or promised outcomes. Your team sets its own targets and records its own observations during a pilot.");
  assert.ok(kit.children.indexOf(disclaimer) < kit.children.indexOf(kit.querySelector("ol")));
  for (const element of [disclaimer, ...rows]) {
    for (let node = element; node; node = node.parentNode) {
      assert.equal(node.hidden, false);
      assert.notEqual(node.getAttribute("aria-hidden"), "true");
      assert.notEqual(node.tagName, "DETAILS");
    }
  }
  const artifact = await readFile(file("shiplog-evaluation-brief.txt"), "utf8");
  for (const [index, [name]] of PILOT_SCORECARD_CRITERIA.entries()) {
    assert.ok(artifact.includes(`${index + 1}. ${name}\n`));
  }
  const link = kit.querySelector("a");
  assert.equal(textOf(link), "Evaluation brief and blank pilot scorecard");
  assert.equal(link.getAttribute("href"), "#shiplog-evaluation-brief");
  assert.ok(tabSequence(doc).includes(link));
  link.focus();
  pressEnter(doc);
  assert.deepEqual(doc.navigations, ["#shiplog-evaluation-brief"]);
  const destination = doc.getElementById("shiplog-evaluation-brief");
  assert.equal(destination.getAttribute("tabindex"), "-1");
  destination.focus();
  assert.equal(doc.activeElement, destination);
  for (const id of ["copy-shiplog-evaluation-brief", "download-shiplog-evaluation-brief", "copy-pilot-scorecard"]) {
    assert.ok(tabSequence(doc).includes(doc.getElementById(id)));
  }
});

test("evaluation preview wraps in two columns with a single column on mobile", async () => {
  const css = await readFile(file("landing-decision.css"), "utf8");
  assert.match(css, /#hero-evaluation-kit \{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.evaluation-preview \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:520px\) \{ \.evaluation-preview \{ grid-template-columns:1fr/);
  assert.match(css, /#hero-evaluation-kit \.story-link \{[^}]*min-height:44px;[^}]*white-space:normal/);
  const shared = await readFile(file("styles.css"), "utf8");
  assert.match(shared, /a:focus-visible \{ outline:3px solid var\(--focus-ring\)/);
});


test("repository proof links its decision source and release evidence separately", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const proof = doc.getElementById("repository-last-verified");
  const links = proof.querySelectorAll("a");
  assert.deepEqual(links.map((link) => [textOf(link), link.getAttribute("href")]), [
    ["Mark every record row with whose record it is", "/decision.html?id=shiplog-pr-2547"],
    ["pull request #2547 on GitHub", "https://github.com/AndrewLikesTea/wawalu-agent-lab/pull/2547"],
    ["Open the build stamp for 28b2398ff49c on GitHub", "https://github.com/AndrewLikesTea/wawalu-agent-lab/blob/a1dc0a2dd45b24f8c114dfabed2a31f095f75557/src/build-stamp.js"],
    // #3230: one new stop, the decision's full record, after the build stamp.
    ["Open the full record of this decision", "/decision.html?id=shiplog-pr-2547"],
  ]);
  assert.equal(links[0].parentNode, links[1].parentNode, "PR source sits beside the decision claim");
  assert.notEqual(links[1].parentNode, links[2].parentNode, "release evidence has its own paragraph");
  assert.match(textOf(proof), /It comes from Shiplog's own public development history: not a customer outcome or testimonial, not data from any team using Shiplog, and not a claim about what runs today\./);
  for (const link of links) {
    assert.equal(link.getAttribute("aria-label"), null, "visible text supplies the accessible name");
    assert.equal(link.getAttribute("aria-labelledby"), null);
    assert.ok(tabSequence(doc).includes(link));
    link.focus();
    pressEnter(doc);
    for (let node = link; node; node = node.parentNode) {
      assert.equal(node.hidden, false);
      assert.notEqual(node.getAttribute("aria-hidden"), "true");
    }
  }
  assert.deepEqual(doc.navigations, links.map((link) => link.getAttribute("href")));
  const css = await readFile(file("styles.css"), "utf8");
  assert.match(css, /\.release-followup-lead \{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /a:focus-visible \{ outline:3px solid var\(--focus-ring\)/);
});

// #3230: the band says why the decision shipped, in the record's own words.
const NO_ALTERNATIVES = "No alternatives recorded";
// What a labelled excerpt must show: the recorded text, or the fallback when nothing was recorded.
const expectedExcerpt = (recorded, fallback) => String(recorded ?? "").trim() || fallback;
// An excerpt is the whole text or a word-boundary prefix ending in an ellipsis; never a rewording.
function isExcerptOf(shown, full) {
  if (shown === full) return true;
  if (!shown.endsWith("…")) return false;
  const prefix = shown.slice(0, -1).trimEnd();
  return prefix.length > 0 && full.startsWith(prefix) && /\s/.test(full[prefix.length] ?? "");
}

test("an excerpt with no alternatives recorded keeps its label and says so", () => {
  const fixture = { ...REPOSITORY_DECISIONS.at(-1), alternatives: "" };
  assert.equal(expectedExcerpt(fixture.alternatives, NO_ALTERNATIVES), NO_ALTERNATIVES);
  assert.equal(expectedExcerpt("   ", NO_ALTERNATIVES), NO_ALTERNATIVES);
  assert.equal(expectedExcerpt(undefined, NO_ALTERNATIVES), NO_ALTERNATIVES);
  assert.equal(isExcerptOf("A stored field…", "A stored field on the decision"), true);
  assert.equal(isExcerptOf("A stored fi…", "A stored field on the decision"), false, "cut mid-word");
  assert.equal(isExcerptOf("A kept field…", "A stored field on the decision"), false, "reworded");
});

test("repository proof quotes the decision's why and alternatives from its record", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(() => page.restore());
  const doc = page.document;
  const proof = doc.getElementById("repository-last-verified");
  const decision = REPOSITORY_DECISIONS.find(({ id }) => id === "shiplog-pr-2547");
  assert.ok(decision, "the band's decision is in the repository-backed records");
  const excerpts = doc.getElementById("repository-decision-excerpts");
  assert.equal(excerpts.tagName, "DL");
  assert.ok(excerpts.parentNode === proof, "the excerpts sit inside the band");
  const terms = excerpts.querySelectorAll("dt");
  const details = excerpts.querySelectorAll("dd");
  assert.deepEqual(terms.map((term) => textOf(term)), ["Why", "Alternatives considered"]);
  assert.equal(details.length, 2);
  assert.ok(isExcerptOf(textOf(details[0]), expectedExcerpt(decision.context, "No context recorded")), "Why is the record's context");
  assert.ok(isExcerptOf(textOf(details[1]), expectedExcerpt(decision.alternatives, NO_ALTERNATIVES)), "Alternatives is the record's alternatives");
  assert.equal(excerpts.querySelectorAll("a").length + excerpts.querySelectorAll("button").length, 0, "excerpts add no tab stop");

  // The existing claim, source, build, date and caveat are unchanged.
  const text = textOf(proof);
  assert.ok(text.includes(decision.title));
  assert.ok(text.includes(`pull request #${decision.repository.pullRequest} on GitHub`));
  assert.ok(text.includes("28b2398ff49c"));
  assert.equal(proof.querySelectorAll("time").length, 1);
  assert.equal(proof.querySelector("time").getAttribute("datetime"), "2026-09-25T09:08:40.330Z");
  assert.ok(text.includes("not a customer outcome or testimonial"));

  // One link to the full record, after every other link in the band, opening the record page.
  const record = doc.getElementById("repository-decision-record");
  const links = proof.querySelectorAll("a");
  assert.ok(links.at(-1) === record, "the full-record link is the band's last link");
  assert.equal(record.getAttribute("href"), `/decision.html?id=${decision.id}`);
  assert.equal(proof.querySelectorAll("details").length, 0);
  assert.ok(tabSequence(doc).includes(record));
  record.focus();
  pressEnter(doc);
  assert.deepEqual(doc.navigations, [`/decision.html?id=${decision.id}`]);
});

test("Home explains the pilot beside the follow-up actions and links its existing paths", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(page.restore);
  const doc = page.document;
  const explanation = doc.getElementById("hero-pilot-evaluation");
  const asks = doc.getElementById("home-evaluation-asks");
  const children = asks.childElements;
  assert.ok(children[children.indexOf(asks.querySelector(".hero-actions")) + 1] === explanation);
  const paragraphs = explanation.querySelectorAll("p");
  assert.equal(textOf(paragraphs[0]), "A Shiplog pilot evaluates this workflow: record a decision, link it to a release, then review or export the resulting history. This build stores records in your browser and transfers them by file.");
  assert.equal(textOf(paragraphs[1]), "Check whether decision context is complete enough to explain the choice, and whether reviewers can trace a release back to its decisions. Record your observations in the Blank pilot scorecard. To ask about a pilot, Discuss a Shiplog pilot.");
  for (const [id, label, destination] of [
    ["hero-pilot-scorecard", "Blank pilot scorecard", "#shiplog-pilot-scorecard"],
    ["hero-pilot-follow-up", "Discuss a Shiplog pilot", "#site-footer-panel"],
  ]) {
    const link = doc.getElementById(id);
    assert.ok(link.closest("#hero-pilot-evaluation") === explanation);
    assert.equal(textOf(link), label);
    assert.equal(link.getAttribute("href"), destination);
    assert.ok(doc.getElementById(destination.slice(1)));
    assert.ok(tabSequence(doc).includes(link));
    for (let node = link; node; node = node.parentNode) {
      assert.equal(node.hidden, false);
      assert.notEqual(node.tagName, "DETAILS");
    }
    link.click();
    assert.equal(doc.navigations.at(-1), destination, "native links work without scripts");
  }
});

// #3379: the hands-on demo comes straight after the hero; every sales ask waits
// until the demo steps and the decision form are behind the reader.
test("Home reaches the four-step demo and its form before any sales ask", async (t) => {
  const page = await loadPage(file("index.html"));
  t.after(page.restore);
  const doc = page.document;
  const order = [];
  const visit = (node) => {
    for (const child of node.children ?? []) {
      if (typeof child.getAttribute !== "function") continue;
      order.push(child);
      visit(child);
    }
  };
  visit(doc.getElementById("main-content"));
  const at = (id) => order.indexOf(doc.getElementById(id));
  const steps = at("evaluation-path-title") - 1;
  assert.equal(order[steps].getAttribute("class"), "evaluation-path");

  // (a) Only the form panel's own heading and its wrappers stand between the
  // hero's last element and the demo steps block.
  const hero = at("top");
  const heroEnd = order.findIndex((node, i) => i > hero && !node.closest("#top"));
  assert.equal(heroEnd, at("record-history"));
  assert.deepEqual(order.slice(heroEnd, steps).map((node) => node.getAttribute("id") || node.getAttribute("class")),
    ["record-history", "workspace workspace-single", "form-panel", "section-heading", "decision-form-title"]);

  // (b) No pilot, pricing or scorecard copy and no demonstration ask above it.
  for (const node of order.slice(0, steps)) {
    if (node.tagName !== "P" && node.tagName !== "A") continue;
    assert.doesNotMatch(textOf(node), /pilot|pricing|scorecard|Request a Shiplog demonstration/i,
      `${node.getAttribute("id") ?? node.tagName} precedes the demo steps`);
  }

  // (c) The moved cluster follows the demo steps and the whole decision form,
  // in its old relative order.
  const formEnd = at("exit-decision-recorder");
  assert.ok(formEnd > at("decision-form") && formEnd > steps);
  const moved = ["hero-demonstration", "hero-availability-pricing", "hero-pricing-terms", "hero-pilot-evaluation",
    "hero-pilot-scorecard", "hero-pilot-follow-up", "hero-repository-proof-note"];
  for (const id of moved) assert.ok(at(id) > formEnd, `${id} must follow the decision form`);
  const positions = moved.map(at);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));

  // (d) <main> draws the demonstration ask as a button at most once.
  const buttons = order.filter((node) => node.tagName === "A"
    && String(node.getAttribute("class")).split(" ").includes("button-link")
    && textOf(node) === "Request a Shiplog demonstration");
  assert.deepEqual(buttons.map((node) => node.getAttribute("id")), ["hero-demonstration"]);
  assert.equal(doc.querySelectorAll("#site-header-demo").length, 1, "the header ask stays");

  // (e) The form precedes the log, and step one's route lands on the form.
  assert.ok(at("decision-form") < at("record-history-title") && at("decision-form") < at("decision-list"));
  const route = doc.getElementById("core-demo-link").getAttribute("href");
  assert.equal(route, "#decision-form-title");
  assert.ok(at(route.slice(1)) > hero && at(route.slice(1)) < at("decision-form"));
  assert.match(textOf(order[steps].querySelector("li")), /Record a decision with the decision form on this page/);

  // (f) Tab order follows DOM order through the region, and the demo steps
  // block adds no stop: the stop after the hero is the form's first field.
  const sequence = tabSequence(doc).filter((node) => order.includes(node) && order.indexOf(node) < at("decision-list"));
  const stops = sequence.map((node) => order.indexOf(node));
  assert.deepEqual(stops, [...stops].sort((a, b) => a - b));
  const ids = sequence.map((node) => node.getAttribute("id"));
  assert.equal(ids[ids.indexOf("hero-repository-proof") + 1], "title");
  assert.ok(ids.indexOf("exit-decision-recorder") < ids.indexOf("hero-demonstration"));
  assert.equal(sequence.filter((node) => Number(node.getAttribute("tabindex")) > 0).length, 0);
});
