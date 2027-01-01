import { LAB_SHIPLOG_ACTIONS, POST_FOLLOW_UP_ACTIONS } from "../src/lab-shiplog-followup.js";
// One footer, on every page, with one way to reach a person.
//
// Two halves, for two different failure modes:
//
//   1. Table-driven markup, the same discipline tests/site-nav.test.js applies
//      to the navigation. A page that carries a site nav must render exactly
//      what src/site-footer.js produces, and a new page cannot ship a footer of
//      its own invention or quietly ship none at all.
//   2. Behaviour, driven through tests/support/browser.js and the shipped page
//      entry — the same level as tests/finops-contact.test.js, and using that
//      suite's mocking pattern exactly: POST /api/leads is taken over, every
//      other request keeps going to the page's own fixture router, and nothing
//      in here can reach a network.
//
// The claim the copy makes ("this form sends one thing") is asserted against the
// outgoing request body, not against the sentence, for the same reason it is
// there: the sentence is only true because `postLeadEmail` builds the whole body
// from one argument.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  ASSETS_DESCRIPTION, ASSETS_HREF, ASSETS_LINK_LABEL,
  DEMOS, DIRECTORY_SUMMARY, FOLLOW_UP_REDIRECT, IDENTITY, INVITATION, PITCH, PITCH_HREF, PITCH_LINK,
  PART_OF_SHIPLOG, REPOSITORY_LINK_LABEL, SEPARATE_TOOL, siteFooterMarkup, SOURCE_LINK_LABEL,
} from "../src/site-footer.js";
import { initDecisionDetail } from "../src/decision-page.js";
import { EXAMPLE_LABEL } from "../src/seed-records.js";
import { REPOSITORY_URL } from "../src/repository-url.js";
import { FOLLOW_UP_TOOL_TOPICS, FOLLOW_UP_TOPICS, POST_FOLLOW_UP_TOPIC } from "../src/leads.js";
import { FOLLOW_UP_PRIVACY, FOLLOW_UP_PRIVACY_WITH_NAME, FOLLOW_UP_REPLY, FOLLOW_UP_USE } from "../src/lead-capture.js";
import { SITE_NAV } from "../src/site-nav.js";
import { loadPage, parseHtml, pressEnter, tabSequence, textOf, typeText } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";

// Every page of the site. Kept in the same order and to the same rule as
// tests/site-nav.test.js: if a page carries the site navigation it is a page of
// the site, and a page of the site carries the footer.
const PAGES = [
  "index.html", "decision.html", "workspace.html", "social.html", "post.html", "profile.html", "releases.html",
  "release.html", "evolution.html", "coach.html", "personal-history.html", "savings-action-center.html", "savings-commitment.html",
  "executive-briefing.html", "departments.html",
  "agents.html", "agent-trace.html",
];

const pageUrl = (file) => new URL(`../src/${file}`, import.meta.url);
const read = (file) => readFile(pageUrl(file), "utf8");

// The destinations the directory marks "Separate lab tool.", in the directory's
// own order, and the ones it leaves unmarked as Shiplog's own. Since #2881 the
// About band names the short list — Home, then Shiplog's unmarked rows, as an
// Oxford-comma series — as the only exceptions. Both are derived from DEMOS so
// the two statements cannot drift apart: marking or unmarking a row rewrites
// the sentence this file demands.
const SEPARATE_LABELS = DEMOS.filter((demo) => demo.separate).map((demo) => demo.label);
const SHIPLOG_LABELS = DEMOS.filter((demo) => !demo.separate).map((demo) => demo.label);
const EXCEPTIONS = ["Home", ...SHIPLOG_LABELS];
const EXCEPTION_SERIES = `${EXCEPTIONS.slice(0, -1).join(", ")}, and ${EXCEPTIONS.at(-1)}`;
const SEPARATE_SENTENCE = `Every destination except ${EXCEPTION_SERIES} is a separate lab tool, not part of Shiplog.`;

const TYPED_EMAIL = "director@example.com";

// The recovery paragraph, in the order a person needs it: what happened, then
// what the control below it does. Pinned whole rather than by fragment — the
// order of the sentences is the point, and a substring
// match would not see it.
//
// It names no other page. A request that failed here is retried here: sending a
// reader to the executive briefing's form abandoned the page they were reading
// and left a first-time visitor unable to tell whether anything had been sent.
const RECOVERY_COPY = "Retry the same request from this page. If it keeps failing, wait a few minutes and retry.";
// The two shapes the paragraph takes once a request has actually failed. Both
// lead with the delivery outcome, and they disagree about it because the two
// failures do: a refusal the origin answered is a definite non-delivery, and a
// fetch that never resolved is not. The authored markup above carries neither,
// because before an attempt there is no outcome to state.
const KNOWN_FAILURE_RECOVERY_COPY = `No request was sent. ${RECOVERY_COPY}`;
const UNCONFIRMED_RECOVERY_COPY = `We could not confirm whether your request was sent. ${RECOVERY_COPY}`;

const byId = (document, id) => document.getElementById(id);
const shownText = (document, id) => textOf(byId(document, id));
const describedBy = (document) => byId(document, "site-footer-email").getAttribute("aria-describedby");

/* ------------------------------- the markup ------------------------------- */

// The pages whose footer points at a follow-up form of their own instead of
// carrying the generic one. Kept here rather than inferred from the page, so a
// page cannot quietly drop the contact affordance: dropping it is a decision
// this table has to record, and src/site-footer.js has to offer copy for.
//
// `followUpTopic` is the fixed topic the page's request carries, and it is
// always stated in prose: a visitor cannot choose one anywhere, so the block
// gains a sentence and no tab stop. It used to have a second shape — a
// read-only control holding the same string — and issue #2168 moved the last
// page (agents.html) off it, so the flag that selected between them is gone.
//
// `askMessage` is the fourth shape, and the one issue #2129 added: the block
// offers the home page's optional question field above the work-email field, so
// a visitor can say what they want to know before handing over an address. It
// costs one tab stop and changes the privacy sentence — see
// tests/follow-up-privacy.test.js, which holds the two shapes apart. The home
// page is deliberately not on it: its footer is unchanged, and the field it
// already carries belongs to the bundled-example form higher up the page.
//
// `assets` is the sixth shape, and the one issue #2414 added: the five pages a
// reader is on to do one thing get a single route back to the home page's
// evaluation brief and blank pilot scorecard, which are the two things they
// forward to whoever has to decide. Neither asset is copied — see
// ASSETS_LINK_LABEL — so this is a link and nothing else. The home page is
// deliberately not on it: the section is already on that page.
//
// `offer` is the fifth shape, and the one issue #2130 added: the deep pages a
// shared link lands on open the block with what asking gets a visitor — no
// self-serve signup, no published price, availability and cost answered on
// request. The home page already says it in prose a few sections up, so its
// footer stays as it was; tests/follow-up-offer.test.js holds the two halves to
// the same claims. Issue #2153 brought /post.html onto both shapes: it is the
// page a forwarded link lands on most often, and it was the last one asking for
// a work address without saying what asking gets.
// The heading line on the two pages that list posts, built from the one every
// page carries so the pages cannot drift apart at the front (#2557). The added
// sentence says what Report post is for in the words of Social's reporting
// guidance: a review request, not a question channel (#2937). #3074: the form
// also takes a question about the page's tool, so the line names the tool the
// subject choice offers instead of calling the form Shiplog-only.
// #3110: Prompt coach takes the same subject choice, so it carries the routing
// sentences without the Report post one: the coach page lists no posts.
const TOOL_CHOICES = (tool) => `Choose Shiplog to ask about availability or pricing, a demonstration, a pilot, or security and data handling. Choose ${tool} (a separate lab tool) to ask about ${tool}. The Shiplog topics do not apply to it, so type your question in the Anything else we should know? field.`;
const TOOL_INVITATION = (tool) => `${INVITATION} ${TOOL_CHOICES(tool)}`;
// #3228: Social, People and the post page head the band and open its first
// paragraph with the request the submit button makes and the two subjects the
// form takes, so a Social question sent "to the follow-up request" lands under
// a heading that says Social. Every other page keeps "About Shiplog" and INVITATION.
const TOOL_TITLE = (tool) => `Request a follow-up about Shiplog or ${tool}`;
const TOOL_OPENER = (tool) => `Send the Wawalu team that operates Shiplog a follow-up request with a question about Shiplog or about ${tool}.`;
const FEED_INVITATION = (tool) => `${TOOL_OPENER(tool)} ${TOOL_CHOICES(tool)} To ask the Wawalu team to review a post, select Report post on that post.`;

const FOOTER_VARIANT = new Map([
  // #2995: the home page's form stays email-only, so it alone asks no name or organization.
  ["index.html", {
    followUpType: "follow_up_homepage", followUpTopic: FOLLOW_UP_TOPICS.follow_up_homepage, identity: false,
  }],
  ["executive-briefing.html", { redirect: FOLLOW_UP_REDIRECT.briefing }],
  ["coach.html", {
    labBoundary: true, followUpActions: LAB_SHIPLOG_ACTIONS,
    followUpType: "follow_up_coach", followUpTopic: FOLLOW_UP_TOPICS.follow_up_coach,
    invitation: TOOL_INVITATION("Prompt coach"),
    collapsedDemos: true, askMessage: true, offer: true, assets: true, tool: FOLLOW_UP_TOOL_TOPICS.follow_up_coach,
  }],
  // `collapsedDemos` is the third shape, and issue #2250 gave it to the five
  // pages a visitor is on to do one thing — read a post, read the feed, pick a
  // display name, grade a prompt, scan the releases. It folds the directory into
  // a closed disclosure AND moves it below the follow-up block, so the page's own
  // follow-up is reached before a map of nine destinations the navigation at the
  // top of the page already offers. Recorded here rather than inferred, for the
  // same reason the redirect is: a page cannot quietly fold its site map away.
  // tests/footer-directory-order.test.js holds the order and the survival of
  // every row; the twelve remaining pages keep the open list.
  ["post.html", {
    // #3264: the promise and the button that unfolds the form.
    labBoundary: true, followUpActions: POST_FOLLOW_UP_ACTIONS,
    followUpType: "follow_up_social", followUpTopic: POST_FOLLOW_UP_TOPIC,
    // #2436: the block used to be headed "Questions about this post from
    // Social?" while every topic under it is about Shiplog, so it promised
    // answers the form cannot route. It opens with INVITATION's two sentences
    // now — the same words Social and People carry — then says what the topics
    // cover and sends a question about the post itself to Report post, which is
    // the path that does answer it. Those last sentences name the copy control
    // and the free-text input by the words a reader sees on them, which is what
    // tests/post-follow-up-copy.test.js holds them to (#2541) — and they are
    // not in the generated markup any more. #2603 moved them onto src/post-page.js,
    // which writes them into this paragraph once a post loads and takes them
    // back out when one does not, because Report post and Copy link to this
    // post are both drawn on the loaded post and nowhere else. What ships is
    // the part that is true in every state.
    // #3178: the form offers Social's subject choice, so the second paragraph
    // names both choices instead of sending a Social question back to the feed
    // (#3093). It stays its own paragraph because src/post-page.js rewrites the
    // first one as text once a post loads.
    title: TOOL_TITLE("Social"),
    invitation: `${TOOL_OPENER("Social")} ` + 'The topics below are about Shiplog — whether it is available for your team, a demonstration, a pilot, and security and data handling — not about this post. Nothing about the post is attached to the request automatically.</p>\n        <p class="site-footer-invitation" id="post-social-questions">Choose Shiplog to ask about those Shiplog topics. Choose Social (a separate lab tool) to ask about Social. The Shiplog topics do not apply to it, so type your question in the Anything else we should know? field.',
    collapsedDemos: true, askMessage: true, offer: true, tool: FOLLOW_UP_TOOL_TOPICS.follow_up_social,
  }],
  ["releases.html", {
    followUpType: "follow_up_releases", followUpTopic: FOLLOW_UP_TOPICS.follow_up_releases,
    collapsedDemos: true, askMessage: true, offer: true, assets: true,
  }],
  // #2557: the two pages that list posts carry the same routing sentence the post
  // page does, adapted to a page showing many posts rather than one. A visitor
  // with a problem about a single post used to meet four topics that are all
  // about Shiplog and no statement of what they cover, so the form read as the
  // way to raise a post — and the control that does raise one, Report post, is
  // drawn on every card here and on every tile on People. It names that control
  // for a review only, never for a question (#2937), and stops: how a report is
  // then handled is Social's disclosure to explain, once (#2471).
  // `tool` (#2877, coach since #3110): the pages that host a separate lab tool let a visitor
  // ask about that tool instead of Shiplog. The page's tool name is passed here
  // and rendered into its markup, not kept in the shared footer module.
  ["social.html", {
    labBoundary: true, followUpActions: LAB_SHIPLOG_ACTIONS,
    followUpType: "follow_up_social", followUpTopic: FOLLOW_UP_TOPICS.follow_up_social,
    title: TOOL_TITLE("Social"), invitation: FEED_INVITATION("Social"),
    collapsedDemos: true, askMessage: true, offer: true, assets: true, tool: FOLLOW_UP_TOOL_TOPICS.follow_up_social,
  }],
  ["profile.html", {
    labBoundary: true, followUpActions: LAB_SHIPLOG_ACTIONS,
    followUpType: "follow_up_people", followUpTopic: FOLLOW_UP_TOPICS.follow_up_people,
    title: TOOL_TITLE("People"), invitation: FEED_INVITATION("People"),
    collapsedDemos: true, askMessage: true, offer: true, assets: true, tool: FOLLOW_UP_TOOL_TOPICS.follow_up_people,
  }],
  // #2470: the observatory carried every other flag the task pages do but this
  // one, so its open map sat between the evaluation-brief link and the form.
  ["agents.html", {
    followUpType: "follow_up_agents", followUpTopic: FOLLOW_UP_TOPICS.follow_up_agents,
    invitation: TOOL_INVITATION("Agent observatory"),
    collapsedDemos: true, askMessage: true, offer: true, assets: true, tool: FOLLOW_UP_TOOL_TOPICS.follow_up_agents,
  }],
]);

