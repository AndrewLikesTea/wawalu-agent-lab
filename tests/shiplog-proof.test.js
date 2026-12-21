import test from "node:test";
import assert from "node:assert/strict";
import { initReleasesPage } from "../src/releases-page.js";
import { SAMPLE_DECISION_ID, SAMPLE_RELEASE_ID, SAMPLE_DECISION, SEED_RELEASES } from "../src/seed-records.js";
import { loadPage, tabSequence, textOf } from "./support/browser.js";

const PAGE = new URL("../src/releases.html", import.meta.url);

async function open(t, options = {}) {
  const page = await loadPage(PAGE, { location: options.location });
  t.after(() => page.restore());
  initReleasesPage(page.document, page.storage, {
    location: { pathname: "/releases.html", origin: "https://labs.wawalu.org", search: options.location?.search ?? "", hash: options.location?.hash ?? "" },
    history: { replaceState() {} },
    clipboard: options.clipboard,
  });
  return page;
}

test("renders one clearly disclosed synthetic proof connecting decision, owner, status, and completed release", async (t) => {
  const page = await open(t);
  const proof = page.document.querySelector("#shiplog-proof");
  const copy = page.document.querySelector("#shiplog-proof-copy");
  assert.match(textOf(proof), /Example records/);
  // The panel says in a sentence what the badge says in a label: the records
  // are invented, and the two links are what a reader follows next. The
  // records have one name, the badge's, and "invented" only describes them.
  // It used to call them "invented records" and "demonstration data, not live
  // release-log data" too, three names in three lines.
  assert.match(textOf(proof), /These example records are invented: no such decision or release shipped\. They use no customer or production data\./);
  assert.doesNotMatch(textOf(proof), /demonstration data/i);
  assert.doesNotMatch(textOf(proof), /live release-log data/i);
  assert.doesNotMatch(textOf(proof), /invented records/i);
  assert.equal(textOf(proof.querySelector(".badge-example")), "Example records");
  // The deployment check shares the real record's block below, so it
  // no longer needs a sentence setting itself apart from these records (#2487).
  assert.doesNotMatch(textOf(page.document.querySelector("#deployment-status-proof")), /example/i);
  assert.match(textOf(proof), /Open either link below to read the full record/);
  assert.doesNotMatch(textOf(proof), /[Rr]epresentative/);
  assert.match(textOf(proof), /Adopt a durable job queue/);
  assert.equal(textOf(proof.querySelectorAll("dd")[1]), "Kai");
  // Cased the way the "Linked decision status" filter below offers it, so the
  // example and the option a reader would pick to find it read as one word.
  assert.equal(textOf(proof.querySelectorAll("dd")[2]), "Accepted");
  assert.equal(textOf(proof.querySelectorAll("dd")[3]), "v1.3.0 · Throughput and latency");
  // The word "proof" belongs to the deployment check below, not to invented
  // records: the share controls name what they open, and the button's
  // accessible name is its visible text rather than a differing aria-label.
  assert.doesNotMatch(textOf(proof), /proof/i);
  assert.equal(textOf(page.document.querySelector(".shiplog-proof-link")), "Open this example release");
  assert.equal(textOf(copy), "Copy link to this example release");
  assert.equal(copy.getAttribute("aria-label"), null);
  assert.equal(page.document.querySelector(".shiplog-proof-link").getAttribute("href"), `/releases.html?focus=${SAMPLE_RELEASE_ID}#shiplog-proof`);
});