// The shape that is gone, held gone: no page of the site may ship a topic a
// visitor can put a cursor in, and none may ship the label that stood over it.
// Asserted against every page rather than against the module, because the
// markup is hand-embedded per document — a page could keep the old block after
// src/site-footer.js stopped generating it, and the byte-for-byte comparison
// above only proves the generated footer is *somewhere* in the file.
test("no page states its follow-up topic in a control instead of a sentence", async () => {
  for (const file of PAGES) {
    const html = await read(file);
    assert.doesNotMatch(html, /id="site-footer-topic"/,
      `${file}: the fixed topic is prose, not a field nobody can edit`);
    assert.doesNotMatch(html, /<label for="site-footer-topic">Follow-up topic<\/label>/,
      `${file}: a bare "Follow-up topic" label names no topic at all`);
    // ...and a page that sends a topic still says which one, in the one sentence.
    const topic = FOOTER_VARIANT.get(file)?.followUpTopic;
    if (topic) {
      assert.ok(html.includes(`This request is sent about the ${topic}.`),
        `${file}: sends a fixed topic the page never names`);
    }
  }
});

test("every page of the site renders the footer, byte for byte from src/site-footer.js", async () => {
  for (const file of PAGES) {
    const html = await read(file);
    assert.ok(
      html.includes(siteFooterMarkup("    ", FOOTER_VARIANT.get(file))),
      `${file} footer markup has drifted from src/site-footer.js`,
    );
    // One footer, not two, and the behaviour that drives it is wired in.
    assert.equal((html.match(/<footer/g) ?? []).length, 1, `${file} renders more than one footer`);
    assert.match(html, /<script type="module" src="\/site-footer-page\.js"><\/script>/, `${file} never loads the footer entry`);
  }
});

test("a page with its own follow-up form ships one work-email form, and its footer points at it", async () => {
  // The executive briefing ends on a decision, and its own form arrives attached
  // to it. A second generic form on the same screen would ask a reader who has
  // just decided something to choose between two identical fields.
  const html = await read("executive-briefing.html");
  const page = await loadPage(pageUrl("executive-briefing.html"));
  const { document } = page;
  try {
    assert.equal(byId(document, "site-footer-form"), null, "the briefing page ships a second contact form");
    assert.equal(byId(document, "site-footer-open"), null, "the briefing page ships a second contact disclosure");
    assert.equal(document.querySelectorAll('input[type="email"]').length, 1,
      "exactly one work-email field on the page a reader decides from");
    assert.ok(byId(document, "briefing-contact-form"), "the briefing's own form must be the one that stays");

    // The footer still names who runs Shiplog, and still offers a route to a
    // person — as a real link, so it works with no script at all.
    assert.match(textOf(byId(document, "site-footer")), /Wawalu/);
    const link = document.querySelector(".site-footer-redirect-link");
    assert.equal(link.tagName, "A");
    assert.equal(link.getAttribute("href"), "#briefing-contact");
    assert.ok(tabSequence(document).includes(link), "the footer must stay keyboard reachable");
    assert.ok(byId(document, "briefing-contact"), "the footer points at a section that exists");

    // The link is the whole pointer. It used to be preceded by a paragraph
    // explaining that the page carries its own form and which of the two to
    // use; a clear label does that job, and the paragraph must not come back.
    assert.equal(textOf(link), "Request a follow-up", "the pointer carries the site's one follow-up label");
    assert.equal(document.querySelector(".site-footer-redirect"), null,
      "the About block must explain the link with the link, not with a paragraph");
    assert.doesNotMatch(textOf(byId(document, "site-footer")), /carries its own follow-up form/);

    // And every other page keeps the generic form: this is one page's exception,
    // not a site-wide removal.
    for (const other of PAGES.filter((file) => !FOOTER_VARIANT.has(file))) {
      assert.match(await read(other), /id="site-footer-form"/, `${other} lost its contact form`);
    }
    assert.doesNotMatch(html, /id="site-footer-form"/);
  } finally {
    page.restore();
  }
});

test("every page that carries a site nav is covered by the table", async () => {
  const listed = new Set(PAGES);
  const files = (await readdir(new URL("../src/", import.meta.url), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => entry.name);

  for (const file of files) {
    const html = await read(file);
    if (!html.includes('class="site-nav"')) continue;
    assert.ok(listed.has(file), `${file} is a page of the site but is missing from PAGES`);
  }
});

test("the footer is a contentinfo landmark with an accessible name, after the content in document order", async () => {
  // A detail page and a list page, so this is not asserted on one layout. Every
  // page now uses the .page-wrapped frame — issue 378 converted the last of the
  // bare-<main> ones — and the footer stays outside it, scoped to the document.
  for (const file of ["index.html", "post.html", "social.html", "agents.html"]) {
    const html = await read(file);
    const page = await loadPage(pageUrl(file));
    const { document } = page;
    try {
      const footers = document.querySelectorAll("footer");
      assert.equal(footers.length, 1, `${file}: exactly one contentinfo landmark`);
      const [footer] = footers;

      // A <footer> is only a contentinfo landmark when it is scoped to the
      // document rather than nested in an article or a section.
      assert.equal(footer.parentNode.tagName, "BODY", `${file}: the footer must be scoped to the document`);

      const name = footer.getAttribute("aria-labelledby");
      assert.ok(name, `${file}: the landmark needs an accessible name`);
      assert.equal(textOf(byId(document, name)), FOOTER_VARIANT.get(file)?.title ?? "About Shiplog", `${file}: the name must be a real heading`);

      // After the content region, in the document — not merely painted below it.
      assert.ok(html.indexOf("</main>") < html.indexOf('<footer class="site-footer"'), `${file}: the footer precedes the content`);
      // And nothing in it borrows tab order: no positive tabindex anywhere.
      for (const node of footer.querySelectorAll("a,button,input,select,textarea")) {
        const tabindex = node.getAttribute("tabindex");
        assert.ok(tabindex === null || Number(tabindex) <= 0, `${file}: ${node.id} carries tabindex="${tabindex}"`);
      }
    } finally {
      page.restore();
    }
  }
});

test("the footer names the log as the product before it names the other tools (#2711)", async () => {
  // The band used to open on what a visitor could do here — spend analysis, a
  // prompt check, decisions and releases — three errands in a row with the
  // product unnamed. A reader who meets Shiplog only in this block now reads
  // what it is first, and reads the other tools as tools.
  const page = await loadPage(pageUrl("index.html"));
  const { document } = page;
  try {
    const identity = textOf(document.querySelector(".site-footer-identity"));
    const [opening, tools] = identity.split(". ");
    assert.match(opening, /^Shiplog is a decision and release log/, "the first sentence must define the product");
    // The log is three verbs, not a noun: what it keeps is why the link holds.
    for (const act of ["records a decision", "tracks the release", "keeps the two linked"])
      assert.ok(opening.includes(act), `the definition must say the log "${act}"`);
    assert.ok(!opening.includes("On this site you can"), "the errand list must not be the opening sentence");

    // Everything but the product is named as separate from it — the boundary
    // the home page's own directory draws, in the footer's words. The exceptions
    // are built from the rows the directory leaves unmarked, so the band cannot
    // exempt a row the directory marks, or miss one it does not (#2746, #2881).
    assert.equal(`${tools}.`, SEPARATE_SENTENCE,
      `the second sentence must demote every destination the directory marks separate: ${tools}`);
    assert.match(tools, /is a separate lab tool, not part of Shiplog$/,
      "the second sentence must say the tools are not the product");

    // And the band still points at the product's own audience, not an AI bill.
    assert.match(PITCH, /have to explain why something shipped/, "the pitch must name the log's audience");
    assert.ok(!PITCH.includes("AI bill"), "the audience is no longer defined by a spend report");
  } finally {
    page.restore();
  }
});

// A reader who arrives on a deep link — a release, a post, a profile — reads the
// page they asked for and then this band. Before #1734 the band told them what
// they could do here and who runs it, but never whose problem Shiplog solves,
// and the one page that shows it working was a row in the list like any other.
test("the About block says who Shiplog is for, and reaches the worked decision in one click", async () => {
  // Every shared-footer surface, including Prompt coach, Social, People and Agent observatory.
  for (const file of PAGES) {
    const html = await read(file);
    const page = await loadPage(pageUrl(file));
    const { document } = page;
    try {
      const pitches = document.querySelectorAll(".site-footer-pitch");
      assert.equal(pitches.length, 1, `${file}: one pitch, not two`);
      const [pitch] = pitches;
      assert.equal(pitch.tagName, "P");
      assert.equal(textOf(pitch), `${PITCH} ${PITCH_LINK}.`, `${file} sells Shiplog in its own words`);

      // It names the audience and it points. It does not re-answer the question
      // the home page answers: no amount, no percentage, no recommended action.
      assert.match(PITCH, /engineering teams/, "the pitch must say who Shiplog is for");
      for (const restated of [/\d/, /%/, /\$/, /recoverable/i, /Pilot lower-cost routing/i, /Atlas Platform/i]) {
        assert.doesNotMatch(textOf(pitch), restated, `${file}: the pitch restates the answer it should point at`);
      }
      // And no claim the site cannot show — the same bar the identity keeps.
      for (const claim of [/customers?\b/i, /\bclients?\b/i, /trusted by/i, /uptime/i, /\brevenue\b/i, /teams like yours/i]) {
        assert.doesNotMatch(textOf(pitch), claim, `${file}: the pitch claims ${claim}`);
      }

      // One click to a Shiplog example that shows its linked release.
      const link = pitch.querySelectorAll("a")[0];
      assert.ok(Boolean(link), `${file}: the pitch must link the worked decision`);
      assert.equal(link.tagName, "A");
      assert.equal(textOf(link), "See an example decision and the release it shaped");
      assert.equal(link.getAttribute("href"), "/decision.html?id=demo-queue");
      assert.doesNotMatch(textOf(document.querySelector("#site-footer")), /See the worked decision in AI FinOps/);
      assert.ok(textOf(document.querySelector(".site-footer-identity")).includes(
        "Every destination except Home, Decision log, and Releases is a separate lab tool, not part of Shiplog."));
      assert.equal(link.getAttribute("href"), PITCH_HREF);
      assert.equal(pitch.querySelectorAll("a").length, 1, `${file}: one pointer, not a second site map`);
      assert.ok(tabSequence(document).includes(link), `${file}: the pointer must be keyboard reachable`);
      assert.ok(html.includes(`<a href="${PITCH_HREF}">`), `${file}: the pointer must carry the decision URL`);

      // After the heading, before the list: it sells, then it directs. Asserted
      // on the document's own order, which is what a reader and a screen reader
      // both receive.
      const at = (needle) => html.indexOf(needle);
      assert.ok(at('class="site-footer-title"') < at("site-footer-pitch"), `${file}: the pitch precedes the About heading`);
      assert.ok(at('class="site-footer-identity"') < at("site-footer-pitch"), `${file}: the pitch displaces the identity paragraph`);
      assert.ok(at("site-footer-pitch") < at("site-footer-demos"), `${file}: the pitch follows the destination list`);
      // It is a paragraph of the band, not a row of the map.
      assert.equal(pitch.parentNode.getAttribute("class"), "site-footer-inner", `${file}: the pitch is nested somewhere new`);

      // The list is untouched: every destination, the same links, in the same
      // order, and the provenance sentence still renders word for word.
      const items = document.querySelector(".site-footer-demos").querySelectorAll("li");
      assert.equal(items.length, DEMOS.length, `${file}: the destination list changed length`);
      for (const [index, demo] of DEMOS.entries()) {
        assert.equal(textOf(items[index].querySelectorAll("a")[0]), demo.label, `${file}: destination ${index} changed`);
      }
      assert.equal(textOf(document.querySelector(".site-footer-identity")), IDENTITY, `${file}: the identity paragraph changed`);
      assert.match(textOf(document.querySelector(".site-footer-identity")),
        /Shiplog is a demonstration product, built and operated by Wawalu/,
        `${file}: the provenance sentence must survive`);
    } finally {
      page.restore();
    }
  }
});

test("the shared footer's example decision displays its linked release", async (t) => {
  const document = parseHtml(await read("coach.html"));
  const href = document.querySelector(".site-footer-pitch").querySelector("a").getAttribute("href");
  const target = new URL(href, "https://shiplog.test");
  assert.equal(target.pathname, "/decision.html");
  const page = await loadPage(pageUrl(target.pathname.slice(1)), {
    location: { search: target.search },
  });
  t.after(() => page.restore());
  await initDecisionDetail();
  const detail = page.document.querySelector("#decision-detail");
  assert.equal(detail.getAttribute("aria-busy"), "false");
  assert.match(textOf(detail), /Adopt a durable job queue/);
  assert.ok(textOf(detail).includes(EXAMPLE_LABEL));
  const release = detail.querySelector('a[href="/release.html?id=demo-r-1-3-0"]');
  assert.ok(release, "the destination decision must link to its release");
  assert.match(textOf(release), /Throughput and latency/);
});

test("the pitch is one sentence and a pointer, in the words the site already uses", async () => {
  // Two sentences at most, and the first is the home page's framing said
  // shorter: the footer points, the home page explains. A footer that repeated
  // the hero would print the same sentence twice on the page that carries both.
  assert.equal(PITCH.split(/(?<=\.)\s+/).length, 1, "the pitch is one sentence");
  assert.ok(PITCH.split(/\s+/).length <= 20, `the pitch runs to ${PITCH.split(/\s+/).length} words`);
  assert.doesNotMatch(PITCH, /powerful|seamless|unlock|leverage|central hub|best-in-class|simply/i, "the pitch uses filler");

  const hero = textOf(parseHtml(await read("index.html")).querySelector(".hero-finops"));
  assert.equal(PITCH_LINK, "See an example decision and the release it shaped");
  assert.ok(!hero.includes(PITCH), "the pitch must not be the home page's hero sentence pasted into the footer");
  assert.ok(PITCH.split(/\s+/).length < hero.split(/\s+/).length, "the footer points, the home page explains");
});

test("the footer is a site map: every destination the navigation offers, each one a link", async () => {
  const page = await loadPage(pageUrl("index.html"));
  const { document } = page;
  try {
    const list = document.querySelector(".site-footer-demos");
    assert.equal(list.tagName, "UL", "the destinations must be a real list, so a screen reader gets the count");
    const items = [...list.querySelectorAll("li")];
    assert.equal(items.length, DEMOS.length, "one row per destination");

    // Every door the navigation offers, named exactly once. This band is the
    // only directory on the pages whose body carries none, so a surface missing
    // here is a surface a visitor has to guess at.
    // A row the navigation has no door for is the one exception, and it has to
    // declare itself: `filedUnder` names the destination src/site-nav.js files
    // it inside, and the two tables are checked against each other there too.
    const navLabels = SITE_NAV.filter((link) => link.label !== "Home").map((link) => link.label);
    const sorted = (labels) => [...labels].sort();
    const filed = DEMOS.filter((demo) => demo.filedUnder);
    assert.deepEqual(sorted(DEMOS.filter((demo) => !demo.filedUnder).map((demo) => demo.label)), sorted(navLabels),
      "the band must name each navigation destination exactly once, by the name the navigation uses");
    for (const demo of filed) {
      const parent = SITE_NAV.find((link) => link.label === demo.filedUnder);
      assert.ok(parent?.section?.includes(demo.href),
        `the navigation does not file "${demo.label}" under ${demo.filedUnder}`);
      assert.ok(!navLabels.includes(demo.label),
        `"${demo.label}" has a door in the navigation now, so it is not filed under anything`);
    }

    // And no destination is described twice: a reader meeting one name on two
    // rows has to work out whether they are two places.
    const hrefs = [...list.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    assert.equal(new Set(hrefs).size, hrefs.length, "a destination is linked twice in the band");

    // One door per name. src/site-footer.js repeats the hrefs rather than
    // importing src/site-nav.js — that file is 6 KB and this module is in every
    // page's initial payload — so the two tables are compared here instead,
    // where it costs a visitor nothing.
    for (const demo of DEMOS) {
      const destination = SITE_NAV.find((link) => link.label === demo.label);
      if (destination) {
        assert.equal(demo.href, destination.href,
          `the footer sends "${demo.label}" somewhere the navigation does not`);
      }
      // Root-relative, the convention every cross-page link in src/site-nav.js
      // uses: this band ships on every page, and a bare relative path would
      // resolve against a page in a subdirectory instead of against the site.
      assert.ok(demo.href.startsWith("/"), `"${demo.label}" must resolve from any page depth`);
    }

    // Every row is a link, and every link is reachable from the keyboard: a
    // name a reader cannot follow is a name they have to go and find in the
    // header for themselves.
    const stops = tabSequence(document);
    // One link per destination and no more: every row is one door, including
    // the row the navigation files inside another one.
    assert.equal(list.querySelectorAll("a").length, DEMOS.length,
      "every destination must be followable");
    for (const [index, demo] of DEMOS.entries()) {
      const link = items[index].querySelector("a");
      assert.equal(textOf(link), demo.label, `${demo.label} must be the linked text, and named first in its row`);
      assert.equal(link.getAttribute("href"), demo.href);
      assert.ok(stops.includes(link), `${demo.label} must be keyboard reachable`);
    }
    const decisionsRow = items[DEMOS.findIndex((demo) => demo.label === "Decision log")];
    assert.match(textOf(decisionsRow), /^Decision log — start here: /, "the list must say where to start");
    assert.match(textOf(items[0]), /^Decision log/, "Shiplog's own rows lead the list");

    // A site map, not an essay. The rule used to be a flat eight-word cap, which
    // said "shorter" by picking a number; it is stated against the thing it
    // actually protects now — the footer points, the home page explains, so a
    // row may never be longer than the home page's sentence for that surface.
    // Two rows carry more words than they used to because the facts they had
    // dropped belong in both maps: where Paint's PNG goes, and what order
    // People's posts come in. The marker on the Decisions row is the order signal,
    // not purpose copy, so it is counted separately.
    const guideRows = [...document.querySelector(".site-guide").querySelectorAll("li")];
    // The page the navigation files under Prompt coach is explained on the home
    // page too, in the coach entry's companion paragraph rather than in the
    // directory. That is the sentence its row has to stay shorter than, so it
    // is looked up where the home page actually writes it.
    const guideSentence = (demo) => {
      const row = guideRows.find((entry) => entry.querySelector(`a[href="${demo.href}"]`));
      if (row) return textOf(row).slice(demo.label.length).trim();
      const companion = demo.filedUnder ? textOf(document.querySelector(".coach-entry-companion")) : "";
      assert.ok(companion.includes(COACH_COMPANION_SENTENCE),
        `the home page no longer explains ${demo.label}`);
      return COACH_COMPANION_SENTENCE;
    };
    for (const demo of DEMOS) {
      const words = demo.purpose.split(/\s+/).length;
      const explained = guideSentence(demo).split(/\s+/).length;
      assert.ok(words <= explained,
        `"${demo.label}" runs to ${words} words against the home page's ${explained}`);
      assert.ok(words <= 16, `"${demo.label}" runs to ${words} words of purpose`);
      assert.doesNotMatch(demo.purpose, /powerful|seamless|unlock|leverage|central hub/i, `"${demo.label}" uses filler`);
    }

    // Every row a fragment. Rows used to be word for word the home page's
    // sentence for that surface, so the home page printed the same eight
    // sentences twice and every other page carried an essay. Social used to be
    // the standing exception — it carried a whole sentence, opening by naming
    // the destination its own link had just named — and it is a fragment like
    // the rest now. People is the deliberate exception: its card used to add "The
    // picker is on the page", which describes the page's furniture rather than
    // what a visitor does there, so the card now says exactly what this band
    // says.
    const SHARED = ["People"];
    for (const demo of DEMOS) {
      assert.doesNotMatch(demo.purpose, /[.!?]$/, `"${demo.label}" is written as a sentence`);
      if (SHARED.includes(demo.label)) {
        assert.equal(asFragment(guideSentence(demo)), demo.purpose,
          `${demo.label}'s home page card and this band describe it in different words`);
        continue;
      }
      const repeats = textOf(items.find((row) => textOf(row).startsWith(demo.label))).includes(guideSentence(demo));
      assert.ok(!repeats, `${demo.label} repeats the home page's sentence in the footer`);
    }

    // And it is the same list on every page, including the one whose footer
    // swaps the contact form for a pointer.
    for (const file of PAGES) {
      const html = await read(file);
      for (const demo of DEMOS) {
        assert.ok(html.includes(`<a href="${demo.href}">${demo.label}</a> — `), `${file} is missing "${demo.label}"`);
      }
      assert.ok(html.includes('<li><a href="/evolution.html">AI FinOps</a>'), `${file} is missing the way in`);
    }

    // Neither surface may sell the analysis without saying where it happens.
    // The AI FinOps row is a fragment now, but this clause is a promise about
    // where a visitor's export is read, so it survives the trim on both.
    const guideRow = guideRows.find((row) => row.querySelector('a[href="/evolution.html"]'));
    const finopsRow = items[DEMOS.findIndex((demo) => demo.href === "/evolution.html")];
    for (const row of [finopsRow, guideRow])
      assert.match(textOf(row), /provider export in this browser tab/,
        "the AI FinOps destination must preserve its local-analysis disclosure");
    // The home page's own row still names the action; the footer points, and
    // the page it points at does the promising.
    assert.match(textOf(guideRow), /where to act first on your AI spend/,
      "the home page's directory must name the action AI FinOps gives a visitor");
  } finally {
    page.restore();
  }
});

// The site had two maps of itself — this band and the home page's "Where
// everything is" directory — and they disagreed about what a destination was
// for, not merely about how to say it. Paint's band row dropped the reason Paint
// exists; People's dropped the display name and the order; Social was described
// three different ways on four surfaces. These two tests assert the invariant
// rather than the eight strings: the strings are copy and may be rewritten, but
// a reader must never meet two answers to the same question.
test("the About Shiplog band reads the same on every page of the site", async () => {
  // Rendered text, not markup: that is what a reader receives, and the band is
  // hand-embedded in sixteen static documents, which is exactly how a wording
  // lands on one page and not the fifteen others. The contact half is not
  // compared — one page swaps it for a pointer at its own form, by design.
  const rendered = [];
  for (const file of PAGES) {
    const document = parseHtml(await read(file));
    rendered.push([file, [
      textOf(document.querySelector(".site-footer-identity")),
      textOf(document.querySelector(".site-footer-pitch")),
      textOf(document.querySelector(".site-footer-demos")),
    ].join(" ")]);
  }
  const [[first, expected]] = rendered;
  for (const [file, text] of rendered) {
    assert.equal(text, expected, `${file} describes the site differently from ${first}`);
  }
  // And it is the band, not an empty one that trivially matches everywhere.
  for (const demo of DEMOS) assert.ok(expected.includes(demo.purpose), `the band lost "${demo.label}"`);
  assert.ok(expected.includes(PITCH), "the band lost the sentence that says who Shiplog is for");
});

// The description a fragment and a card may differ in, and nothing else: the
// band lists fragments, the home page's directory lists sentences.
const asFragment = (text) => text.replace(/\.$/, "").replace(/^./, (first) => first.toLowerCase());

// The home page's explanation of the one destination its directory does not
// carry a row for. It sits in the coach entry's companion paragraph, and the
// band's row for that page must stay shorter than it and never repeat it.
const COACH_COMPANION_SENTENCE = "It runs the same rubric over that export in this browser tab, then names the one habit worth changing first and whether it is moving.";

test("Social's homepage directory explains publishing, while a permalink explains the specific post", async () => {
  // The homepage explains publishing; the compact site-wide band points to the
  // feed. The permalink identifies the specific item a visitor opened.
  const PURPOSE = DEMOS.find((demo) => demo.label === "Social").purpose;

  // A verb first, and never the destination's own name: the link says "Social"
  // one character earlier on every surface this text lands on.
  assert.match(PURPOSE, /^read /, "the Social row must open with what a visitor does");
  assert.doesNotMatch(PURPOSE, /^social\b/i, "the Social row repeats the name of the link beside it");

  const guide = parseHtml(await read("index.html")).querySelector(".site-guide");
  const card = [...guide.querySelectorAll("li")].find((row) => row.querySelector('a[href="/social.html"]'));
  assert.ok(Boolean(card), "the home page's directory must name Social");
  const cardText = textOf(card).slice("Social".length).trim();
  assert.doesNotMatch(cardText, /^Social\b/, "the home page's card repeats the name of the link beside it");
  assert.equal(cardText, "Read posts and images, or publish your own post under a display name.");

  // The permalink's standing copy is post-specific and does not repeat the
  // generic feed description beside it.
  const permalink = parseHtml(await read("post.html")).querySelector("#main-content");
  assert.ok(textOf(permalink).includes("Posts labeled “Example post” are invented to show how Social works; they use no customer or production data."));
  assert.equal(textOf(permalink).includes(PURPOSE), false,
    "the post permalink repeats the generic Social description beside the post-specific explanation");

  // The band, on the page a reader is most likely to meet it cold.
  const band = parseHtml(await read("social.html")).querySelector(".site-footer-demos");
  assert.ok(textOf(band).includes(PURPOSE), "the band states what a visitor does on Social");

  // Social's own intro is not a directory row and carries what no row does:
  // when to open People instead, and what the posts above it are made of. It
  // stopped defining the feed (#2648) — the hero's tagline and this band's row
  // say what a visitor does here and what the posts are, and the intro said it a
  // third time one screen under both. It never called the feed a "demo" one
  // either: the eyebrow and the demo-data sentence carry that.
  // Named rather than counted: the hero also carries the "Ask about Shiplog"
  // description (#2556), so the intro is not the third paragraph any more. What
  // the posts are made of is stated by quoting the marker the invented ones
  // print rather than by naming a set the reader has to pick out (#2683).
  const intro = textOf(parseHtml(await read("social.html")).querySelector(".social-feed-intro"));
  for (const fact of ["People", "Open post", "Example post"]) {
    assert.ok(intro.includes(fact), `Social's intro no longer tells a first-time visitor about ${fact}`);
  }

  // And no page says it twice. The band used to carry that intro sentence byte
  // for byte, so Social's own page printed it twice, one screen apart; Social's
  // copy of it is gone now, and the band's row is the page's one telling.
  const PASTED = "is a shared feed of short posts about shipped work";
  for (const file of PAGES) {
    const times = (await read(file)).split(PASTED).length - 1;
    assert.ok(times <= 1, `${file} carries the same Social sentence ${times} times`);
  }
  assert.equal((await read("social.html")).split(PASTED).length - 1, 0,
    "Social's own page defines the feed again, beside the band row that already does");

  // The wordings this replaces, retired everywhere rather than left in a corner.
  for (const file of PAGES) {
    const html = await read(file);
    for (const retired of [
      "read short demo posts, images optional", "the team's shared demo feed",
      "crop or draw, then export a PNG", "hand it to a Social post yourself",
      "about the work the team ships",
    ]) assert.ok(!html.includes(retired), `${file} still says "${retired}"`);
  }
});

// #2288: Social said its posts were about "what the team ships" and never said
// which team. The invented example posts and a post a visitor publishes are both
// about shipped work, so the three places Social is described say that, in the
// same two words, on the pages as a visitor is served them — scripts and all.
test("Social's description, its directory row and its follow-up topic all say shipped work", async () => {
  const PHRASE = "shipped work";
  const RETIRED = "the team ships";
  const PURPOSE = DEMOS.find((demo) => demo.label === "Social").purpose;
  const TOPIC_LINE = `This request is sent about the ${FOLLOW_UP_TOPICS.follow_up_social}.`;
  assert.ok(PURPOSE.includes(PHRASE), "the directory's Social row must say what the posts are about");
  assert.ok(FOLLOW_UP_TOPICS.follow_up_social.endsWith(`— ${PURPOSE}`),
    "after the dash, the Social follow-up topic must be the directory's Social row word for word");

  // Every page's directory, as authored: the source row, and never the old words.
  for (const file of PAGES) {
    const html = await read(file);
    assert.ok(html.includes(`<a href="/social.html">Social</a> — ${PURPOSE}. ${SEPARATE_TOOL}</li>`), `${file}: the directory's Social row`);
    assert.equal(html.includes(RETIRED), false, `${file} still says "${RETIRED}"`);
  }

  const paintedFooter = (document, file) => {
    const row = [...document.querySelector(".site-footer-demos").querySelectorAll("li")]
      .find((item) => item.querySelector('a[href="/social.html"]'));
    assert.ok(Boolean(row) && textOf(row).includes(PURPOSE), `${file}: the painted directory's Social row`);
    assert.equal(shownText(document, "site-footer-topic-note"), file === "post.html" ? `This request is sent about the ${POST_FOLLOW_UP_TOPIC}.` : TOPIC_LINE, `${file}: the painted follow-up topic line`);
    assert.ok(TOPIC_LINE.includes(PHRASE));
    assert.equal(textOf(document.documentElement).includes(RETIRED), false, `${file} paints "${RETIRED}"`);
  };

  const social = await loadPage(pageUrl("social.html"), {
    routes: { "/social-demo-data.json": { posts: [] }, "/api/social-posts?limit=100": { posts: [] } },
  });
  // The feed polls on a timer that would outlast the test.
  const timers = [];
  const realSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const handle = realSetInterval(...args);
    timers.push(handle);
    return handle;
  };
  try {
    await importPageModule("/social-page.js");
    await importPageModule("/site-footer-page.js");
    const { document } = social;
    await waitFor(() => document.documentElement.dataset.shiplogSocial === "ready", "Social finished its first load");
    // The painted intro opens on where to go instead: what the feed holds is the
    // hero's and this band's row's to say, and the intro stopped repeating it
    // (#2648). The page description still carries the phrase for a search result.
    assert.match(textOf(document.querySelector(".social-feed-intro")),
      /^Select the display name on an image post to open People with that name’s image posts\./);
    assert.ok(document.querySelector('meta[name="description"]').getAttribute("content").includes(`about ${PHRASE}, images optional`));
    paintedFooter(document, "social.html");
  } finally {
    globalThis.setInterval = realSetInterval;
    for (const handle of timers) clearInterval(handle);
    social.restore();
  }

  const post = await loadPage(pageUrl("post.html"), { location: { search: "?id=p-image" } });
  try {
    globalThis.fetch = async (url) => {
      if (String(url) !== "/social-demo-data.json") throw new Error(`Unexpected request: ${url}`);
      return { ok: true, status: 200, json: async () => ({ posts: [{
        id: "p-image", author: "Mina Okafor", body: "Focus rings landed everywhere.", caption: "The middle card, ringed.",
        createdAt: "2026-07-14T09:00:00.000Z", likes: 3, comments: 1,
        image: { src: "/media/focus-ring.svg", alt: "A card wrapped in a blue focus ring", width: 1200, height: 900 },
      }] }) };
    };
    await importPageModule("/post-page.js");
    await importPageModule("/site-footer-page.js");
    await waitFor(() => post.document.documentElement.dataset.shiplogPostDetail === "ready", "the post page settled");
    paintedFooter(post.document, "post.html");
  } finally {
    post.restore();
  }
});

test("a page the navigation files under a destination still gets a door of its own here", async () => {
  // Personal AI history has no door in the header: src/site-nav.js files it
  // inside Prompt coach's section. It used to be a clause hanging off the
  // Prompt coach row of this band, which named the capability without giving it
  // a door either — so the band is where it gets one, as a row like the rest.
  const page = await loadPage(pageUrl("index.html"));
  const { document } = page;
  try {
    const items = [...document.querySelector(".site-footer-demos").querySelectorAll("li")];
    for (const demo of DEMOS.filter((entry) => entry.filedUnder)) {
      const index = DEMOS.indexOf(demo);
      const row = items[index];
      const link = row.querySelector("a");
      // Boolean, never the node: a failed assert on a parsed element inspects
      // the whole page and takes the suite with it.
      assert.ok(Boolean(link), `"${demo.label}" must be followable from its own row`);
      // Character for character the name the home page and the page's own title
      // use. One name per concept, everywhere.
      assert.equal(textOf(link), demo.label);
      assert.equal(link.getAttribute("href"), demo.href);
      assert.ok(tabSequence(document).includes(link), `${demo.label} must be keyboard reachable`);
      // A real anchor in the flow of the list, not a control the band paints.
      assert.equal(link.tagName, "A");
      assert.equal(row.tagName, "LI");

      // Beside the destination the navigation files it under, and directly
      // after it: the reader who wanted the coach meets it on the next line.
      assert.equal(textOf(items[index - 1]).startsWith(demo.filedUnder), true,
        `${demo.label} must follow ${demo.filedUnder} in the list`);
      // And that destination describes only itself now.
      assert.equal(textOf(items[index - 1]).includes(demo.label), false,
        `the ${demo.filedUnder} row still describes ${demo.label} as well`);
      assert.equal(items[index - 1].querySelectorAll("a").length, 1,
        `the ${demo.filedUnder} row still carries a second door`);

      // And it must not repeat the home page's sentence for that surface.
      assert.ok(!textOf(row).includes("It runs the same rubric over that export"),
        `${demo.label} repeats the home page's sentence in the footer`);
    }

    // The name the site uses for it, on the page itself and on the home page.
    const historyLinks = [...document.querySelectorAll('a[href="/personal-history.html"]')];
    assert.ok(historyLinks.some((node) => textOf(node).includes("Personal AI history")),
      "the home page must name the surface the footer names");
    assert.match(await read("personal-history.html"), /<title>Personal AI history · Shiplog<\/title>/,
      "the page must carry the name the footer sends a reader to");

    // The reassurance is the AI FinOps row's, one line away: a reader is told
    // where their export is read before they hand one over. Byte for byte on
    // every page, because the band is hand-embedded in each document.
    for (const file of PAGES) {
      const html = await read(file);
      assert.ok(html.includes(
        '<li><a href="/personal-history.html">Personal AI history</a> — grade your assistant export in this browser tab. Separate lab tool.</li>'),
      `${file} is missing the "Personal AI history" row`);
      assert.ok(html.includes(
        '<li><a href="/coach.html">Prompt coach</a> — grade a prompt, then revise and grade again. Separate lab tool.</li>'),
      `${file}: the Prompt coach row still carries more than the coach`);
    }
  } finally {
    page.restore();
  }
});

// The same words for the same file, different words for a different one.
//
// The band names two files a visitor might hand over, one line apart: AI FinOps
// reads a provider billing export, Personal AI history reads a personal
// assistant export. Both clauses used to end "your export in this browser tab",
// so the two surfaces read as one feature wanting one file. The pages disagree —
// personal-history.html asks for "your own assistant export" and refuses a file
// that is neither a conversation export nor a prompt log — and this band is the
// site's most repeated prose, so it is where a first-time visitor picks the
// wrong idea up. The rule is the invariant, not the string: no two clauses may
// name the file they read with the same words.
test("the About Shiplog band names a different file for each surface that reads one", async () => {
  const history = DEMOS.find((demo) => demo.label === "Personal AI history");
  assert.doesNotMatch(history.purpose, /your export/,
    "the Personal AI history clause names its file the way AI FinOps names a different one");
  assert.match(history.purpose, /in this browser tab$/,
    "the clause must keep the promise its neighbour makes, in its neighbour's words");
  // What it does with the file, not merely that it opens one.
  assert.doesNotMatch(history.purpose, /^reads /,
    "the clause must say what Personal AI history does with what it reads");

  // Rendered, on the five surfaces the report names and every other page too:
  // the band is hand-embedded per document, which is how one page keeps an old
  // wording. The file phrase is the two words in front of the shared promise.
  const FILE = /(\w+ \w+) in this browser tab/g;
  const surfaces = new Set(["social.html", "profile.html", "post.html", "coach.html", "releases.html", ...PAGES]);
  for (const file of surfaces) {
    const band = textOf(parseHtml(await read(file)).querySelector(".site-footer-demos"));
    const named = [...band.matchAll(FILE)].map(([, phrase]) => phrase);
    assert.ok(named.length >= 2, `${file} lost a clause that says where a file is read`);
    assert.equal(new Set(named).size, named.length,
      `${file} calls two different files "${named.join('" and "')}"`);
    assert.ok(band.includes(history.purpose), `${file} is missing the Personal AI history clause`);
  }
});

// One name per concept, one sentence shape. The home page and Releases call the
// decision record "the log", so the Decisions row does too, and "history" is left
// naming the one destination that has it in its name. Every row this issue
// touched opens on what a visitor does there, like the rows around it.
test("the directory says history only in the Personal AI history row, and each row opens on a verb", async () => {
  const verbs = { "Personal AI history": "grade ", "Decision log": "record ", Releases: "see " };
  for (const [label, verb] of Object.entries(verbs)) {
    const { purpose } = DEMOS.find((demo) => demo.label === label);
    assert.ok(purpose.startsWith(verb), `the ${label} row opens "${purpose}" instead of "${verb}…"`);
  }
  assert.equal(DEMOS.find((demo) => demo.label === "Decision log").purpose,
    "record a decision, then link it to the release it shaped");
  // The Releases follow-up names its page in the directory's words, word for word.
  assert.equal(FOLLOW_UP_TOPICS.follow_up_releases,
    `Releases page — ${DEMOS.find((demo) => demo.label === "Releases").purpose}`);

  for (const file of PAGES) {
    const html = await read(file);
    const rows = [...parseHtml(html).querySelector(".site-footer-demos").querySelectorAll("li")].map(textOf);
    const saying = rows.filter((row) => /\bhistory\b/i.test(row)).map((row) => row.split(" — ")[0]);
    assert.deepEqual(saying, ["Personal AI history"], `${file}: "history" names more than one directory row`);
    for (const retired of ["search the history", "grades your assistant export", "— every release and its linked"]) {
      assert.ok(!html.includes(retired), `${file} still says "${retired}"`);
    }
  }
});

// #2295: the home page, the evaluation brief and the pilot scorecard all sell a
// decision and release log, and this band told every page's reader to begin with
// AI FinOps. One answer about where to begin, on every page, as authored and as
// painted once the footer entry has run. Only the marker moved.
test("every page's directory says start here once, on Decisions, and AI FinOps still says what it does", async () => {
  const decisions = DEMOS.find((demo) => demo.label === "Decision log");
  const finops = DEMOS.find((demo) => demo.label === "AI FinOps");
  assert.deepEqual(DEMOS.filter((demo) => demo.note).map((demo) => demo.label), ["Decision log"]);
  assert.equal(decisions.purpose, "record a decision, then link it to the release it shaped");
  assert.equal(finops.purpose, "score your provider export in this browser tab");
  const HREFS = ["/", "/releases.html", "/evolution.html", "/coach.html", "/personal-history.html",
    "/social.html", "/profile.html", "/paint/", "/agents.html"];
  assert.deepEqual(DEMOS.map((demo) => demo.href), HREFS, "the directory's doors changed");
  assert.equal(DIRECTORY_SUMMARY, "Where else to go in the lab");

  const directory = (document, where) => {
    const lists = document.querySelectorAll(".site-footer-demos");
    assert.equal(lists.length, 1, `${where}: one directory`);
    const rows = [...lists[0].querySelectorAll("li")];
    assert.deepEqual(rows.map((row) => row.querySelectorAll("a")[0].getAttribute("href")), HREFS,
      `${where}: the directory's doors changed`);
    assert.equal((textOf(lists[0]).match(/start here/gi) ?? []).length, 1, `${where}: "start here" is not said exactly once`);
    const marked = rows.filter((row) => /start here/i.test(textOf(row)));
    assert.equal(textOf(marked[0]), `Decision log — start here: ${decisions.purpose}. ${PART_OF_SHIPLOG}`, `${where}: the marker is not on Decisions`);
    assert.equal(textOf(rows[HREFS.indexOf("/evolution.html")]), `AI FinOps — ${finops.purpose}. ${SEPARATE_TOOL}`,
      `${where}: the AI FinOps row`);
    const summary = document.querySelectorAll("#site-footer-directory-summary");
    if (summary.length) {
      // #3092: the footer list and the top navigation are two different sets of
      // nine, so a count here implied one of them was complete. No number at all.
      assert.equal(textOf(summary[0]), "Where else to go in the lab", `${where}: the folded directory's heading`);
      assert.doesNotMatch(textOf(summary[0]), /\d/, `${where}: the folded directory's heading counts again`);
    }
  };

  for (const file of PAGES) {
    const html = await read(file);
    assert.ok(html.includes(`<a href="/">Decision log</a> — start here: ${decisions.purpose}. ${PART_OF_SHIPLOG}</li>`), `${file}: the authored Decisions row`);
    assert.ok(!html.includes("AI FinOps</a> — start here"), `${file} still starts a visitor at AI FinOps`);
    directory(parseHtml(html), `${file} as authored`);

    const page = await openFooterPage(file);
    try {
      directory(page.document, `${file} as painted`);
    } finally {
      page.restore();
    }
  }
});

// #2722: the band said AI FinOps and Prompt coach "are separate tools hosted in
// the same lab, not part of Shiplog", and the directory two paragraphs below it
// was headed "Where else to go on Shiplog" over a list of nine destinations that
// included both of them, plus Personal AI history and Agent observatory. One of
// the two had to be wrong on every page of the site. The heading names the lab as
// what holds the destinations now, and the four rows the band excludes say so in
// their own rendered text — one wording, SEPARATE_TOOL, so no page can soften it
// into "also on Shiplog". The count clause and the list are untouched: nothing was
// added, removed, or reordered, because the contradiction was in the labels.
// #2881: Social, People and Paint said "not part of Shiplog" in their own headers
// and went unmarked here, beside Decision log and Releases. They carry the mark
// now, and the mark and the band share one phrase: "separate lab tool".
test("the directory is headed by the lab, and every destination outside Shiplog says so", async () => {
  const SEPARATE = ["AI FinOps", "Prompt coach", "Personal AI history", "Social", "People", "Paint", "Agent observatory"];
  assert.deepEqual(DEMOS.filter((demo) => demo.separate).map((demo) => demo.label), SEPARATE,
    "the rows the About band excludes from Shiplog are the rows that must carry the mark");
  // The band's own sentence is what the mark has to agree with, in its words.
  assert.match(IDENTITY, /is a separate lab tool, not part of Shiplog/);
  assert.equal(SEPARATE_TOOL, "Separate lab tool.");
  assert.equal(PART_OF_SHIPLOG, "Part of Shiplog.");
  assert.deepEqual(SHIPLOG_LABELS, ["Decision log", "Releases"]);
  assert.doesNotMatch(DIRECTORY_SUMMARY, /Shiplog/,
    "the heading still puts the nine destinations on Shiplog, which the band denies");
  assert.equal(DIRECTORY_SUMMARY, "Where else to go in the lab");
  // Still one line per destination and nine of them: a label change, not a
  // restructure. The count clause has to equal the rows beneath it.
  assert.equal(DEMOS.length, 9);

  const marked = (document, where) => {
    const rows = [...document.querySelector(".site-footer-demos").querySelectorAll("li")];
    assert.equal(rows.length, DEMOS.length, `${where}: the directory gained or lost a destination`);
    for (const [index, demo] of DEMOS.entries()) {
      const text = textOf(rows[index]);
      // In the row a reader is served, after the purpose — not a colour, an
      // attribute, or a position in the list.
      if (SEPARATE.includes(demo.label)) {
        assert.equal(text, `${demo.label} — ${demo.purpose}. ${SEPARATE_TOOL}`,
          `${where}: the ${demo.label} row must say it is not part of Shiplog`);
      } else {
        assert.equal(text.includes(SEPARATE_TOOL), false,
          `${where}: the ${demo.label} row calls a Shiplog surface a separate tool`);
        // #2923: Shiplog's own rows lead the list and say so, in the same place
        // and shape as the mark on the others.
        assert.equal(index < SHIPLOG_LABELS.length, true, `${where}: the ${demo.label} row does not lead the list`);
        assert.equal(text, `${demo.label} — ${demo.note ? `${demo.note} ` : ""}${demo.purpose}. ${PART_OF_SHIPLOG}`,
          `${where}: the ${demo.label} row must say it is part of Shiplog`);
      }
    }
    assert.equal((textOf(document.querySelector(".site-footer-demos")).match(/Part of Shiplog/g) ?? []).length,
      SHIPLOG_LABELS.length, `${where}: "Part of Shiplog." is not on exactly Shiplog's own rows`);
    assert.equal((textOf(document.querySelector(".site-footer-demos")).match(/Separate lab tool/g) ?? []).length,
      SEPARATE.length, `${where}: the mark is not on exactly the seven destinations`);
    assert.doesNotMatch(textOf(document.querySelector("#site-footer")), /tool in the lab|Wawalu Lab project/,
      `${where}: the footer still uses a retired name for a separate lab tool`);
  };

  for (const file of PAGES) {
    const html = await read(file);
    assert.equal(html.includes("Where else to go on Shiplog"), false,
      `${file} still heads the directory with the wording the About band contradicts`);
    marked(parseHtml(html), `${file} as authored`);
    const page = await openFooterPage(file);
    try {
      marked(page.document, `${file} as painted`);
    } finally {
      page.restore();
    }
  }
});

// #2746: three surfaces answered "is this page part of Shiplog?" and they did
// not agree. The directory marked four destinations "Separate tool in the lab.";
// the About band above it named two of those four; the header filed Social,
// People and Paint behind "More lab tools", which says of them the opposite of
// what their own rows say. The marks are the single answer, and the other two
// surfaces are pinned to them here rather than to a string: promote a tool or
// add one, and the sentence and this test move together or this fails.
// #2881: the band now names the exceptions, not the tools — the unmarked rows.
test("the About band exempts exactly the destinations the directory leaves unmarked (#2746, #2881)", async () => {
  assert.deepEqual(SEPARATE_LABELS,
    ["AI FinOps", "Prompt coach", "Personal AI history", "Social", "People", "Paint", "Agent observatory"]);
  assert.deepEqual(SHIPLOG_LABELS, ["Decision log", "Releases"]);
  assert.equal(EXCEPTION_SERIES, "Home, Decision log, and Releases");

  // Read off the sentence rather than beside it: whichever destinations the band
  // names are the set it is claiming are the product.
  const namedIn = (text) => DEMOS.map((demo) => demo.label).filter((label) => text.includes(label));

  const band = (document, where) => {
    const paragraph = document.querySelector(".site-footer-identity");
    const identity = textOf(paragraph);
    assert.ok(identity.includes(SEPARATE_SENTENCE), `${where}: the band's exceptions are not the rows the directory leaves unmarked`);
    assert.deepEqual(namedIn(identity), SHIPLOG_LABELS,
      `${where}: the band exempts a destination the directory marks separate`);
    for (const label of SEPARATE_LABELS) {
      assert.equal(identity.includes(label), false,
        `${where}: the band names ${label}, which the directory marks as a separate lab tool`);
    }
    // Still one sentence for them, in the band's register, and still text: the
    // band adds no stop to pages whose first screen has no spare tab stop.
    assert.equal(identity.split(". ").length, 3, `${where}: the band is no longer three sentences`);
    assert.equal(paragraph.querySelectorAll("a").length, 0,
      `${where}: the sentence must stay text, not a second site map`);

    // And the header's group says what the marks say, of exactly the rows they
    // say it of (#3206). It is the surface that once contradicted them, so it
    // is asserted beside them, not elsewhere. Personal AI history has no header
    // door; it is filed under Prompt coach.
    const group = document.getElementById("nav-set-demo");
    assert.equal(textOf(group), `${SEPARATE_TOOL.slice(0, -1)}s`, `${where}: the header group was relabelled`);
    for (const label of SHIPLOG_LABELS) {
      assert.equal(textOf(group).includes(label), false, `${where}: the group name claims ${label}`);
    }
    const list = document.querySelector(".site-nav").querySelectorAll("ul")
      .find((ul) => ul.getAttribute("aria-labelledby") === "nav-set-demo");
    assert.deepEqual(list.querySelectorAll("a").map(textOf),
      DEMOS.filter((demo) => demo.separate && !demo.filedUnder).map((demo) => demo.label),
      `${where}: the header files a destination the directory does not mark separate`);
  };

  for (const file of PAGES) {
    const html = await read(file);
    assert.equal(html.includes("More lab tools"), false,
      `${file} still files Shiplog's own destinations under "More lab tools"`);
    band(parseHtml(html), `${file} as authored`);
    const page = await openFooterPage(file);
    try {
      band(page.document, `${file} as painted`);
    } finally {
      page.restore();
    }
  }
});

test("the footer says who runs Shiplog and where, and claims nothing it cannot show", async () => {
  const page = await loadPage(pageUrl("index.html"));
  const { document } = page;
  try {
    const identity = shownText(document, "site-footer");
    assert.match(identity, /Wawalu/, "the footer must name the organisation that operates Shiplog");
    assert.match(identity, /labs\.wawalu\.org/, "the footer must name where this is hosted");
    assert.match(identity, /demonstration/, "the footer must say this is a demonstration product");
    assert.equal(textOf(document.querySelector(".site-footer-identity")), IDENTITY);

    // The proof-point gap is a different piece of work. This band invents none
    // of it: no customer, no usage, no funding, no result, no number at all.
    for (const claim of [
      /customers?\b/i, /\bclients?\b/i, /trusted by/i, /\bfunding\b/i, /\brevenue\b/i,
      /teams like yours/i, /\d+\s*%/, /\$\s*\d/, /\b\d[\d,]{2,}\b/,
    ]) assert.doesNotMatch(identity, claim, `the footer must not make this claim: ${claim}`);
  } finally {
    page.restore();
  }
});

test("the footer form says what submitting asks for, on the page that carries both work-email forms", async () => {
  const page = await loadPage(pageUrl("index.html"));
  const { document } = page;
  try {
    // One sentence between the field and the button — the site's, not this
    // footer's. Pinned whole: a substring match would pass on any prose.
    const note = textOf(byId(document, "site-footer-note"));
    assert.equal(note, FOLLOW_UP_PRIVACY);
    // It names what is sent, who receives it, and that nothing else goes.
    assert.match(note, /work email address you type here/);
    assert.match(note, /Wawalu team that operates Shiplog/);
    assert.match(note, /nothing else on this page is sent/);

    // The control the visitor presses says the same thing the note does.
    const submit = byId(document, "site-footer-panel").querySelector('button[type="submit"]');
    assert.equal(textOf(submit), "Request a follow-up");
    assert.equal(textOf(byId(document, "site-footer-email").labels?.[0]
      ?? document.querySelector('label[for="site-footer-email"]')), "Work email for your follow-up");

    // The button carries no page-specific qualification, so the line outside the
    // panel is what says a follow-up about what — and it is readable before the
    // visitor opens anything.
    assert.equal(textOf(document.querySelector(".site-footer-invitation")), INVITATION);
    assert.match(INVITATION, /Shiplog/);

    // And nothing in this form reads as the field-note sign-up a few sections up.
    const footer = textOf(byId(document, "site-footer"));
    assert.doesNotMatch(footer, /field note|subscrib/i,
      "the contact form must never describe itself as a subscription");
  } finally {
    page.restore();
  }
});

/* ------------------------------ the behaviour ----------------------------- */

/**
 * Stand up a page with its footer wired the way the browser wires it. The two
 * files driven below are the home page and a detail page; neither needs a
 * fixture route, because the footer is the only module imported.
 */
async function openFooterPage(file) {
  const page = await loadPage(pageUrl(file));
  await importPageModule("/site-footer-page.js");
  return page;
}

/**
 * Take over POST /api/leads and record exactly what the page hands the network.
 * Lifted from tests/finops-contact.test.js so both forms are pinned the same way.
 */
function interceptLeads(reply) {
  const passthrough = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    if (url !== "/api/leads") return passthrough(url, options);
    calls.push({ url, options });
    return reply(calls.length);
  };
  return calls;
}