// The caveat used to be printed twice above the form — once in the page intro
// and once here — in two different sets of words. Counted by walking the
// rendered text of every block above the record form, so a caveat reintroduced
// anywhere up there fails, not only one reintroduced in the intro.
test("the example-records caveat is stated once above the record form", async (t) => {
  const page = await open(t);
  const main = page.document.getElementById("main-content");
  const form = page.document.getElementById("record-release");
  let above = "";
  let reachedForm = false;
  // The recorder is no longer a top-level block: the log stands above it inside
  // the workspace, so the walk descends into whichever block holds the form and
  // keeps counting the log's own text on the way down. A caveat reintroduced in
  // the log is still a caveat above the form.
  for (const block of main.children) {
    if (block === form) { reachedForm = true; break; }
    if ([...(block.children ?? [])].includes(form)) {
      for (const part of block.children) {
        if (part === form) { reachedForm = true; break; }
        above += ` ${part.textContent ?? ""}`;
      }
      break;
    }
    above += ` ${block.textContent ?? ""}`;
  }
  assert.equal(reachedForm, true, "the walk never reached the record form");
  above = above.replace(/\s+/g, " ");

  // ONE REGION ABOVE THE FORM IS ALLOWED TO RESTATE IT (#2682): the copied
  // sentence rendered beside the reasoning figure's copy control. That text is
  // the clipboard payload, printed so it can be checked without pasting, and it
  // has to carry the caveat because the figure gets forwarded to people who
  // never saw this page — so excluding it is the fix, not rewording it.
  //
  // The claim under test is unchanged: how many times the page says this in its
  // own voice, above the form. Blanked rather than cut, the way
  // tests/release-coverage-gaps.test.js excludes rendered record text, and the
  // exclusion asserts that it matched, so a renamed region fails here instead of
  // quietly stopping excluding anything.
  const copyable = page.document.getElementById("reasoning-proof-copyable");
  const recited = (copyable?.textContent ?? "").replace(/\s+/g, " ").trim();
  assert.match(recited, /no customer or production data/,
    "the copied sentence no longer carries the caveat it travels with");

  // Supporting evidence precedes the recorder; exclude the clipboard payload.
  above = above.replace(recited, " ");
  assert.equal((above.match(/no customer or production data/g) ?? []).length, 1);
  let said = textOf(main).replace(/\s+/g, " ");
  const parts = said.split(recited);
  assert.equal(parts.length, 2, "the copied sentence is not on the page exactly once");
  said = parts.join(" ");
  assert.equal((said.match(/no customer or production data/g) ?? []).length, 1);
  assert.equal((said.match(/These example records are invented:/g) ?? []).length, 1);
  // Said where the example records are, not in the page intro above it.
  assert.doesNotMatch(textOf(page.document.querySelector(".hero")), /example records/i);
});

// The panel used to name the trail twice before the reader reached a record —
// an eyebrow reading "From decision to release" and, directly under it, a
// heading reading "A decision carried through to release". One heading names
// it now, and the sentence beside the records says what following a link gets
// you rather than restating the heading.
test("the decision-to-release trail is named once above the first example record", async (t) => {
  const page = await open(t);
  const proof = page.document.querySelector("#shiplog-proof");
  let intro = "";
  for (const block of page.document.getElementById("main-content").children) {
    if (block.getAttribute?.("id") === "shiplog-proof") {
      for (const part of block.children) {
        if (part.classList?.contains?.("shiplog-proof-facts")) break;
        intro += ` ${part.textContent ?? ""}`;
      }
      break;
    }
    intro += ` ${block.textContent ?? ""}`;
  }
  intro = intro.replace(/\s+/g, " ");
  assert.equal((intro.match(/From decision to release/g) ?? []).length, 1,
    "the trail is named twice, or not at all, before the example record");
  assert.doesNotMatch(textOf(page.document.querySelector("body")), /A decision carried through to release/,
    "the second heading for the same idea is still rendered");
  // Counted, not compared against null: a surviving heading would send
  // assert.equal through the whole parsed page instead of failing.
  const headings = proof.querySelectorAll("h2");
  assert.equal(headings.length, 1, "the example panel carries a second heading");
  assert.equal(textOf(headings[0]), "From decision to release");
  // One instruction, and it names what the linked record shows.
  assert.equal((intro.match(/Open either link below to read the full record/g) ?? []).length, 1);
  assert.match(intro, /the decision’s context, or the release and its linked decisions/);
});