const jsonReply = (body, status = 201) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});

/** Type an address into the form and submit it from the keyboard. */
function submitEmail(document, value) {
  byId(document, "site-footer-intent-pilot")?.click();
  const field = byId(document, "site-footer-email");
  field.value = "";
  field.focus();
  typeText(document, value);
  pressEnter(document);
}

const settled = (document) => waitFor(
  () => ["success", "error"].includes(byId(document, "site-footer-form").dataset.state),
  "the footer submission to settle");

test("the footer initially renders one email field and one request action, with no outcome UI", async () => {
  const page = await openFooterPage("index.html");
  const { document } = page;
  try {
    assert.equal(byId(document, "site-footer-panel").hidden, false);
    // `== null` rather than assert.equal: see tests/follow-up-cta-label.test.js.
    assert.ok(byId(document, "site-footer-open") == null);
    assert.equal(byId(document, "site-footer-form").querySelectorAll('input[type="email"]').length, 1);
    const visibleSubmits = [...byId(document, "site-footer-form").querySelectorAll('button[type="submit"]')]
      .filter((button) => !button.hidden);
    assert.equal(visibleSubmits.length, 1);
    assert.equal(textOf(visibleSubmits[0]), "Request a follow-up");
    assert.ok(tabSequence(document).includes(byId(document, "site-footer-email")));

    assert.equal(byId(document, "site-footer-error").hidden, true);
    assert.equal(byId(document, "site-footer-recovery").hidden, true);
    assert.equal(shownText(document, "site-footer-status"), "");
    assert.equal(byId(document, "site-footer-form").dataset.state, undefined);
    assert.equal(describedBy(document), "site-footer-note");
    assert.equal(byId(document, "site-footer-email").getAttribute("aria-invalid"), null);
  } finally {
    page.restore();
  }
});