// "Record a release" printed twice in a row above the first field: an eyebrow,
// then the heading it duplicated. The eyebrow was not a control, so it is gone
// rather than relabelled.
test("the record form is named once above its first field", async (t) => {
  const page = await open(t);
  const panel = page.document.querySelector(".form-panel");
  assert.equal(panel.querySelectorAll(".eyebrow").length, 0,
    "the form carries a second name above its heading again");
  const headings = panel.querySelectorAll("h2");
  assert.equal(headings.length, 1);
  assert.equal(textOf(headings[0]), "Record a release");
  assert.equal((textOf(panel).match(/Record a release/g) ?? []).length, 1,
    "the form's name is printed more than once above its fields");
});

// --- the log above the recorder --------------------------------------------

// Walking up rather than selecting down: the harness rejects a descendant
// selector, so containment is a parent chain.
const isWithin = (node, ancestor) => {
  for (let cursor = node; cursor; cursor = cursor.parentNode) if (cursor === ancestor) return true;
  return false;
};

// A prospect follows "Explore the decision and release log" from the home page.
// What they used to reach, in this order, was the pitch, the example record,
// the deployment check and then nine fields to fill in, with the log itself at
// the bottom of the page. Since #3018 the log leads and the recorder follows it;
// the record of this deployment and the check against it still stand together,
// below both. The compact example now leads the log.
test("the log's heading, count, search, filters, records and export all come before the first form field", async (t) => {
  const page = await open(t);
  const order = page.document
    .querySelectorAll("#shipped-build,#shiplog-proof,#deployment-status,#releases-title,#release-count,#release-search,#release-status,#release-decision,#release-decision-status-all,#release-export,#release-list,#record-release,#release-form-title,#release-version")
    .map((node) => node.id);
  assert.deepEqual(order, [
    "releases-title",
    "release-count",
    "release-search",
    "release-status",
    // The rows, then the folded advanced filters and export (#3350).
    "release-list",
    "release-decision",
    "release-decision-status-all",
    "release-export",
    "shiplog-proof",
    "shipped-build",
    "deployment-status",
    "record-release",
    "release-form-title",
    "release-version",
  ]);

  // Scrolling from the top with the log loaded, a release record arrives before
  // any field of the recorder does.
  const records = page.document.querySelectorAll(".release-item,#release-version");
  assert.ok(records.length > 1, "the log rendered no records to read before the form");
  assert.ok(records[0].classList.contains("release-item"),
    "the first thing reached below the log's controls is a form field, not a release");
});

// Tab order and reading order are the same order because the markup moved, not
// because a rule reorders the paint. Asserted on the sequence a browser would
// build, so a CSS-only reordering of these panels would fail here.
test("tab order reaches the log's controls before the recorder's fields, and adds one stop", async (t) => {
  const page = await open(t);
  const sequence = tabSequence(page.document);
  const at = (id) => sequence.findIndex((node) => node.id === id);

  for (const id of ["release-search", "release-status", "release-decision", "release-decision-status-all", "release-export"]) {
    assert.ok(at(id) >= 0, `${id} is not in the tab order at all`);
    assert.ok(at(id) < at("release-version"), `${id} is tabbed to after the recorder's first field`);
  }
  // The rows are reached before the form too: one stop for the list, because
  // the release toggles are the log's own roving widget.
  const firstToggle = sequence.findIndex((node) => node.classList?.contains?.("release-toggle"));
  assert.ok(firstToggle >= 0 && firstToggle < at("release-version"),
    "a release row is not reachable before the recorder's first field");

  // The recorder and deployment routes stay first; #3197 brings the existing
  // demonstration route into the introduction without moving the log.
  const hero = page.document.querySelector(".hero");
  const heroStops = sequence.filter((node) => isWithin(node, hero));
  assert.deepEqual(heroStops.map((node) => node.id),
    ["record-release-link", "deployment-check-link", "releases-demo-link"],
    "the hero must retain its routes and offer the demonstration once");
  assert.equal(textOf(heroStops[0]), "Open the form to record a release");
  assert.equal(heroStops[0].getAttribute("href"), "#record-release");

  // And the ask is still reached exactly once, after the record it follows and
  // before the example records below it.
  const ask = sequence.filter((node) => node.id === "ask-about-shiplog");
  assert.equal(ask.length, 1, `the ask is reachable ${ask.length} times`);
  assert.equal(textOf(ask[0]), "Send a Shiplog follow-up request");
  assert.equal(ask[0].getAttribute("href"), "#site-footer-panel");
  assert.ok(sequence.indexOf(ask[0]) > sequence.indexOf(heroStops[0]),
    "the ask is tabbed to before the page's own action");
  assert.ok(isWithin(ask[0], page.document.querySelector("#ask-about-shiplog-actions")),
    "the ask left the row its description sits in");
  assert.equal(textOf(page.document.querySelector("#release-form").querySelector("button")), "Record release");
  // The recorder panel is a focus target, not a stop: it carries tabindex="-1",
  // so nothing else joined the sequence when it became focusable.
  assert.equal(sequence.filter((node) => node.id === "record-release").length, 0);
});