test("a submission goes through the shared capture path, and the confirmation says what happens next", async () => {
  const page = await openFooterPage("index.html");
  const { document } = page;
  const calls = interceptLeads((call) => jsonReply({ captured: true, created: call === 1, purpose: "follow_up" }, call === 1 ? 201 : 200));
  try {
    submitEmail(document, TYPED_EMAIL);
    await settled(document);

    // The shared path is /api/leads with a body built from one argument. That is
    // the whole of `postLeadEmail`, and the whole of the claim beside the field.
    assert.equal(calls.length, 1, "one submission must produce exactly one request");
    const [{ url, options }] = calls;
    assert.equal(url, "/api/leads");
    assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), {
      email: TYPED_EMAIL, purpose: "follow_up_homepage", topic: FOLLOW_UP_TOPICS.follow_up_homepage,
    });
    assert.deepEqual(Object.keys(JSON.parse(options.body)), ["email", "purpose", "topic"]);

    assert.equal(byId(document, "site-footer-form").dataset.state, "success");
    const confirmation = shownText(document, "site-footer-status");
    assert.match(confirmation, /^Request sent to the Wawalu team\./);
    assert.match(confirmation, /Your submitted work email was recorded/);
    // Nothing promised that this demo does not do.
    assert.doesNotMatch(confirmation, /business days?|within \d|hours?\b/i);
    // The live region announces it rather than leaving it to the eye alone.
    assert.equal(byId(document, "site-footer-status").getAttribute("aria-live"), "polite");
    assert.equal(byId(document, "site-footer-status").getAttribute("role"), "status");

    // A repeat submission is still a success, and still claims nothing more —
    // but it has to be asked for: the landed request took the form away.
    byId(document, "site-footer-again").click();
    submitEmail(document, TYPED_EMAIL);
    // It opens on the same three words as the first confirmation: the live
    // region announces this sentence alone, out of the context of the button
    // that was pressed, so it has to name which request succeeded.
    await waitFor(
      () => shownText(document, "site-footer-status")
        .startsWith("Request sent to the Wawalu team. That work email was already recorded"),
      "the already-recorded confirmation");
    assert.equal(calls.length, 2);
  } finally {
    page.restore();
  }
});

test("the privacy sentence beside the field is what the request body actually does", async () => {
  const page = await openFooterPage("evolution.html");
  const { document } = page;
  const calls = interceptLeads(() => jsonReply({ captured: true, created: true, purpose: "follow_up" }));
  try {
    assert.equal(shownText(document, "site-footer-note"), FOLLOW_UP_PRIVACY_WITH_NAME);

    submitEmail(document, TYPED_EMAIL);
    await settled(document);

    // The AI FinOps tab is the page with the most on it to leak. Nothing from
    // the page reaches the wire by any route — body, headers, or query string.
    const [{ url, options }] = calls;
    const transmitted = `${url} ${JSON.stringify(options.headers)} ${options.body}`;
    for (const secret of ["evolution", "savings", "7,430", "5,200", "760", "baseline"]) {
      assert.ok(!transmitted.includes(secret), `"${secret}" is page state and must never be in the request`);
    }
  } finally {
    page.restore();
  }
});

/* ------------------------- who answers, and when not ---------------------- */

// Read off the painted page rather than the source, because the source is not
// what a visitor gets: every page embeds this band, and a page whose modules
// rewrite part of it on load would ship a different one to a reader than the
// one tests/follow-up-privacy.test.js reads out of the file. Four pages — the
// home page, the prompt coach (whose entry copy really is replaced on load),
// the page with the most script on it, and a permalink.
const REPLY_PAGES = ["index.html", "coach.html", "evolution.html", "post.html"];