test("the jump control puts focus on the record-a-release form", async (t) => {
  const page = await open(t);
  const panel = page.document.querySelector("#record-release");
  assert.equal(panel.getAttribute("aria-labelledby"), "release-form-title",
    "the landing region is not named by the form's heading");
  assert.equal(panel.getAttribute("tabindex"), "-1");

  page.document.querySelector("#record-release-link").click();
  const focused = page.document.activeElement;
  assert.ok(focused === panel || isWithin(focused, panel),
    "activating the jump control left focus outside the recorder");
  // Focus, not only a scroll: the next Tab is inside the form.
  assert.ok(isWithin(page.document.querySelector("#release-version"), panel));
});

// The hero's link used to be named for the destination alone, which read like
// the record links a few blocks below it. It now states the action too, in the
// form's own words. Pinned as a relationship rather than a second copy of the
// string: the link is checked against the heading of the panel it lands on, so
// renaming one and not the other fails here instead of drifting.
test("the jump control names the form it opens and reads unlike the links that open records", async (t) => {
  const page = await open(t);
  const link = page.document.querySelector("#record-release-link");
  const label = textOf(link);
  assert.match(label, /^Open the form to /, "the link no longer says a form is what it opens");
  const heading = textOf(page.document.querySelector("#release-form-title"));
  assert.ok(label.endsWith(heading.toLowerCase()),
    `the link ends "${label}" but the form it opens is headed "${heading}"`);

  // Distinguishable from the real record, the example record and the repository:
  // those open something already written, this one opens the form that writes
  // one. Compared as strings, never element against element.
  const others = page.document.querySelectorAll("a").filter((node) => node.id !== "record-release-link");
  assert.ok(others.length > 2, "the page rendered too few links for this to be a real comparison");
  for (const other of others) {
    assert.notEqual(textOf(other), label, "another link on the page reads exactly like the form's link");
    assert.doesNotMatch(textOf(other), /the form/, "a link that opens a record claims to open the form");
  }
});

test("deep link identifies and expands the same release so its linked decision is visible", async (t) => {
  const page = await open(t, { location: { search: `?focus=${SAMPLE_RELEASE_ID}`, hash: "#shiplog-proof" } });
  const toggle = page.document.querySelectorAll(".release-toggle").find((node) => node.dataset.releaseId === SAMPLE_RELEASE_ID);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  const panel = page.document.getElementById(toggle.getAttribute("aria-controls"));
  assert.equal(panel.hidden, false);
  assert.match(textOf(panel), /Adopt a durable job queue/);
  assert.match(panel.querySelector(".release-decision-link").getAttribute("href"), new RegExp(SAMPLE_DECISION_ID));
});

test("copy announces success and keeps a usable share link when clipboard is unavailable", async (t) => {
  let copied = "";
  const page = await open(t, { clipboard: { writeText: async (value) => { copied = value; } } });
  const button = page.document.querySelector("#shiplog-proof-copy");
  button.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(copied, `https://labs.wawalu.org/releases.html?focus=${SAMPLE_RELEASE_ID}#shiplog-proof`);
  assert.equal(textOf(page.document.querySelector("#shiplog-proof-copy-status")), "Example link copied to clipboard.");

  const unavailable = await open(t, { clipboard: {} });
  unavailable.document.querySelector("#shiplog-proof-copy").click();
  await Promise.resolve();
  await Promise.resolve();
  // The fallback sends a visitor to a control by name, so it is held to the name
  // that control actually carries rather than to a copy of it written here: a
  // rename of the link that leaves this sentence behind tells a visitor whose
  // clipboard just failed to look for a control the page does not have.
  const fallbackLink = unavailable.document.querySelector(".shiplog-proof-link");
  assert.equal(fallbackLink.tagName, "A");
  const fallback = textOf(unavailable.document.querySelector("#shiplog-proof-copy-status"));
  assert.match(fallback, /^Clipboard unavailable\./);
  assert.ok(fallback.includes(textOf(fallbackLink)), `the clipboard fallback ${JSON.stringify(fallback)} names a control this page does not have`);
});

test("supporting proof matches the canonical example pair and follows the log without script", async (t) => {
  const page = await loadPage(PAGE);
  t.after(() => page.restore());
  const proof = page.document.querySelector("#shiplog-proof");
  const release = SEED_RELEASES.find(({ id }) => id === SAMPLE_RELEASE_ID);
  assert.ok(release.decisionIds.includes(SAMPLE_DECISION.id));
  const facts = Object.fromEntries(proof.querySelector("dl").querySelectorAll("div").map((row) => [
    textOf(row.querySelector("dt")), textOf(row.querySelector("dd")),
  ]));
  assert.deepEqual(facts, {
    "Linked decision": SAMPLE_DECISION.title,
    "Decision owner": SAMPLE_DECISION.owner,
    "Decision status": "Accepted",
    "Completed release": `${release.version} · ${release.title}`,
    "Release status": "Completed",
    "Release owner": release.owner,
  });
  assert.equal(SAMPLE_DECISION.status, "accepted");
  assert.equal(release.status, "completed");
  assert.match(textOf(proof), /The release links this decision/);
  assert.match(textOf(proof), /not a customer result/);
  assert.equal(proof.getAttribute("aria-labelledby"), "shiplog-proof-title");
  assert.equal(proof.getAttribute("aria-describedby"), "shiplog-proof-note");
  const main = page.document.querySelector("#main-content");
  const sections = [...main.children].filter((node) => node.getAttribute);
  assert.equal(sections[0].getAttribute("id"), "top");
  // The log leads, then repository evidence and the invented example.
  assert.ok(sections[1].querySelector("#release-list"));
  assert.equal(sections[2].getAttribute("id"), "repository-proof");
  assert.equal(sections[3].getAttribute("id"), "shiplog-proof");
  const links = proof.querySelector("dl").querySelectorAll("a");
  assert.equal(links.length, 2);
  for (const [index, path, id, label] of [
    [0, "/decision.html", SAMPLE_DECISION_ID, `View example decision: ${SAMPLE_DECISION.title}`],
    [1, "/release.html", SAMPLE_RELEASE_ID, `View example release: ${release.version} · ${release.title}`],
  ]) {
    const url = new URL(links[index].getAttribute("href"), "https://shiplog.test");
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("id"), id);
    assert.equal(url.searchParams.get("example"), "1", "detail routes must ignore browser overrides");
    assert.equal(links[index].getAttribute("aria-label"), label);
  }
  const tabs = tabSequence(page.document);
  assert.ok(tabs.indexOf(links[0]) > tabs.indexOf(page.document.querySelector("#releases-demo-link")));
  assert.ok(tabs.indexOf(links[1]) > tabs.indexOf(links[0]));
  assert.ok(tabs.indexOf(page.document.querySelector("#release-search")) < tabs.indexOf(links[0]));
  // The static summary needs no optional description, timestamp, or remote data.
  assert.doesNotMatch(textOf(proof), /undefined|null|Invalid Date/);
});