const carryingReply = (root) => root.querySelectorAll("p").filter((node) => textOf(node) === FOLLOW_UP_REPLY);

test("the painted follow-up block says who answers, once, above the button", async () => {
  for (const file of REPLY_PAGES) {
    const page = await openFooterPage(file);
    const { document } = page;
    try {
      const footer = byId(document, "site-footer");
      const painted = carryingReply(footer);
      assert.equal(painted.length, 1, `${file}: the reply sentence is painted ${painted.length} times`);

      // Before the control, so it is read while a visitor is still deciding
      // whether to type an address rather than after they have handed one over.
      const form = byId(document, "site-footer-form");
      const order = form.querySelectorAll("input,p,button");
      const submit = form.querySelector('button[type="submit"]');
      assert.ok(order.indexOf(painted[0]) < order.indexOf(submit),
        `${file}: the reply sentence is painted below the button it should precede`);

      // And beside the sentence it must not have eaten.
      assert.equal(shownText(document, "site-footer-use"), FOLLOW_UP_USE,
        `${file}: the use sentence has drifted on the painted page`);
    } finally {
      page.restore();
    }
  }
});

test("only a successful receipt repeats the reply expectation after replacing the form", async () => {
  const page = await openFooterPage("index.html");
  const { document } = page;
  let failNext = true;
  const calls = interceptLeads(() => (failNext
    ? jsonReply({ error: { code: "storage_unavailable" } }, 503)
    : jsonReply({ captured: true, created: true, purpose: "follow_up_homepage" })));
  try {
    const footer = byId(document, "site-footer");
    assert.equal(carryingReply(footer).length, 1, "the sentence must be there before anything is sent");

    submitEmail(document, TYPED_EMAIL);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "error");

    // A failure adds a paragraph about what to do next. It says nothing about
    // who answers: that request did not land, so there is nobody to answer it.
    assert.doesNotMatch(shownText(document, "site-footer-recovery"),
      /A person replies|working days|automated reply|A person from the Wawalu team/);
    assert.equal(carryingReply(footer).length, 1, "the failure state repeats the sentence");

    failNext = false;
    byId(document, "site-footer-email").focus();
    pressEnter(document);
    await waitFor(() => byId(document, "site-footer-form").dataset.state === "success", "the retry to succeed");

    // The form's guidance is hidden after success, so the visible receipt
    // must carry the reply expectation itself.
    const receipt = textOf(byId(document, "site-footer-confirmation"));
    assert.ok(receipt.includes(FOLLOW_UP_REPLY));
    assert.equal(byId(document, "site-footer-form").hidden, true);
    assert.equal(carryingReply(footer).length, 2, "one hidden form sentence and one visible receipt sentence");
    assert.equal(calls.length, 2);
  } finally {
    page.restore();
  }
});

test("an obviously invalid address is diagnosed at the field and never reaches the network", async () => {
  const page = await openFooterPage("index.html");
  const { document } = page;
  const calls = interceptLeads(() => jsonReply({ captured: true, created: true, purpose: "follow_up" }));
  try {
    const field = byId(document, "site-footer-email");

    submitEmail(document, "");
    assert.equal(calls.length, 0, "an empty address must not reach the network");
    assert.equal(shownText(document, "site-footer-error"), "Enter your work email to request a Shiplog follow-up.");
    assert.equal(byId(document, "site-footer-error").hidden, false);
    assert.equal(field.getAttribute("aria-invalid"), "true");
    assert.match(describedBy(document), /site-footer-error/,
      "the diagnostic must be associated with the input, not merely near it");
    assert.equal(document.activeElement, field, "focus must stay on the field the visitor has to fix");
    // A validation failure is not a submission failure: no recovery copy.
    assert.equal(byId(document, "site-footer-recovery").hidden, true);

    submitEmail(document, "director at example");
    assert.equal(calls.length, 0, "a malformed address must not reach the network");
    assert.equal(shownText(document, "site-footer-error"), "Enter a valid work email address to request a Shiplog follow-up.");
    assert.equal(field.value, "director at example", "the field must keep what the visitor typed");

    // Editing retracts the diagnostic and its association.
    field.focus();
    typeText(document, "x");
    assert.equal(byId(document, "site-footer-error").hidden, true);
    assert.equal(describedBy(document), "site-footer-note");
    assert.equal(field.getAttribute("aria-invalid"), null);
  } finally {
    page.restore();
  }
});

test("a failed submission keeps the typed address, says it can be retried, and the retry works", async () => {
  const page = await openFooterPage("post.html");
  const { document } = page;
  let failNext = true;
  const calls = interceptLeads(() => (failNext
    ? jsonReply({ error: { code: "storage_unavailable", message: "unreviewed upstream text" } }, 503)
    : jsonReply({ captured: true, created: true, purpose: "follow_up_social" })));
  try {
    const field = byId(document, "site-footer-email");
    const submit = byId(document, "site-footer-panel").querySelector('button[type="submit"]');
    assert.equal(byId(document, "site-footer-recovery").hidden, true, "recovery copy must not exist before an attempt");
    assert.equal(byId(document, "site-footer-retry").hidden, true, "nothing has failed, so there is nothing to retry");
    assert.doesNotMatch(describedBy(document), /site-footer-recovery/);

    submitEmail(document, TYPED_EMAIL);
    await settled(document);

    assert.equal(byId(document, "site-footer-form").dataset.state, "error");
    assert.equal(field.value, TYPED_EMAIL, "a failed submission must not clear the address the visitor typed");
    assert.equal(byId(document, "site-footer-recovery").hidden, false);
    assert.match(describedBy(document), /site-footer-recovery/);
    assert.equal(textOf(byId(document, "site-footer-recovery")), KNOWN_FAILURE_RECOVERY_COPY);
    // Copy this repository owns — never the string the response supplied.
    assert.equal(shownText(document, "site-footer-status"),
      "No request was sent because follow-up requests are temporarily offline.");
    assert.doesNotMatch(shownText(document, "site-footer-status"), /unreviewed upstream text/);
    // The control is usable again, without a reload.
    assert.equal(submit.disabled, false);
    assert.equal(submit.getAttribute("aria-disabled"), null);

    // The second attempt: the same panel, the same value, no page reload.
    failNext = false;
    field.focus();
    pressEnter(document);
    await waitFor(() => byId(document, "site-footer-form").dataset.state === "success",
      "the retry to succeed");
    assert.equal(calls.length, 2, "the retry must make its own request");
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      email: TYPED_EMAIL, purpose: "follow_up_social", topic: POST_FOLLOW_UP_TOPIC, intent: "pilot",
    });
    assert.match(shownText(document, "site-footer-status"), /^Request sent to the Wawalu team\./);

    // And the failure is gone, not merely outranked. A page that had failed and
    // then succeeded is the one place both states can end up rendered at once,
    // and a visitor reading "we didn't get your request" beside a receipt cannot
    // tell which one is true — so every artefact of the first attempt is checked
    // off the DOM, not assumed to have been replaced.
    assert.ok(byId(document, "site-footer-confirmation"), "the landed retry leaves a receipt");
    assert.equal(byId(document, "site-footer-form").hidden, true, "the failed form is not still standing");
    assert.equal(byId(document, "site-footer-recovery").hidden, true, "the recovery paragraph is withdrawn");
    assert.equal(byId(document, "site-footer-retry").hidden, true, "nothing is left to retry");
    assert.doesNotMatch(shownText(document, "site-footer-status"), /didn’t get your request/);
    assert.doesNotMatch(describedBy(document), /site-footer-recovery/);
    assert.equal(field.getAttribute("aria-invalid"), null, "the field no longer reads as the one that failed");
  } finally {
    page.restore();
  }
});

/* --------------------- the recovery stays where it failed -------------------- */

// The five surfaces the follow-up form was reviewed on for #1598. They are read
// out of the shared module rather than asserted page by page: every page embeds
// `siteFooterMarkup()` byte for byte (see the first test in this file), so the
// treatment is shipped once and this is what "once" means.
const IN_SCOPE = ["social.html", "profile.html", "post.html", "coach.html", "releases.html"];

test("every in-scope page ships the same in-place recovery, and none of them points at another page's form", async () => {
  const shared = siteFooterMarkup("    ");
  assert.ok(!shared.includes(RECOVERY_COPY), "the shared footer must not carry failure copy on initial load");
  assert.ok(shared.includes('<button id="site-footer-retry" type="submit" hidden>Retry your follow-up request</button>'),
    "the shared footer must carry the retry control");

  for (const file of IN_SCOPE) {
    const html = await read(file);
    const page = await loadPage(pageUrl(file));
    try {
      const recovery = byId(page.document, "site-footer-recovery");
      assert.equal(textOf(recovery), "", `${file} must not state a failure before a request`);
      // No link out at all: the whole point is that the recovery is here.
      assert.equal(recovery.children.filter((child) => child.tagName === "A").length, 0,
        `${file}: the failure copy must not send a reader anywhere`);
      assert.doesNotMatch(textOf(recovery), /briefing/i, `${file}: the failure copy still names the briefing`);
      assert.doesNotMatch(html, /site-footer-recovery[^\n]*executive-briefing/,
        `${file}: the failure copy still links the executive briefing's form`);

      const retry = byId(page.document, "site-footer-retry");
      assert.equal(retry.tagName, "BUTTON");
      assert.equal(retry.type, "submit", `${file}: retry must resubmit this form, not navigate`);
      assert.equal(retry.hidden, true, `${file}: nothing has failed yet`);
      // It belongs to the form it retries, so the value it sends is the value
      // still in the field beside it.
      assert.equal(retry.closest("form")?.id, "site-footer-form");
    } finally {
      page.restore();
    }
  }
});

test("a failed request offers its retry in place: named, keyboard-reachable, announced, and never stealing focus", async () => {
  const page = await openFooterPage("social.html");
  const { document } = page;
  let failNext = true;
  const calls = interceptLeads(() => (failNext
    ? jsonReply({ error: { code: "storage_error", message: "unreviewed upstream text" } }, 500)
    : jsonReply({ captured: true, created: true, purpose: "follow_up_social" })));

  // Anything that grabs focus from the field a reader is standing in is the
  // defect; the harness would not otherwise show a stolen focus as a failure.
  const focused = [];
  for (const id of ["site-footer-recovery", "site-footer-status", "site-footer-retry"]) {
    const node = byId(document, id);
    node.focus = () => focused.push(id);
  }

  try {
    const field = byId(document, "site-footer-email");
    const submit = byId(document, "site-footer-form").querySelector('button[type="submit"]');

    submitEmail(document, TYPED_EMAIL);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "error");

    // 1. The failure names the action that failed, in the live region the site
    //    already announces outcomes through — and claims no receipt.
    const status = byId(document, "site-footer-status");
    assert.equal(status.getAttribute("role"), "status");
    assert.equal(status.getAttribute("aria-live"), "polite");
    assert.equal(textOf(status), "No request was sent — something went wrong at our end. Please try again.");
    assert.doesNotMatch(textOf(status), /unreviewed upstream text/);
    // The meaning is in the words, not in a colour: the copy says what failed
    // even with every stylesheet thrown away.
    assert.match(textOf(byId(document, "site-footer-recovery")), /^No request was sent\./);

    // 2. The retry is visible, in this region, and it is the primary action of
    //    the row — it stands where the send control was rather than beside it.
    const retry = byId(document, "site-footer-retry");
    assert.equal(retry.hidden, false);
    assert.equal(textOf(retry), "Retry your follow-up request");
    assert.equal(submit.hidden, true, "two primary controls that do the same thing is not a hierarchy");
    assert.equal(retry.disabled, false);

    // 3. Nothing took focus. The reader is left in the field they may want to
    //    correct, and the retry is a tab away at its own place in the form.
    assert.deepEqual(focused, [], "the failure state must not move focus");
    assert.equal(document.activeElement, field);
    assert.equal(retry.getAttribute("autofocus"), null);
    const ids = tabSequence(document).map((node) => node.id);
    for (const [before, after] of [["site-footer-email", "site-footer-retry"]])
      assert.ok(ids.indexOf(before) >= 0 && ids.indexOf(before) < ids.indexOf(after),
        `${before} must come before ${after} in the tab order`);

    // 4. The address survived, and the retry sends that same address again
    //    without the reader typing anything.
    assert.equal(field.value, TYPED_EMAIL, "the failed attempt must leave the address in the field");
    failNext = false;
    retry.click();
    await waitFor(() => byId(document, "site-footer-form").dataset.state === "success", "the retry to land");
    assert.equal(calls.length, 2, "retry must re-attempt the same submission");
    assert.deepEqual(JSON.parse(calls[1].options.body), JSON.parse(calls[0].options.body));
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      email: TYPED_EMAIL, purpose: "follow_up_social", topic: FOLLOW_UP_TOPICS.follow_up_social, intent: "pilot",
    });
    assert.deepEqual(focused, [], "and the retry must not move focus either");
  } finally {
    page.restore();
  }
});

/* ------------------- the other route out of a failure --------------------- */

// The failure state used to offer exactly one thing to press, and it was the
// thing that had just not worked. #1958 adds one alternative — the public
// repository this site is built from — and the whole of what makes it worth
// anything is checked here: that it is a link and not a sentence about one, that
// it is only ever on the page while a request has actually failed, and that a
// reader who reaches the retry by Tab passes it on the way.
//
// Counted rather than compared against null: asserting a harness element against
// null walks the whole parsed page and does not come back.
const REPOSITORY_ID = "site-footer-repository";
const countOf = (document, id) => document.querySelectorAll(`#${id}`).length;

test("the failure state offers one other route to the team, and offers it only while it has failed", async () => {
  const page = await openFooterPage("social.html");
  const { document } = page;
  let failNext = true;
  interceptLeads(() => (failNext
    ? jsonReply({ error: { code: "storage_error", message: "unreviewed upstream text" } }, 500)
    : jsonReply({ captured: true, created: true, purpose: "follow_up_social" })));

  try {
    const field = byId(document, "site-footer-email");

    // 1. Nothing has failed, so there is nothing to fall back to. The node does
    //    not exist at all — a hidden one is still part of the accessible
    //    description and still read out to a visitor who has typed nothing.
    assert.equal(countOf(document, REPOSITORY_ID), 0,
      "the alternative route must not exist before a request has failed");

    submitEmail(document, TYPED_EMAIL);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "error");

    // 2. A real link to a real address, named for where it goes and what it does
    //    there — and named nothing like the control beside it.
    assert.equal(countOf(document, REPOSITORY_ID), 1, "one failure, one alternative route");
    const link = byId(document, REPOSITORY_ID);
    assert.equal(link.tagName, "A");
    assert.equal(link.getAttribute("href"), REPOSITORY_URL);
    assert.equal(link.getAttribute("href"), "https://github.com/AndrewLikesTea/wawalu-agent-lab",
      "the destination is the repository the site already publishes, not a second address");
    assert.equal(textOf(link), REPOSITORY_LINK_LABEL);
    assert.equal(textOf(link), "Open an issue on the public GitHub repository");
    const retry = byId(document, "site-footer-retry");
    assert.notEqual(textOf(link), textOf(retry), "two controls, two names");
    assert.doesNotMatch(textOf(link), /retry/i, "the alternative must not read as the retry");
    // No new inbox, channel, or promise about a reply came with it.
    assert.doesNotMatch(textOf(link), /@|email|hours|reply|respond/i);

    // 3. It is on the page, not folded behind anything: it is a tab stop, and it
    //    is the tab stop immediately before the retry — the send control that
    //    sits between them in the markup is hidden for exactly as long as this
    //    link is up.
    const ids = tabSequence(document).map((node) => node.id);
    assert.ok(ids.includes(REPOSITORY_ID), "the alternative route must be keyboard reachable");
    assert.equal(ids.indexOf("site-footer-retry"), ids.indexOf(REPOSITORY_ID) + 1,
      "nothing may be skipped between the alternative route and the retry");
    assert.equal(retry.hidden, false, "the retry stays: this is an addition, not a replacement");
    assert.equal(retry.disabled, false);

    // 4. And the address the visitor typed is still where they left it, so the
    //    retry beside the link still has something to send.
    assert.equal(field.value, TYPED_EMAIL, "the failed attempt must leave the address in the field");

    // 5. A landed request takes it back off the page. Both artefacts of the
    //    failure go: a reader must not meet "open an issue" beside a receipt.
    failNext = false;
    retry.click();
    await waitFor(() => byId(document, "site-footer-form").dataset.state === "success", "the retry to land");
    assert.equal(countOf(document, REPOSITORY_ID), 0, "a landed request leaves no stale fallback");
    assert.ok(byId(document, "site-footer-confirmation"), "the landed retry leaves a receipt");

    // 6. And asking for the form back does not bring it back with it.
    byId(document, "site-footer-again").click();
    assert.equal(byId(document, "site-footer-form").hidden, false, "the form is back");
    assert.equal(countOf(document, REPOSITORY_ID), 0, "the reopened form is not a failed one");
  } finally {
    page.restore();
  }
});

test("a validation refusal is not a failed request, and offers no route out of one", async () => {
  const page = await openFooterPage("coach.html");
  const { document } = page;
  const calls = interceptLeads(() => jsonReply({ captured: true, created: true, purpose: "follow_up_coach" }));
  try {
    submitEmail(document, "director at example");
    assert.equal(calls.length, 0, "a malformed address must not reach the network");
    // Nothing failed to send, so nothing needs a second way to send it.
    assert.equal(countOf(document, REPOSITORY_ID), 0,
      "a rejected address is a correction to make here, not a request that did not land");
    assert.equal(byId(document, "site-footer-recovery").hidden, true);
  } finally {
    page.restore();
  }
});

test("no page ships the alternative route in its markup", async () => {
  // It is built by the module on failure and nowhere else. A node in the source
  // is a node every visitor's screen reader can find before anything has gone
  // wrong. What the source does carry since #2152 is the provenance link below,
  // which is a different label doing a different job — so the guard is on the
  // failure fallback's own wording and id, and the address it shares with the
  // provenance link is counted rather than forbidden.
  const shared = siteFooterMarkup("    ");
  assert.equal(shared.split(REPOSITORY_URL).length - 1, 1,
    "the shared block publishes the repository once: the provenance link, not a second copy");
  assert.ok(!shared.includes(REPOSITORY_LINK_LABEL));
  for (const file of PAGES) {
    const html = await read(file);
    assert.ok(!html.includes(REPOSITORY_LINK_LABEL), `${file} ships the failure fallback before anything failed`);
    assert.ok(!html.includes(`id="${REPOSITORY_ID}"`), `${file} authors ${REPOSITORY_ID}`);
  }
});

/* --------------------------- the provenance link -------------------------- */

// Issue #2152. The repository this site is built from is the one thing the About
// block claims that a reader can check without taking our word for it, and it
// was published on two pages out of seventeen. It comes off the shared block
// now, so a visitor who arrived on People or Social from a forwarded link has it
// too.
//
// The wording and the address are verbatim from the two pages that already
// carried the link — /index.html's deployment check and /releases.html's
// shipped-build panel — because a second wording for one address is a second
// thing to keep true, and nothing new is claimed about what is in there.
const SOURCE_ID = "site-footer-source";
const SOURCE_HREF = "https://github.com/AndrewLikesTea/wawalu-agent-lab";
const repositoryLinksIn = (root) => root.querySelectorAll("a")
  .filter((node) => node.getAttribute("href") === SOURCE_HREF);

test("every page's About block links the public repository, in the site's own words", async () => {
  assert.equal(SOURCE_LINK_LABEL, "Open the public repository this site is built from");
  assert.equal(REPOSITORY_URL, SOURCE_HREF);
  // Reused, not invented: both pages that carried the link before this still
  // spell it exactly this way, so the three cannot drift into three answers.
  for (const file of ["index.html", "releases.html"]) {
    assert.ok((await read(file)).includes(`>${SOURCE_LINK_LABEL}</a>`),
      `${file} no longer carries the wording the shared block reuses`);
  }

  for (const file of PAGES) {
    const html = await read(file);
    const footer = html.slice(html.indexOf('<footer class="site-footer"'));
    assert.ok(footer.includes(`id="${SOURCE_ID}"`), `${file}'s About block ships no repository link`);
    assert.ok(footer.includes(`href="${SOURCE_HREF}"`), `${file}'s About block links some other address`);
    assert.ok(footer.includes(`>${SOURCE_LINK_LABEL}</a>`), `${file}'s About block renames the repository link`);
  }
});

// Four pages, driven through the shipped document: the two that already
// published the address, one deep page that never did, and agents.html — the
// page whose stylesheet is not styles.css, where an unstyled or unfocusable
// link in this band has gone unnoticed before.
for (const file of ["index.html", "releases.html", "social.html", "agents.html"]) {
  test(`${file} carries the repository link in its About block, and a keyboard reaches it`, async () => {
    const page = await loadPage(pageUrl(file));
    const { document } = page;
    try {
      assert.equal(countOf(document, SOURCE_ID), 1, "one provenance link, and one is enough");
      const link = byId(document, SOURCE_ID);
      assert.equal(link.tagName, "A");
      assert.equal(link.getAttribute("href"), SOURCE_HREF);
      assert.equal(textOf(link), SOURCE_LINK_LABEL);
      assert.equal(link.closest("footer").id, "site-footer",
        "the provenance signal belongs to the shared block, not to the content above it");

      // A real tab stop with the band's ring — .site-footer a:focus-visible
      // already covers it in both stylesheets, so no rule was added for it.
      assert.ok(tabSequence(document).map((node) => node.id).includes(SOURCE_ID),
        "a link nothing can Tab to is not a route to anything");
      assert.equal(link.getAttribute("tabindex"), null, "it takes its place in reading order, it does not jump the queue");

      // Nothing rode in with it: no second window, and no sentence about what
      // the repository contains. The link is the whole line.
      assert.equal(link.getAttribute("target"), null);
      assert.equal(textOf(link.parentNode), SOURCE_LINK_LABEL);
    } finally {
      page.restore();
    }
  });
}

test("a page that already published the repository does not publish it twice in one region", async () => {
  // The home page's deployment check and the Releases page's shipped-build panel
  // both link the repository from inside <main>. That is a different region from
  // the About block, which is the contentinfo landmark behind the content — so
  // neither hand-authored link had to go, nothing paints two of them together,
  // and no one region carries the address twice.
  for (const file of ["index.html", "releases.html"]) {
    const page = await loadPage(pageUrl(file));
    const { document } = page;
    try {
      const inMain = repositoryLinksIn(document.querySelector("main"));
      const inFooter = repositoryLinksIn(byId(document, "site-footer"));
      assert.equal(inMain.length, file === "releases.html" ? 0 : 1, `${file}: only loaded commit evidence may link the Releases verification control`);
      assert.equal(inFooter.length, 1, `${file}: the About block links the repository more than once`);
      assert.notEqual(inMain[0]?.id, SOURCE_ID, `${file}: the page's own link and the block's are the same node`);
      assert.equal(inFooter[0].id, SOURCE_ID);
    } finally {
      page.restore();
    }
  }
});

/* ------------------- the two things a reader forwards on ------------------ */

// The home page carries an evaluation brief and a blank pilot scorecard, each
// with its own copy and download controls, and they are what a reader forwards
// to whoever has to decide. Every other page used to end without a way back to
// them: a visitor who arrived on a shared release, post or profile link had to
// go to the home page and find the section for themselves.
//
// What #2414 adds is a route and nothing else. Neither asset is copied, no page
// gains a claim, and the section keeps being the one place their controls are —
// so these tests are about counts, addresses and order, not about copy.
const ASSETS_ID = "site-footer-assets";
const ASSETS_FRAGMENT = ASSETS_HREF.slice(ASSETS_HREF.indexOf("#") + 1);
// Recorded here rather than inferred, for the same reason the redirect and the
// folded directory are: a page cannot quietly join or leave this set.
const ASSET_PAGES = ["releases.html", "coach.html", "social.html", "profile.html", "agents.html"];

test("exactly five pages route a reader to the brief and the scorecard, and the home page is not one", async () => {
  // One label naming both, because the fragment lands on the brief and the
  // scorecard is the section directly beneath it — a reader who follows this is
  // looking at both, and has to know that before they press it.
  assert.equal(ASSETS_LINK_LABEL, "Evaluation brief and blank pilot scorecard");
  for (const asset of [/\bbrief\b/i, /\bscorecard\b/i]) {
    assert.match(ASSETS_LINK_LABEL, asset, "the label must name both assets");
  }
  // #2540: and says which of the two is empty. A reader following a link that
  // reads "pilot scorecard" could reasonably expect a scored pilot; the section
  // it lands on says every target, result and owner on it is blank.
  assert.match(ASSETS_LINK_LABEL, /\bblank\b/, "the label must say the scorecard is not filled in");

  // The sentence under the link, which is the whole of #2540: what the two
  // documents hold, for a prospect who will not hand over an address to find
  // out. Every claim in it is one the section already makes — the brief's first
  // two paragraphs and the scorecard's own introduction — and it adds no price,
  // no timeline, no named customer and no outcome.
  assert.equal(ASSETS_DESCRIPTION, "The brief says what Shiplog records and who operates it; "
    + "the scorecard is a blank form your evaluating team fills in during a pilot.");
  for (const overreach of [/\d/, /\bfree\b/i, /\btrial\b/i, /\bguarantee/i, /\bwe['’]ll\b/i,
    /\bweeks?\b/i, /\bdays?\b/i, /\bcustomers?\b/i, /\bresults?\b/i]) {
    assert.doesNotMatch(ASSETS_DESCRIPTION, overreach, `the sentence must promise nothing new: ${overreach}`);
  }
  // Against the destination itself rather than against a claim typed in here:
  // the brief says what Shiplog records and who runs it, and the scorecard says
  // its fields are blank and who fills them in.
  const destination = await read("index.html");
  for (const claim of ["Shiplog records the context, alternatives, and owner",
    "built and operated by Wawalu", "For your evaluating team to complete during a pilot",
    "all targets, results, and owners below are blank"]) {
    assert.ok(destination.includes(claim),
      `the home page no longer says "${claim}", so the sentence describes a page that is gone`);
  }
  // Root-relative with the home page's own fragment: the convention every
  // cross-page link in this band already uses, so it resolves from any depth.
  assert.equal(ASSETS_HREF, "/#shiplog-evaluation-brief");
  assert.ok(ASSETS_HREF.startsWith("/"), "the link must resolve from any page depth");

  // And it points at something. The section is the home page's, under the id it
  // already had — this change renames nothing there.
  const home = await read("index.html");
  assert.ok(home.includes(`id="${ASSETS_FRAGMENT}"`), "the home page has no section under that id");
  assert.ok(home.indexOf(`id="${ASSETS_FRAGMENT}"`) < home.indexOf('id="shiplog-pilot-scorecard"'),
    "the fragment must land above the scorecard, not below it");

  for (const file of PAGES) {
    const html = await read(file);
    const shipped = ASSET_PAGES.includes(file);
    const footer = html.slice(html.indexOf('<footer class="site-footer"'));
    assert.equal((footer.match(new RegExp(`id="${ASSETS_ID}"`, "g")) ?? []).length, shipped ? 1 : 0,
      `${file}: the About block must ship ${shipped ? "exactly one" : "no"} route to the brief and the scorecard`);
    // One copy of the label on the whole document, or none: a second one would
    // be a second answer to where those two assets are. #2974 gave the home
    // page's hero its one copy, beside the demo actions rather than in a footer.
    const labelled = shipped || file === "index.html";
    assert.equal((html.match(new RegExp(ASSETS_LINK_LABEL, "g")) ?? []).length, labelled ? 1 : 0,
      `${file}: the label is written ${labelled ? "once" : "nowhere"} on the page`);
  }

  // The home page keeps its section and its controls, and keeps no footer route
  // to them: the About block would be pointing at the page it is on.
  assert.equal((home.match(new RegExp(`id="${ASSETS_ID}"`, "g")) ?? []).length, 0,
    "the home page must not route to its own section from the footer");

  // #2540 gave it one in-page route instead, inside the paragraph that answers
  // how a team gets Shiplog — the paragraph a reader is standing in when they
  // decide whether to ask. It is the same two documents under the same name,
  // sentence-cased because it is read mid-sentence rather than as a line of its
  // own, and it is stated once.
  const inline = ASSETS_LINK_LABEL[0].toLowerCase() + ASSETS_LINK_LABEL.slice(1);
  assert.equal((home.match(new RegExp(`>${inline}</a>`, "g")) ?? []).length, 1,
    "the home page's offer paragraph must link the brief and the scorecard exactly once");
  const tail = home.slice(home.indexOf("How a team gets Shiplog"));
  const offer = tail.slice(0, tail.indexOf("</p>"));
  assert.match(offer, /what it would cost are both answered on request/,
    "the paragraph the route belongs to is not the one that answers price and availability");
  assert.ok(offer.includes(`href="#${ASSETS_FRAGMENT}"`),
    "the route must be inside the paragraph that says price and availability are answered on request");
  assert.ok(offer.includes(ASSETS_DESCRIPTION),
    "the home page must say what the two documents hold, in the words every other page says it in");
  for (const control of ["copy-shiplog-evaluation-brief", "download-shiplog-evaluation-brief", "copy-pilot-scorecard"]) {
    assert.ok(home.includes(`id="${control}"`), `the home page lost ${control}`);
  }
});

for (const file of ASSET_PAGES) {
  test(`${file} routes to the brief and the scorecard once, in the About block's reading order`, async () => {
    const page = await loadPage(pageUrl(file));
    const { document } = page;
    try {
      assert.equal(countOf(document, ASSETS_ID), 1, "one route, and one is enough");
      const link = byId(document, ASSETS_ID);
      assert.equal(link.tagName, "A");
      assert.equal(textOf(link), ASSETS_LINK_LABEL);
      assert.equal(link.getAttribute("href"), ASSETS_HREF);
      assert.ok(link.getAttribute("href").endsWith(`#${ASSETS_FRAGMENT}`),
        "the link must carry the home page section's fragment");
      assert.equal(link.closest("footer").id, "site-footer",
        "the route belongs to the shared block, not to the content above it");

      // The band's standalone-link treatment, the one the briefing's pointer and
      // the failure state's repository link already wear: a 44px tap target, and
      // the ring .site-footer a:focus-visible gives every link in this block in
      // both stylesheets. No rule was added for it — asserted in CSS above,
      // because this harness models no layout and paints no focus ring.
      assert.equal(link.getAttribute("class"), "site-footer-redirect-link");

      // A real tab stop, taking its place in reading order rather than jumping
      // the queue, and reached with the block's other pointer rather than after
      // the form a visitor may never submit.
      const ids = tabSequence(document).map((node) => node.id);
      assert.ok(ids.includes(ASSETS_ID), "a link nothing can Tab to is not a route to anything");
      assert.equal(link.getAttribute("tabindex"), null);
      assert.ok(ids.indexOf(SOURCE_ID) < ids.indexOf(ASSETS_ID),
        "the provenance link is read before the route to the assets");

      // Document order, which is what a reader and a screen reader both receive:
      // after the repository line, before the page's own follow-up block.
      const html = await read(file);
      const at = (needle) => html.indexOf(needle);
      assert.ok(at(`id="${SOURCE_ID}"`) < at(`id="${ASSETS_ID}"`), `${file}: the route precedes the repository line`);
      assert.ok(at(`id="${ASSETS_ID}"`) < at('class="site-footer-invitation"'),
        `${file}: the route follows the follow-up block`);

      // Nothing rode in with it: no second window, and no copy of either asset.
      assert.equal(link.getAttribute("target"), null);
      assert.equal(link.getAttribute("download"), null);

      // #2540: one sentence saying what the two documents hold, directly under
      // the link and inside the same block, in the band's own prose style. A
      // reader who will not hand over an address can tell without pressing it.
      const detail = byId(document, "site-footer-assets-detail");
      assert.equal(countOf(document, "site-footer-assets-detail"), 1, "said once, or not at all");
      assert.equal(detail.tagName, "P", "the description must be prose, not a control");
      assert.equal(textOf(detail), ASSETS_DESCRIPTION);
      assert.equal(detail.getAttribute("class"), "site-footer-identity",
        "the sentence must reuse the band's prose style, not introduce one");
      assert.equal(detail.closest("footer").id, "site-footer",
        "the description belongs to the shared block, not to the content above it");
      assert.equal(detail.getAttribute("tabindex"), null, "the sentence must not take focus");
      for (const tag of ["a", "button", "input"]) {
        assert.equal(detail.querySelectorAll(tag).length, 0, `${file}: the sentence must contain no ${tag}`);
      }
      assert.ok(!tabSequence(document).some((node) => node.id === "site-footer-assets-detail"),
        "the sentence must not be a tab stop");

      // Under the link it describes, and still above the page's own follow-up
      // block: the About band answers where the two documents are, then asks.
      assert.ok(at(`id="${ASSETS_ID}"`) < at('id="site-footer-assets-detail"'),
        `${file}: the description is read before the link it describes`);
      assert.ok(at('id="site-footer-assets-detail"') < at('class="site-footer-invitation"'),
        `${file}: the description follows the follow-up block`);
    } finally {
      page.restore();
    }
  });
}

test("a failed request adds one route out, not a second copy of the provenance link", async () => {
  // Both name the same address, and that is not a duplicate: one is provenance,
  // standing in the block on every page whether or not anything has happened,
  // and the other is what to press when a request did not send. They are only
  // ever up together during a failure, they are a whole directory apart in the
  // tab order, and their labels say which is which.
  const page = await openFooterPage("social.html");
  const { document } = page;
  interceptLeads(() => jsonReply({ error: { code: "storage_error", message: "unreviewed upstream text" } }, 500));
  try {
    const footer = byId(document, "site-footer");
    assert.equal(repositoryLinksIn(footer).length, 1, "before a failure the block names the repository once");

    submitEmail(document, TYPED_EMAIL);
    await settled(document);
    assert.equal(byId(document, "site-footer-form").dataset.state, "error");

    const links = repositoryLinksIn(footer);
    assert.equal(links.length, 2, "the failure brings exactly one more");
    assert.equal(countOf(document, SOURCE_ID), 1, "and it must not be a second provenance link");
    assert.notEqual(textOf(links[0]), textOf(links[1]),
      "two links to one address in one band must not read as the same link twice");

    const ids = tabSequence(document).map((node) => node.id);
    assert.ok(ids.indexOf(SOURCE_ID) >= 0 && ids.indexOf(SOURCE_ID) + 1 < ids.indexOf(REPOSITORY_ID),
      "the provenance link stays up in the block; it is not a neighbour of the retry");
  } finally {
    page.restore();
  }
});

test("the send/retry swap always hands focus to a visible control", async () => {
  // The swap is the one moment this form removes a focused element from the
  // page, and a browser answers that by dropping focus to the top of the
  // document — out of the footer, silently. This harness models no layout, so it
  // would go on reporting the hidden control as focused and show nothing. A
  // failure hands focus to the field; retry hands it to the progress button.
  //
  // The test presses the buttons rather than submitting from the field, because
  // submitting from the field is the path where focus is already safe.
  const page = await openFooterPage("coach.html");
  const { document } = page;
  let failNext = true;
  interceptLeads(() => (failNext
    ? jsonReply({ error: { code: "storage_error", message: "unreviewed upstream text" } }, 500)
    : jsonReply({ captured: true, created: true, purpose: "follow_up_coach" })));
  try {
    const field = byId(document, "site-footer-email");
    const submit = byId(document, "site-footer-form").querySelector('button[type="submit"]');
    const retry = byId(document, "site-footer-retry");

    byId(document, "site-footer-intent-pilot").click();
    field.focus();
    typeText(document, TYPED_EMAIL);
    submit.focus();
    pressEnter(document);
    await settled(document);
    assert.equal(submit.hidden, true, "the failure hides the control that was pressed");
    assert.equal(document.activeElement?.id, "site-footer-email",
      "hiding the pressed control must hand focus to the field, not to the document");

    // Sending again hides retry and hands focus to the progress control.
    failNext = false;
    retry.focus();
    pressEnter(document);
    assert.equal(retry.hidden, true, "retry is hidden while in flight");
    assert.equal(document.activeElement, submit);

    await waitFor(() => byId(document, "site-footer-form").dataset.state === "success", "the retry to land");
    // Success moves focus on purpose, and it is the receipt that takes it.
    assert.equal(document.activeElement?.id, "site-footer-confirmation");
  } finally {
    page.restore();
  }
});

// The paragraph ships in the markup of every page, so this checks it where a
// visitor actually meets it: two pages, driven to failure through the shipped
// entry rather than read out of the source string.
for (const file of ["agents.html", "decision.html"]) {
  test(`${file} leads its failure state with what happened, not with the reassurance`, async () => {
    const page = await openFooterPage(file);
    const { document } = page;
    interceptLeads(() => { throw new TypeError("network error"); });
    try {
      submitEmail(document, TYPED_EMAIL);
      await settled(document);

      assert.equal(byId(document, "site-footer-form").dataset.state, "error");
      assert.equal(byId(document, "site-footer-recovery").hidden, false);
      // Still an outcome sentence first — but the honest one. A transport that
      // never answered may have reached the origin, so this branch may not
      // borrow the definite wording the refusals get.
      assert.equal(shownText(document, "site-footer-recovery"), UNCONFIRMED_RECOVERY_COPY);
      assert.ok(shownText(document, "site-footer-status").startsWith("We couldn’t send your request, so we can’t confirm"),
        "an ambiguous transport failure must not claim whether the request landed");
    } finally {
      page.restore();
    }
  });
}

test("the pending state is announced, not merely spun", async () => {
  const page = await openFooterPage("index.html");
  const { document } = page;
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const calls = interceptLeads(async () => { await pending; return jsonReply({ captured: true, created: true, purpose: "follow_up" }); });
  try {
    submitEmail(document, TYPED_EMAIL);
    await waitFor(() => byId(document, "site-footer-form").dataset.state === "submitting", "the pending state");

    const submit = byId(document, "site-footer-panel").querySelector('button[type="submit"]');
    assert.equal(submit.disabled, false, "aria-disabled preserves the focused control while the submit guard prevents duplicates");
    assert.equal(submit.getAttribute("aria-disabled"), "true");
    assert.equal(shownText(document, "site-footer-status"), "Requesting a follow-up — sending your email address…",
      "the pending state must be in the live region, not only in the button");

    // One address, one request. The form has two submit controls and a field
    // that submits on Enter, so the guard has to be the form's state and not
    // whichever control is currently reachable.
    byId(document, "site-footer-email").focus();
    pressEnter(document);
    assert.equal(calls.length, 1, "a submission while one is in flight must not reach the transport twice");

    release();
    await settled(document);
    // The request landed, so the control does not come back with it: the receipt
    // has taken the form's place, and a second send has to be asked for.
    assert.equal(submit.disabled, true, "a landed request must leave nothing to press again");
    assert.equal(byId(document, "site-footer-form").hidden, true);
    byId(document, "site-footer-again").click();
    assert.equal(submit.disabled, false, "reopening the form must give the control back");
  } finally {
    page.restore();
  }
});

/* -------------------------------- the band -------------------------------- */

test("both stylesheets that the site's pages load style the footer, and agree about the band", async () => {
  // agents.html and agent-trace.html load agents.css alone; the other nine load
  // styles.css. A rule present in one and absent from the other ships an
  // unstyled band on two pages, which is exactly how this went wrong before.
  const sheets = await Promise.all(["styles.css", "agents.css"]
    .map(async (file) => [file, await readFile(new URL(`../src/${file}`, import.meta.url), "utf8")]));

  for (const [file, css] of sheets) {
    for (const selector of [
      ".site-footer", ".site-footer-inner", ".site-footer-trigger", ".site-footer-panel",
      ".site-footer-actions button", ".site-footer-status", ".site-footer-recovery",
      ".site-footer-demos", ".site-footer-demos a",
      // The band's standalone link: the briefing's pointer at its own form, and
      // the repository a failed request offers beside its retry. The failure
      // state reaches every page that ships the form, agents.html among them.
      ".site-footer-redirect-link",
    ]) assert.ok(css.includes(`${selector} {`), `${file} must style ${selector}`);

    // The band's link is keyboard-visible on every page that ships it. This rule
    // covered buttons and inputs alone in agents.css, which was survivable while
    // nothing in the band was a link on those two pages.
    assert.match(css, /\.site-footer a:focus-visible \{/, `${file}: the footer's link has no focus ring`);

    // Global button display:flex must not override the hidden retry attribute.
    assert.match(css, /\.site-footer \[hidden\] \{ display:none !important; \}/);

    // A collapsed panel is collapsed, not merely transparent.
    assert.match(css, /\.site-footer-panel\[hidden\] \{ display:none; \}/, `${file}: the hidden panel must not occupy the band`);

    // Tap targets. 44px is the floor for the trigger, the two actions, and the
    // field a thumb has to hit on a phone.
    for (const rule of [
      /\.site-footer-trigger \{ min-height:44px;/,
      /\.site-footer-actions button \{ min-height:44px;/,
      /\.site-footer-field input \{ min-height:4[6-9]px;/,
    ]) assert.match(css, rule, `${file}: ${rule} — a tap target is under 44px`);

    // No horizontal overflow at a narrow viewport: the band keeps the page's own
    // gutter rather than a fixed width, and the field may shrink inside its grid.
    assert.match(css, /\.site-footer-inner \{[^}]*width:min\(1180px,calc\(100% - 40px\)\)/, `${file}: the band must not be fixed-width`);
    assert.match(css, /@media\(max-width:520px\) \{ \.site-footer-inner\{width:calc\(100% - 24px\)/, `${file}: no narrow-viewport rule for the band`);
    assert.match(css, /\.site-footer-field input \{[^}]*min-width:0/, `${file}: the field can overflow its grid column`);

    // The disclosure animates only for a visitor who has not asked it not to.
    assert.match(css, /@media\(prefers-reduced-motion:reduce\) \{[\s\S]*?\.site-footer-panel\{animation:none\}/,
      `${file}: the reveal must be silenced under prefers-reduced-motion`);
  }

  // And the band itself is one design, not two: the shared declarations are
  // identical in both files.
  const [[, base], [, observatory]] = sheets;
  for (const selector of [".site-footer", ".site-footer-inner", ".site-footer-panel", ".site-footer-trigger", ".site-footer-demos"]) {
    const rule = (css) => css.match(new RegExp(`^\\${selector} \\{([^}]*)\\}`, "m"))[1];
    assert.equal(rule(observatory), rule(base), `${selector} has drifted between styles.css and agents.css`);
  }
});
