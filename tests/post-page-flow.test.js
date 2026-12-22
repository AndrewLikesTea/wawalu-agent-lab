// The post page as a visitor meets it: the shipped markup from src/post.html,
// the shipped wiring from src/post-page.js, and a fetch that answers the way the
// network would — with a post, with nothing, or by failing.
//
// The render layer is covered structurally in tests/post-detail.test.js. What is
// only true end to end is here: which state the page lands in for a given
// answer, that the retry button re-runs the real fetch and can recover, and that
// the page's two routes out read the same words in every one of those states.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, pressKey, pressTab, tabSequence, textOf } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { REPORT_EMAIL_NOTE, REPORT_POST_LABEL, REPORT_STEPS } from "../src/post-report.js";

const SEED_URL = "/social-demo-data.json";

const SEED_POST = {
  id: "p-image",
  author: "Mina Okafor",
  body: "Focus rings landed everywhere.",
  caption: "The middle card, ringed.",
  createdAt: "2026-07-14T09:00:00.000Z",
  likes: 3,
  comments: 1,
  image: { src: "/media/focus-ring.svg", alt: "A card wrapped in a blue focus ring", width: 1200, height: 900 },
};

// One page, one scripted network. `answer` is called for every request the page
// makes, so a test can change its mind between attempts — which is the only way
// to assert that a retry recovers rather than re-rendering the same failure.
async function openPostPage(search, answer, hash = "") {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search, hash } });
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return answer(String(url));
  };
  await importPageModule("/post-page.js");
  const settled = () => page.document.documentElement.dataset.shiplogPostDetail === "ready";
  await waitFor(settled, `the post page settled for ${search}`);
  return { ...page, requests, settled, panel: page.document.querySelector("#post-detail") };
}

// The slots the wait reserves, in document order, read off the attribute that
// names each one. The shape is the claim — not how many shimmer blocks there
// are, which is a fact about the stylesheet rather than about the reader.
const skeletonSlots = (node) => node.querySelectorAll("[data-post-skeleton-slot]")
  .map((slot) => slot.getAttribute("data-post-skeleton-slot"));

const seedResponse = (posts) => ({ ok: true, status: 200, json: async () => ({ posts }) });
const seedOnly = (posts) => (url) => {
  if (url === SEED_URL) return seedResponse(posts);
  throw new Error(`Unexpected request: ${url}`);
};

// The page's own routes out, wherever it is in its life. Read from the whole
// document rather than from known ids: a third one appearing anywhere — in the
// markup, in a state panel — fails here, and so does a stray "back".
function exits(document) {
  // A withheld route is not a route: this harness models no layout, so a hidden
  // link still carries its words and would otherwise read as offered here.
  return document.querySelectorAll("a").filter((link) => !link.hidden && (
    // Each route leads with its own act since #2717, so this matches the three
    // openers rather than one shared "Open … to".
    /^Read the Social feed|^Write a post on Social|^See image posts by .* on People|←|Back to/.test(link.textContent)
    // …and any chrome link that is on the page with no words in it. The People
    // label is now written from the loaded display name, so a name the page
    // cannot put in a label leaves a focusable link holding nothing — the one
    // failure a text-only match cannot see, because there is no text to match.
    || link.classList.contains("detail-back")));
}

// Social in every state, People wherever there is a post to belong to one.
// Nothing rewrites either label; the People link's destination may narrow to a
// display name the page can actually name, which is what the label promises,
// and a state with no post withdraws the link rather than softening its words.
// `peopleHref` of null asserts that withdrawal — counted through the list, so
// no node is ever compared against null.
//
// Publish is the third, and it belongs to the reader rather than to the post,
// so every state offers it — the loading one included. Nothing a lookup can
// answer decides whether a visitor may write a post of their own.
function assertExits(page, peopleHref, where) {
  const links = exits(page.document);
  const expected = [[SOCIAL.label, SOCIAL.href]];
  if (peopleHref) expected.push([PEOPLE.label, peopleHref]);
  expected.push([PUBLISH.label, PUBLISH.href]);
  assert.deepEqual(
    links.map((link) => [textOf(link), link.href]),
    expected,
    `${where}: the page's routes out`,
  );
}

// Who chose the name in the byline, in Social's and People's bytes (#2895). The
// paragraph above it ends "Their display names are invented." about the posts
// labelled "Example post"; this note covers every other post.
const IDENTITY = "On any other post, whoever published it chose the name. Nobody owns or verifies a display name, and anyone can publish under any name.";

// What this page said from #2408 until #2895: true of a visitor's post, false of
// an Example post, whose name is invented.
const RETIRED_IDENTITY = "Whoever published this post chose the display name on it";

const SOCIAL = { label: "Read the Social feed", href: "/social.html" };
const PEOPLE = { label: "See image posts by Mina Okafor on People", href: "/profile.html" };
const PUBLISH = { label: "Write a post on Social", href: "/social.html#post-form" };
const MINA = "/profile.html?author=Mina%20Okafor";

test("a post that loads is headed by its display name and reads name, time, caption, image, description", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  try {
    const { document } = page;
    assert.equal(textOf(document.querySelector("#page-title")), "Post published as Mina Okafor");
    assert.equal(document.title, "Post published as Mina Okafor · Wawalu Lab");

    const article = page.panel.querySelector("article");
    const time = article.querySelector("time");
    assert.equal(time.getAttribute("datetime"), "2026-07-14T09:00:00.000Z");
    assert.ok(textOf(time).length > 0, "the timestamp needs readable text as well");

    const figure = article.querySelector("figure");
    assert.equal(figure.querySelectorAll("img").length, 1);
    assert.equal(textOf(article.querySelector(".detail-caption")), "The middle card, ringed.");
    assert.deepEqual(
      article.children.map((node) => node.className).filter((name) => !name.includes("detail-post-example")).slice(0, 4),
      ["detail-byline", "detail-caption", "detail-body", "detail-figure"],
      "the routed page preserves the valid-post reading order",
    );
    assert.equal(page.panel.getAttribute("aria-busy"), "false");
    const main = textOf(document.querySelector("#main-content"));
    assert.ok(main.includes(IDENTITY),
      "a stranger arriving on this link is not told who chose the name in the byline");
    // Painted, not just authored, and no trace of the sentence it replaced.
    assert.equal(main.includes(RETIRED_IDENTITY), false, "the permalink still says every name was chosen by its publisher");

    // The post named its author, so the People link now points at that one
    // display name's view — which is what its words promised all along.
    assertExits(page, MINA, "loaded");
  } finally {
    page.restore();
  }
});

// #3362: "Publish" names one control on the site, Social's submit "Publish
// post". The route from here only opens that composer, so it says "Write", the
// verb on Social's own opener; this page has no control that publishes.
test("the route to Social's composer says Write a post, and nothing on the post page says Publish a post", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  try {
    const { document } = page;
    const toComposer = document.querySelectorAll("a")
      .filter((link) => (link.getAttribute("href") ?? "").includes("#post-form"));
    assert.equal(toComposer.length, 1, "the post page offers the composer route more or less than once");
    assert.equal(textOf(toComposer[0]), "Write a post on Social");
    assert.equal(document.querySelectorAll("a,button,summary")
      .filter((node) => /\bPublish\b/.test(textOf(node))).length, 0,
    "a control on the post page says Publish, but only Social's submit publishes");
    assert.doesNotMatch(textOf(document.body), /Publish a post/);
  } finally {
    page.restore();
  }
});

for (const displayName of ["Guest", "Mina Okafor", 'Ada <Admin> "Q"']) {
  test(`the loaded heading and title identify the post published as ${displayName}`, async () => {
    const page = await openPostPage("?id=p-image", seedOnly([{ ...SEED_POST, author: `  ${displayName}  ` }]));
    try {
      assert.equal(textOf(page.panel.querySelector(".detail-author-link")), displayName);
      const heading = page.document.querySelector("h1#page-title");
      assert.ok(heading);
      assert.equal(textOf(heading), `Post published as ${displayName}`);
      assert.equal(page.document.title, `Post published as ${displayName} · Wawalu Lab`);
      assert.equal(page.document.querySelectorAll("admin").length, 0, "angle brackets must remain text");
    } finally {
      page.restore();
    }
  });
}

test("unusable publisher names leave a generic heading and title", async () => {
  for (const author of [undefined, null, "", "   ", 42, {}]) {
    const page = await openPostPage("?id=p-image", seedOnly([{ ...SEED_POST, author }]));
    try {
      assert.equal(textOf(page.document.querySelector("#page-title")), "Social post");
      assert.equal(page.document.title, "Social post · Wawalu Lab");
      assertIdentityStands(page.document, "unusable publisher name");
    } finally {
      page.restore();
    }
  }
});

// Issue #2895. From #2408 the permalink said who chose the name in a sentence of
// its own, "Whoever published this post…", which an Example post's invented name
// contradicted. It now says it in Social's and People's bytes. All three pages
// are read here, so a rewording on any one of them fails this test rather than
// leaving the permalink saying something the feed does not.
test("the permalink says whose display names are invented and who chose the rest in Social's and People's words", async () => {
  const INVENTED = "Their display names are invented.";
  const shipped = [];
  for (const file of ["social.html", "profile.html", "post.html"]) {
    const html = (await readFile(new URL(`../src/${file}`, import.meta.url), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
    const invented = html.match(/labeled “Example post” [^<]*?(Their display names are invented\.)/)?.[1];
    assert.equal(invented, INVENTED, `${file} no longer says the Example posts' names are invented`);
    const clause = html.match(/On any other post,[^<]*anyone can publish under any name\./)?.[0];
    assert.ok(clause, `${file} no longer tells a reader who chose any other name`);
    assert.equal(html.split(clause).length - 1, 1, `${file} says who chose the name other than exactly once`);
    assert.ok(html.indexOf(INVENTED) < html.indexOf(clause), `${file} says "any other post" before naming the invented ones`);
    shipped.push(clause);
  }
  assert.equal(new Set(shipped).size, 1, `the three pages drifted apart: ${shipped.join(" / ")}`);
  assert.equal(IDENTITY, shipped[0], `the shared note was reworded: ${shipped[0]}`);

  const post = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  assert.equal(post.replace(/<!--[\s\S]*?-->/g, "").includes(RETIRED_IDENTITY), false,
    "the permalink still says every name was chosen by its publisher");

  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  try {
    const rendered = textOf(page.document.querySelector("#main-content"));
    // Once. A fact stated twice on one screen is a fact a reader skips.
    assert.equal(rendered.split(IDENTITY).length - 1, 1, "the permalink states it other than exactly once");
    // And the claim inside it is made once, not restated by a second telling:
    // the block this replaced said a name proves nothing twice over.
    assert.equal(rendered.split("owns or verifies").length - 1, 1, "the permalink says a name is unverified more than once");
    // The page's other "signed-in" sentence is about Social, not about a name,
    // and it belongs to the states with no post. Both on one screen would read
    // as two claims about the same thing.
    assert.doesNotMatch(rendered, /not a signed-in account/);
  } finally {
    page.restore();
  }
});

// Issue #2300. The sentence stands in the page's own frame rather than in the
// region the lookup repaints, so a reader whose link fails or names a missing
// post is told it too. Counted over the whole body, located by one combined
// query (document order), and compared as booleans, never as nodes.
//
// Issue #2408 adds the position it reads from: after the post region, never in
// front of it. The order asserted is the rendered one — #post-detail is in the
// same combined query, so a module that moved a block on load would be caught
// here rather than passing on authored markup order.
function assertIdentityStands(document, where) {
  assert.equal(textOf(document.body).split(IDENTITY).length - 1, 1,
    `${where}: the page says who chose the display name other than exactly once`);
  assert.equal(textOf(document.body).includes(RETIRED_IDENTITY), false,
    `${where}: the permalink still says every name was chosen by its publisher`);
  const flow = document.querySelector("#main-content").querySelectorAll("h1,p,a,#post-detail");
  const heading = flow.findIndex((node) => node.id === "page-title");
  const detail = flow.findIndex((node) => node.id === "post-detail");
  const note = flow.findIndex((node) => node.tagName === "P" && textOf(node) === IDENTITY);
  const social = flow.findIndex((node) => node.id === "post-back");
  assert.ok(heading >= 0 && detail >= 0 && note >= 0 && social >= 0,
    `${where}: the heading, the post region, the sentence or the Social link left the page's content`);
  assert.ok(heading < detail && detail < social && social < note,
    `${where}: the sentence must read after the post and "${SOCIAL.label}"`);
  assert.equal(flow[note].getAttribute("class"), "hint", `${where}: the sentence lost the class Social's feed note uses`);
  for (const region of ["#post-detail", "#site-footer"]) {
    assert.equal(Boolean(flow[note].closest(region)), false, `${where}: the sentence sits inside ${region}`);
  }
}

test("the permalink says who chose the display name once in every state, after the post and before the feed link", async () => {
  const cold = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    assertIdentityStands(cold.document, "before the script runs");

    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");
    assertIdentityStands(cold.document, "while the lookup runs");

    release();
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    const panel = cold.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-post").filter((node) => !node.classList.contains("detail-skeleton")).length === 1,
      "the real post replaced the placeholder");
    assert.equal(panel.dataset.postState, "loaded");
    assertIdentityStands(cold.document, "once the post rendered");
  } finally {
    cold.restore();
  }

  const unresolved = [
    ["not-found", "?id=p-gone", seedOnly([SEED_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [state, search, answer] of unresolved) {
    const page = await openPostPage(search, answer);
    try {
      assert.equal(page.panel.dataset.postState, state, `the page landed in ${page.panel.dataset.postState}, not ${state}`);
      assertIdentityStands(page.document, state);
    } finally {
      page.restore();
    }
  }
});

// Issue #2408. What a reader meets above the post, which on a page reached from
// a pasted link is all they have agreed to read: the surface the post came out
// of, and one sentence saying what the page is. Everything the page has to say
// about invented posts, display names and reporting reads under the post.
// #2698: the appositive names the feed once, the way Social's own heading and
// People's sentence about it do, instead of calling it "Shiplog’s shared feed".
const PAGE_LEDE = "This page is for one post from Social, the feed of short posts about shipped work.";
const CAVEAT_WORDS = /invented|display name|customer or production data|Report post|reporting/i;

// Rendered order, not authored order: the post region is in the same combined
// query as the paragraphs, so a module that moved a block on load is caught
// here. Compared as text and counts — no node is ever asserted against.
function assertOpensWithThePost(document, where) {
  const flow = document.querySelector("#main-content").querySelectorAll("p,#post-detail");
  const detail = flow.findIndex((node) => node.id === "post-detail");
  assert.ok(detail >= 0, `${where}: the post region left the page's content`);

  const above = flow.slice(0, detail).map(textOf);
  assert.deepEqual(above, ["Social", PAGE_LEDE],
    `${where}: a reader meets something other than the eyebrow and the page's own sentence before the post`);
  for (const paragraph of above) {
    assert.doesNotMatch(paragraph, CAVEAT_WORDS, `${where}: a caveat reads before the post`);
  }
  // The measure the issue was written about: the page used to spend about sixty
  // words on caveats before the thing the link promised.
  const words = above.join(" ").split(/\s+/).filter(Boolean).length;
  assert.ok(words <= 25, `${where}: ${words} words stand between the reader and the post`);
}

test("the permalink opens with the post in every state, not with its caveats", async () => {
  const cold = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    assertOpensWithThePost(cold.document, "before the script runs");

    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");
    assertOpensWithThePost(cold.document, "while the lookup runs");

    release();
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assertOpensWithThePost(cold.document, "once the post rendered");
  } finally {
    cold.restore();
  }

  for (const [state, search, answer] of [
    ["not-found", "?id=p-gone", seedOnly([SEED_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      assert.equal(page.panel.dataset.postState, state, `the page landed in ${page.panel.dataset.postState}, not ${state}`);
      assertOpensWithThePost(page.document, state);
    } finally {
      page.restore();
    }
  }
});

// Issue #2397. How to ask for a post to be looked at, in the words Social
// already ships beside its feed: a reader who opens a forwarded link has never
// seen that feed panel, so this page named no reporting path at all — it told a
// stranger nobody verifies the name on the post, and nothing about what to do
// with a post that needs looking at.
//
// Issue #2603 tied all of it to there being a post. Every sentence below names
// Report post or Copy link to this post, and this page draws both of those on
// the loaded post and in none of its other three states, so a page that shipped
// them standing sent a waiting reader — and a reader whose link resolved to
// nothing — hunting for a control that is not on the screen. The explanation
// went behind a handle at the same time: what a report costs is worth reading
// beside the control that files one, not above a post that has not arrived.
//
// The handle's words and the explanation are Social's, read back out of
// src/social.html by the test below rather than trusted from these lines.
//
// Since #2932 the explanation is a numbered list (src/post-report.js's
// REPORT_STEPS) and then paragraphs. The first is REPORT_EMAIL_NOTE (#2745),
// imported rather than typed out, because the form renders the same string
// beside its email field: a reword there has to reach Social's note and this
// page's quote of it, or fail here.
const REPORT_SUMMARY = "How to report a post";
// What happens to a report and what it can lead to: the account this page states
// once, and the bytes every other surface that mentions a report uses.
//
// It used to close on two sentences that said the same thing in turn — that a
// report removes and hides nothing, then that removal is the team's call after
// review (#2626). One sentence carries both now, in the outcome a reader can
// see: the post stays up.
const REPORT_CONSEQUENCE = "The report goes only to the Wawalu team, who review each one. The post stays up unless the team decides after review to remove it.";
const REPORT_PARAGRAPHS = [REPORT_EMAIL_NOTE, REPORT_CONSEQUENCE];
const REPORT_CLAUSES = Object.fromEntries([...REPORT_STEPS, ...REPORT_PARAGRAPHS]
  .map((clause, index) => [`explanation part ${index + 1}`, clause]));
// The two sentences the follow-up invitation gains with the post, each naming a
// control the loaded state draws. Held byte for byte in
// tests/post-follow-up-copy.test.js, which drives the form they sit above.
const INVITATION_REPORT = "To ask the Wawalu team to review this post, select Report post.";
const INVITATION_COPY = "Select Copy link to this post above, then paste the link into the Anything else we should know? field so the team knows which post you mean.";

test("the permalink's reporting explanation is Social's, and none of it ships in the markup", async () => {
  const html = (await readFile(new URL("../src/social.html", import.meta.url), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
  // Anchored on its opening words rather than typed out, so a Social that
  // rewords the consequence fails here instead of drifting away from this page.
  const shipped = html.match(/The report goes only to the Wawalu team[^<]*decides after review to remove it\./)?.[0];
  assert.ok(shipped, "Social no longer says what happens to a report and what it can lead to");
  assert.equal(REPORT_CONSEQUENCE, shipped, `the permalink does not ship Social's consequence: ${shipped}`);
  // The note under Social's feed, and the words Social's own link to that note
  // carries. Both are quoted whole by src/post-page.js, so a reword on Social
  // fails here rather than leaving the two surfaces explaining a report
  // differently.
  const steps = [...(html.match(/<ol class="hint" id="post-report-steps">([\s\S]*?)<\/ol>/)?.[1] ?? "")
    .matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
  assert.deepEqual(steps, [...REPORT_STEPS], `Social reworded the steps the permalink quotes: ${steps.join(" | ")}`);
  const privacy = html.match(/<p class="hint" id="post-report-privacy">([^<]*)<\/p>/)?.[1];
  const outcome = html.match(/<p class="hint" id="post-report-outcome">([^<]*)<\/p>/)?.[1];
  assert.deepEqual([privacy, outcome], REPORT_PARAGRAPHS, "Social reworded the paragraphs the permalink quotes");
  const note = [...steps, privacy, outcome].join(" ");
  const handle = html.match(/<a class="text-link" href="#post-report-about">([^<]*)<\/a>/)?.[1];
  assert.equal(REPORT_SUMMARY, handle, `Social renamed the words the permalink's handle carries: ${handle}`);
  // Social is not part of Shiplog (#2874), so the team a report email goes to
  // is named without it — on Social, here, and beside the form's field.
  assert.ok(REPORT_EMAIL_NOTE.includes("the Wawalu team uses it only to contact you about this report"),
    `the report note no longer names who uses the address: ${REPORT_EMAIL_NOTE}`);
  assert.equal(note.includes("Shiplog"), false, `Social's report note ties report emails to Shiplog: ${note}`);
  // Social's route to the explanation is only its link since #3249: the
  // sentence before it restated the first step and the review.
  const socialRoute = html.match(/<p class="hint" id="post-report-route">([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]+>/g, "").trim();
  assert.equal(socialRoute, REPORT_SUMMARY, `Social's route says more than its link: ${socialRoute}`);

  // And not one of those sentences is in the permalink's shipped markup, which
  // is the page a reader whose script never runs is left holding: no control on
  // it is drawn yet, so no instruction to select one can be followed.
  const post = (await readFile(new URL("../src/post.html", import.meta.url), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
  const shippedClauses = {
    ...REPORT_CLAUSES,
    handle: REPORT_SUMMARY,
    "follow-up route": INVITATION_REPORT,
    "follow-up copy step": INVITATION_COPY,
  };
  for (const [name, clause] of Object.entries(shippedClauses)) {
    assert.equal(post.includes(clause), false,
      `the permalink's markup ships the reporting ${name} to a reader with no post on the page`);
  }
  assert.equal(post.split(/decides after review to remove it/).length - 1, 0,
    "the permalink's markup still states what a report leads to before there is a post");
  assert.equal(post.includes(REPORT_POST_LABEL), false,
    "the permalink's markup names the reporting control before it is drawn");
});

// The frame this page keeps in every state: the display-name caveat, the two
// routes out, and the onward row directly under the post region. None of it
// lives in #post-detail, which every render empties.
//
// Counts, text and attributes only, never a node assert against the parsed
// document.
function assertFrameStands(document, where) {
  const body = textOf(document.body);
  const postRegion = document.querySelector("#post-detail").closest("section");
  const siblings = postRegion.parentNode.children.filter((node) => node.getAttribute);
  const row = document.querySelector(".detail-page-exits");
  assert.ok(siblings[siblings.indexOf(postRegion) + 1] === row,
    `${where}: the onward row immediately follows the post region`);
  assert.equal(body.split(IDENTITY).length - 1, 1, `${where}: the display-name caveat stays unchanged`);

  const sequence = tabSequence(document);
  const links = [document.querySelector("#post-back"), document.querySelector("#post-publish")];
  for (const [index, expected] of [SOCIAL, PUBLISH].entries()) {
    const link = links[index];
    assert.equal(document.querySelectorAll(`#${link.id}`).length, 1);
    assert.equal(textOf(link), expected.label, `${where}: unchanged Social link text`);
    assert.equal(link.getAttribute("href"), expected.href, `${where}: unchanged destination`);
    assert.ok(sequence.includes(link), `${where}: Social link is keyboard reachable`);
    assert.equal(link.getAttribute("tabindex"), null, `${where}: natural focus order`);
  }
  assert.ok(sequence.indexOf(links[0]) < sequence.indexOf(links[1]), `${where}: feed before publish`);
  links[0].focus();
  let next = pressTab(document);
  if (next.id === "post-people") next = pressTab(document);
  assert.ok(next === links[1], `${where}: Tab reaches publish in document order`);
}

// Everything reporting says on the page, in whichever state the lookup left it.
// `drawn` is whether there is a post: with one, the explanation is on the page
// behind a closed handle and the invitation carries its two pointers at a
// control; without one, not a word of it is anywhere in the body, because none
// of the controls those words name has been rendered.
function assertReportingFollowsThePost(document, where, drawn) {
  assertFrameStands(document, where);
  const body = textOf(document.body);
  const wanted = drawn ? 1 : 0;

  // #2865: in no state may the follow-up form read as the reporting channel, or
  // a report promise an outcome the team has not decided.
  for (const sentence of body.split(/(?<=[.?!])/)) {
    assert.equal(/follow-up/i.test(sentence) && /report/i.test(sentence), false,
      `${where}: a sentence ties the follow-up form to reporting: ${sentence}`);
  }
  assert.doesNotMatch(body, /will be removed|we('|’)ll confirm|we will confirm|you will (get|receive) a (reply|confirmation)/i,
    `${where}: the page promises removal, a reply or a confirmation`);

  // The handle, found by its words over the whole page rather than by a
  // descendant selector this harness does not take.
  const handles = document.querySelectorAll("summary").filter((node) => textOf(node) === REPORT_SUMMARY);
  assert.equal(handles.length, wanted, `${where}: the page draws ${handles.length} reporting handles`);
  // The report form's own copy of the email note is the form speaking, so the
  // count is taken outside its panel, as Social's is.
  const panel = document.querySelector("#post-report-panel");
  const outsidePanel = panel ? body.split(textOf(panel)).join(" ") : body;
  for (const [name, clause] of Object.entries({
    ...REPORT_CLAUSES, "follow-up route": INVITATION_REPORT, "follow-up copy step": INVITATION_COPY,
  })) {
    assert.equal(outsidePanel.split(clause).length - 1, wanted,
      `${where}: the page states the reporting ${name} ${drawn ? "other than exactly once" : "with no control it can name"}`);
  }
  // The controls the prose promises, counted in the rendered page rather than
  // trusted from the prose: the pair has to arrive and go together.
  assert.equal(document.querySelectorAll(".post-report-button").length, wanted, `${where}: Report post`);
  assert.equal(document.querySelectorAll("#post-copy").length, wanted, `${where}: Copy link to this post`);
  if (!drawn) return;

  // Where it sits, and how it behaves. The class goes on the parent, which is
  // where src/social-states.css keys the handle's pointer and focus ring.
  const disclosure = handles[0].parentNode;
  assert.equal(disclosure.tagName, "DETAILS", `${where}: the explanation is not behind a disclosure`);
  assert.equal(disclosure.getAttribute("class"), "post-report-disclosure",
    `${where}: the disclosure lost the class its pointer and focus ring are keyed on`);
  // A closed disclosure reports `open === undefined` in this harness, so the
  // claim is the absence of the attribute, never equality with false.
  assert.ok(!disclosure.open, `${where}: the explanation ships open`);
  assert.equal(disclosure.hasAttribute("open"), false, `${where}: the explanation ships open`);
  // Read part by part: this harness joins appended nodes with no whitespace, so
  // the concatenation of the two would be asserting the shim, not the copy.
  assert.deepEqual(disclosure.querySelectorAll("li").map((node) => textOf(node)), [...REPORT_STEPS],
    `${where}: the disclosure lists something other than Social's steps`);
  const lists = disclosure.querySelectorAll("ol");
  assert.equal(lists.length, 1, `${where}: the steps are not one numbered list`);
  const paragraphs = disclosure.querySelectorAll("p");
  assert.deepEqual(paragraphs.map((node) => textOf(node)), REPORT_PARAGRAPHS,
    `${where}: the disclosure says something other than Social's note`);
  for (const node of [...lists, ...paragraphs]) {
    assert.equal(node.getAttribute("class"), "hint",
      `${where}: the explanation lost the class the caveat beside it uses`);
  }
  for (const region of ["#post-detail", "#site-footer"]) {
    assert.equal(Boolean(disclosure.closest(region)), false, `${where}: the disclosure sits inside ${region}`);
  }

  // Reading order: the routes out, then the display-name caveat, then this.
  // Walked over one combined query in document order, as the old standing
  // paragraphs were.
  const flow = document.querySelector("#main-content").querySelectorAll("h1,p,a,details");
  const reading = [flow.findIndex((node) => node.id === "post-back"),
    flow.findIndex((node) => node.id === "post-publish"),
    flow.findIndex((node) => node.tagName === "P" && textOf(node) === IDENTITY),
    flow.findIndex((node) => node.tagName === "DETAILS")];
  assert.ok(reading.every((index) => index >= 0),
    `${where}: the display-name caveat, the disclosure or a Social link left the page's content`);
  assert.deepEqual(reading.slice().sort((a, b) => a - b), reading,
    `${where}: both Social links precede the display-name caveat and the reporting disclosure`);

  // And it is reachable, in that same place: one Tab past the last exit.
  document.querySelector("#post-publish").focus();
  assert.equal(textOf(pressTab(document)), REPORT_SUMMARY,
    `${where}: the handle is not the stop after the page's last route out`);
}

test("the permalink explains reporting once a post has loaded, and never before one has", async () => {
  const cold = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    assertReportingFollowsThePost(cold.document, "before the script runs", false);

    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");
    assertReportingFollowsThePost(cold.document, "while the lookup runs", false);

    release();
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    const panel = cold.document.querySelector("#post-detail");
    // The real post, not the placeholder that ships with the markup: a wait on
    // text would have returned on turn zero against copy the page authored.
    await waitFor(() => panel.querySelectorAll(".detail-post").filter((node) => !node.classList.contains("detail-skeleton")).length === 1,
      "the real post replaced the placeholder");
    assert.equal(panel.dataset.postState, "loaded");
    assertReportingFollowsThePost(cold.document, "once the post rendered", true);
  } finally {
    cold.restore();
  }

  // A link that resolved to nothing is the state a reader is most likely to
  // want the team for — and the state with the fewest controls on it. The
  // follow-up form is still there and still reachable; what it must not do is
  // send them to a button this page never drew.
  for (const [state, search, answer] of [
    ["not-found", "?id=p-gone", seedOnly([SEED_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      assert.equal(page.panel.dataset.postState, state, `the page landed in ${page.panel.dataset.postState}, not ${state}`);
      assertReportingFollowsThePost(page.document, state, false);
    } finally {
      page.restore();
    }
  }
});

// The disclosure as a keyboard reader operates it. A handle that cannot be
// opened without a pointer hides the only account of what a report costs, so
// this is behaviour rather than markup: focus it, press each key a browser
// binds natively, and read the attribute back.
test("the reporting handle takes focus and opens on Enter and on Space", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  const { document } = page;
  try {
    const handle = document.querySelectorAll("summary").filter((node) => textOf(node) === REPORT_SUMMARY)[0];
    assert.equal(document.querySelectorAll("summary").filter((node) => textOf(node) === REPORT_SUMMARY).length, 1,
      "the loaded post draws the reporting handle other than exactly once");
    const stops = tabSequence(document);
    assert.ok(stops.includes(handle), "the reporting handle is not in the tab order");
    assert.equal(handle.getAttribute("tabindex"), null, "the handle was given a tabindex instead of its native stop");

    handle.focus();
    assert.equal(document.activeElement.tagName, "SUMMARY", "the handle does not take focus");
    const disclosure = handle.parentNode;
    // Enter opens it, Enter shuts it, Space opens it, Space shuts it — and
    // focus stays on the handle through all four, so a reader who opened it
    // reads on from where they were rather than from the top of the document.
    for (const key of ["Enter", "Enter", " ", " "]) {
      const before = disclosure.hasAttribute("open");
      pressKey(document, key);
      assert.equal(disclosure.hasAttribute("open"), !before, `"${key}" did not toggle the disclosure`);
      assert.equal(document.activeElement.tagName, "SUMMARY", `"${key}" moved focus off the handle`);
    }
    assert.ok(!disclosure.open, "the disclosure did not return to its shipped state");

    // Opened, the body is Social's note — and it is Social's note when shut
    // too, which is what stops the loading-state check above from being
    // satisfied by folding the words away instead of withholding them.
    handle.focus();
    pressKey(document, "Enter");
    assert.equal(disclosure.hasAttribute("open"), true, "the disclosure did not reopen");
    assert.equal(textOf(disclosure.querySelectorAll("p")[0]), REPORT_EMAIL_NOTE,
      "the opened disclosure says something other than Social's note");
  } finally {
    page.restore();
  }
});

test("arriving from a profile narrows the People link, and changes no words", async () => {
  const page = await openPostPage("?id=p-image&from=profile&author=Mina%20Okafor", seedOnly([SEED_POST]));
  try {
    assertExits(page, MINA, "from a profile");
    // Where the reader came from does not rename anything. The labels are the
    // same two the page ships for a visitor who has never seen either surface.
    assert.equal(textOf(page.document.querySelector("#page-title")), "Post published as Mina Okafor");
  } finally {
    page.restore();
  }
});

test("an unknown id is named as a missing post, with the feed still the way out", async () => {
  const page = await openPostPage("?id=p-gone", seedOnly([SEED_POST]));
  try {
    assert.match(textOf(page.panel), /Social post unavailable/);
    assert.match(textOf(page.panel), /No Social post exists at this link\./);
    assert.doesNotMatch(textOf(page.panel), /deleted|removed|expired|moved|private|signed-in|your post/i);
    assert.doesNotMatch(textOf(page.panel), /Display names on posts labelled/);
    // No post, no author: the h1 keeps the generic label it shipped with.
    assert.equal(textOf(page.document.querySelector("#page-title")), "Social post");
    assert.doesNotMatch(textOf(page.panel), /Try again|loading|could not be loaded/i);
    assert.ok(tabSequence(page.document).includes(page.panel.querySelector(".detail-state-feed")));
    assert.equal(page.panel.getAttribute("role"), "status");
    assert.equal(page.panel.getAttribute("aria-live"), "polite");
    assert.equal(page.panel.querySelector(".detail-state-message").getAttribute("role"), null);
    assert.equal(page.document.title, "Social post · Wawalu Lab");
    // No post, so no display name the People link's words could be about: the
    // feed is the one route this state offers.
    assertExits(page, null, "not found");
    const feed = page.panel.querySelector(".detail-state-feed");
    assert.equal(textOf(feed), "Open the Social feed");
    assert.equal(feed.getAttribute("href"), "/social.html");
    assert.ok(tabSequence(page.document).includes(page.document.querySelector("#post-back")));
  } finally {
    page.restore();
  }
});

test("a missing post reached from a profile still offers the feed it belonged to", async () => {
  const page = await openPostPage("?id=p-gone&from=profile&author=Mina%20Okafor", seedOnly([SEED_POST]));
  try {
    // The arriving link claimed a display name, but the page never resolved a
    // post under it, so it is not a name this page can say "this" about. The
    // People link stays withdrawn here too rather than trusting the URL.
    assertExits(page, null, "missing, from a profile");
    // The panel names the next step where it explains the problem, so a reader
    // who has just been told the post is gone does not have to look back up the
    // page for what to do about it.
    const feed = page.panel.querySelector(".detail-state-feed");
    assert.equal(feed.getAttribute("href"), "/social.html");
    assert.equal(textOf(feed), "Open the Social feed");
    // The site's two directories are both excluded: the header nav and the
    // footer's site map name every destination on every page, and neither is a
    // route this page offers. What is counted is what the page itself says —
    // the standing route out of the frame, and the panel's own action. Two, and
    // never a third: the pair is what a reader can hold at once.
    const toFeed = page.document.querySelectorAll("a")
      .filter((link) => link.getAttribute("href") === "/social.html"
        && !link.closest(".site-nav") && !link.closest("#site-footer"));
    // The panel's own action reads first, because the panel is where the post
    // would have been and now stands above the page's standing routes out.
    assert.deepEqual(toFeed.map(textOf), ["Open the Social feed", SOCIAL.label]);

    // Tab order agrees: the state's own next step, then the standing exit.
    const sequence = tabSequence(page.document);
    assert.ok(sequence.indexOf(feed) < sequence.indexOf(page.document.querySelector("#post-back")));
  } finally {
    page.restore();
  }
});

test("a failed lookup names the feed it could not reach, and retry can recover", async () => {
  let failing = true;
  const page = await openPostPage("?id=p-image", (url) => {
    if (failing) throw new TypeError("Failed to fetch");
    return seedOnly([SEED_POST])(url);
  });
  try {
    assert.match(textOf(page.panel), /Social post could not be opened/);
    assert.match(textOf(page.panel), /This Social post could not be loaded\./);
    assert.equal(textOf(page.panel.querySelector(".detail-state-feed")), "Open the Social feed");
    // Whole-page, not just the panel: the error state's action and the standing
    // exit both land on /social.html, so they have to be two readable routes and
    // not one label printed twice on the screen a stuck reader is looking at.
    const errorFeed = page.document.querySelectorAll("a")
      .filter((link) => link.getAttribute("href") === "/social.html"
        && !link.closest(".site-nav") && !link.closest("#site-footer"));
    assert.deepEqual(errorFeed.map(textOf), ["Open the Social feed", SOCIAL.label]);
    assert.doesNotMatch(textOf(page.panel), /private|signed-in|your post/i);
    assertExits(page, null, "failed");
    assert.equal(textOf(page.document.querySelector("h1#page-title")), "Social post");
    assert.equal(page.document.title, "Social post · Wawalu Lab");

    const retry = page.panel.querySelector("button");
    assert.equal(textOf(retry), "Try again");
    // A button, not a link: retrying re-runs the fetch in place rather than
    // reloading the page and losing everything already on screen.
    assert.equal(retry.type, "button");
    assert.ok(tabSequence(page.document).includes(retry));
    assert.ok(tabSequence(page.document).includes(page.panel.querySelector(".detail-state-feed")));
    assert.doesNotMatch(textOf(page.panel), /Loading this Social post|Social post unavailable/);
    assert.equal(retry.querySelectorAll("a").length, 0);

    const before = page.requests.length;
    failing = false;
    retry.click();
    assert.equal(textOf(page.panel.querySelector(".detail-loading-text")), "Loading this Social post…");
    assert.equal(page.panel.querySelector(".detail-retry"), null);
    await waitFor(page.settled, "the retry finished");

    assert.ok(page.requests.length > before, "the retry must actually re-run the fetch");
    assert.equal(textOf(page.document.querySelector("#page-title")), "Post published as Mina Okafor");
    assert.equal(textOf(page.panel.querySelector(".detail-caption")), "The middle card, ringed.");
    assert.doesNotMatch(textOf(page.panel), /could not be loaded|Try again/);
    assert.equal(page.panel.querySelectorAll("button").filter((b) => textOf(b) === "Try again").length, 0);
    assert.equal(page.panel.dataset.postState, "loaded");
    assertExits(page, MINA, "recovered");
  } finally {
    page.restore();
  }
});

test("not-found and failure keep both settled exit links keyboard reachable", async () => {
  const cases = [
    ["not found", seedOnly([SEED_POST])],
    ["failure", () => { throw new TypeError("Failed to fetch"); }],
  ];

  for (const [state, answer] of cases) {
    const page = await openPostPage("?id=p-gone", answer);
    try {
      const social = page.document.querySelector("#post-back");
      const publish = page.document.querySelector("#post-publish");
      const sequence = tabSequence(page.document);
      assert.equal(social.hidden, false, `${state}: the Social exit remains rendered`);
      assert.equal(publish.hidden, false, `${state}: the publish exit remains rendered`);
      assert.ok(sequence.includes(social), `${state}: the Social exit is keyboard focusable`);
      assert.ok(sequence.includes(publish), `${state}: the publish exit is keyboard focusable`);
    } finally {
      page.restore();
    }
  }
});

// The retry does not just re-run a fetch: it takes the page back through the
// wait. Held open on the second attempt, because the state between "the reader
// pressed Retry" and "the post arrived" is the one a failing network makes the
// reader sit in, and it has to be the same wait the page opened with.
test("a retry re-enters the wait in the post's shape, then lands the post in it", async () => {
  let failing = true;
  let release = null;
  const page = await openPostPage("?id=p-image", () => {
    if (failing) throw new TypeError("Failed to fetch");
    return new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
  });
  try {
    const panel = page.panel;
    assert.equal(panel.dataset.postState, "error");
    assert.deepEqual(skeletonSlots(panel), [], "a failed lookup is an answer, not a wait");

    failing = false;
    panel.querySelector(".detail-retry").click();
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the retry re-entered the wait");

    // One state again: the failure is gone from the document rather than sitting
    // under the placeholder, and the placeholder holds the same four slots.
    assert.equal(panel.dataset.postState, "loading");
    assert.equal(panel.getAttribute("aria-busy"), "true");
    assert.equal(panel.querySelectorAll(".detail-state-message").length, 0);
    assert.equal(panel.querySelectorAll("button").length, 0);
    assert.deepEqual(skeletonSlots(panel), ["author-metadata", "caption", "optional-image"]);
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), "Loading this Social post…");

    await waitFor(() => release, "the retry issued its request");
    release();
    await waitFor(page.settled, "the retry recovered");

    assert.equal(panel.dataset.postState, "loaded");
    assert.deepEqual(skeletonSlots(panel), []);
    assert.equal(panel.querySelectorAll(".detail-post").length, 1);
    assert.equal(textOf(panel.querySelector(".detail-caption")), "The middle card, ringed.");
  } finally {
    page.restore();
  }
});

test("a visit with no id is told what the page needs, and still has one way out", async () => {
  const page = await openPostPage("", () => { throw new Error("a page with no id must not ask the network"); });
  try {
    // The same words as any other link that failed to reach a post: a reader
    // who was handed a truncated URL is not in a different situation from one
    // handed a stale id, and should not have to work out that they are.
    assert.match(textOf(page.panel), /Social post unavailable/);
    assert.match(textOf(page.panel), /No Social post exists at this link\./);
    assert.equal(page.requests.length, 0);
    assertExits(page, null, "no id");
    // The one next step, in the panel that explains why it is needed.
    assert.equal(textOf(page.panel.querySelector(".detail-state-feed")), "Open the Social feed");
  } finally {
    page.restore();
  }
});

test("the loading state is one announced line in the post's region, and takes no focus", async () => {
  // Held open: the seed never answers, so the page stays in its loading state
  // for as long as the assertions need it.
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    const panel = page.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelector(".detail-loading"), "the loading state rendered");

    const state = panel.querySelector(".detail-loading");
    assert.equal(panel.getAttribute("aria-busy"), "true");
    assert.equal(panel.getAttribute("role"), "status", "the state is announced without stealing focus");
    assert.equal(state.getAttribute("role"), null, "the update uses the page's persistent live region");
    assert.equal(page.document.activeElement, null, "nothing may take focus on load");
    assert.equal(textOf(state.querySelector(".detail-loading-text")), "Loading this Social post…");
    assert.doesNotMatch(textOf(panel), /Display names on posts labelled/);
    // Nothing is named yet, so the h1 names the page — the same words a reader
    // sees in the shipped markup before any script runs.
    assert.equal(textOf(page.document.querySelector("#page-title")), "Social post");
    assert.equal(page.document.title, "Social post · Wawalu Lab");
    // The state says the wait once, in words, and holds the post's shape under
    // it: no chip, no heading, no second explanation.
    assert.equal(panel.querySelectorAll(".detail-state-message").length, 0);
    assert.equal(panel.querySelectorAll("h2").length, 0);
    assert.equal(state.getAttribute("aria-labelledby"), null);
    assert.deepEqual(skeletonSlots(panel), ["author-metadata", "caption", "optional-image"]);
    assert.equal(panel.querySelectorAll(".detail-skeleton")[0].getAttribute("aria-hidden"), "true");
    assert.ok(panel.querySelector("article.detail-skeleton"), "the wait uses the loaded post's semantic container");
    assert.equal(panel.querySelector(".detail-skeleton").hasAttribute("inert"), true, "the placeholder can never enter the tab order");
    const skeleton = panel.querySelector(".detail-skeleton");
    assert.ok(skeleton.querySelector('[data-post-skeleton-slot="author-metadata"]'));
    assert.ok(skeleton.querySelector('[data-post-skeleton-slot="caption"]'));
    assert.ok(skeleton.querySelector('figure[data-post-skeleton-slot="optional-image"]'));
    // The placeholder is shape only: it must not put words on the page that a
    // reader would try to read, or that the announcement would read out.
    assert.equal(textOf(panel.querySelector(".detail-skeleton")).trim(), "");
    // The frame around it still says what the page is, so the region is never
    // an unexplained blank.
    assert.match(textOf(page.document.querySelector(".hero-post")),
      /Posts labeled “Example post” are invented to show how Social works; they use no customer or production data\./);
    assertExits(page, null, "loading");
    assert.equal(textOf(page.document.querySelector("#post-people")), "", "loading must not expose an empty or placeholder display name");
    assert.equal(page.document.querySelector("#post-people").hidden, true);
    // Nothing inside the waiting region is tabbable, so the exit stays the
    // first thing on the page a keyboard reader reaches after the site frame.
    assert.equal(tabSequence(page.document).filter((node) => node.closest("#post-detail")).length, 0);

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assert.equal(panel.getAttribute("aria-busy"), "false");
    assertExits(page, MINA, "after loading");
  } finally {
    page.restore();
  }
});

// The state a visitor meets before a single line of this page's script has run.
// A shared link is opened cold, and the markup paints first; the region used to
// ship empty, so the page read as a heading, a sentence, and a hole.
test("the page opens already saying it is loading, and the post replaces that line", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    const panel = page.document.querySelector("#post-detail");

    // Shipped markup, no module imported yet.
    assert.equal(panel.dataset.postState, "loading");
    assert.equal(panel.getAttribute("aria-busy"), "true");
    assert.equal(panel.querySelectorAll(".detail-loading").length, 1);
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), "Loading this Social post…");
    assert.equal(panel.getAttribute("role"), "status");
    assert.equal(panel.querySelector(".detail-loading").getAttribute("role"), null);
    // The placeholder is in the markup too — the wait a cold visitor meets is
    // the shape of the post, not a line of text the post then pushes down.
    assert.deepEqual(skeletonSlots(panel), ["author-metadata", "caption", "optional-image"]);
    // The states that explain an absent post are not in the markup at all, so
    // the wait and an unavailable panel cannot be read together at any point.
    assert.equal(panel.querySelectorAll(".detail-state-message").length, 0);
    assert.equal(panel.querySelectorAll(".detail-post").filter((node) => !node.classList.contains("detail-skeleton")).length, 0);
    // And it takes nothing away from the exit above it.
    assertExits(page, null, "before the script runs");
    assert.equal(tabSequence(page.document).filter((node) => node.closest("#post-detail")).length, 0);

    // Held open, so the script's own render of the same line can be read.
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");

    assert.equal(panel.dataset.postState, "loading", "the script agrees with the markup it replaced");
    assert.equal(panel.querySelectorAll(".detail-loading").length, 1, "one wait line, not the shipped one plus a second");
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), "Loading this Social post…");
    assert.equal(panel.querySelectorAll(".detail-state-message").length, 0);
    // And one placeholder: the script redraws the wait the markup shipped, it
    // does not stack a second set of slots under the first.
    assert.deepEqual(skeletonSlots(panel), ["author-metadata", "caption", "optional-image"]);
    assert.equal(panel.querySelectorAll(".detail-skeleton").length, 1);

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");

    // Resolved: one state, and the wait is gone rather than pushed off screen.
    assert.equal(panel.dataset.postState, "loaded");
    assert.equal(panel.querySelectorAll(".detail-loading").length, 0);
    // The placeholder goes with it. A shimmer block left under a rendered post
    // is a page still telling the reader it is working.
    assert.deepEqual(skeletonSlots(panel), []);
    assert.equal(panel.querySelectorAll(".detail-post").length, 1);
    assert.equal(panel.getAttribute("aria-busy"), "false");
    assert.doesNotMatch(textOf(panel), /Loading this post/);
    assert.equal(textOf(page.document.querySelector("#page-title")), "Post published as Mina Okafor");
  } finally {
    page.restore();
  }
});

// The other exit from the loading state: no post to show, one state on the
// region, and the wait line gone rather than sitting under the explanation.
test("a missing post leaves the loading state behind entirely", async () => {
  const page = await openPostPage("?id=p-gone", seedOnly([SEED_POST]));
  try {
    const panel = page.panel;
    assert.equal(panel.dataset.postState, "not-found");
    assert.equal(panel.querySelectorAll(".detail-loading").length, 0, "the wait must not survive under the explanation");
    assert.doesNotMatch(textOf(panel), /Loading this post/);
    assert.equal(panel.querySelectorAll(".detail-state-message").length, 1);
    assert.equal(panel.getAttribute("aria-busy"), "false");
    // The body still carries a way forward, alongside the standing exit above.
    assert.equal(textOf(panel.querySelector(".detail-state-feed")), "Open the Social feed");
  } finally {
    page.restore();
  }
});

test("the failed state reads the post's region and its retry, then the back link", async () => {
  const page = await openPostPage("?id=p-image", () => { throw new TypeError("Failed to fetch"); });
  try {
    const { document } = page;
    const back = document.querySelector("#post-back");
    const retry = page.panel.querySelector(".detail-retry");

    // Document order, which is tab order here: the post's region and the one
    // action it owns, then the page's standing way out. A reader who failed to
    // get the post reaches the control that can recover it before the control
    // that abandons it.
    const sequence = tabSequence(document);
    assert.ok(sequence.includes(back) && sequence.includes(retry), "both controls are reachable by keyboard");
    assert.ok(sequence.indexOf(retry) < sequence.indexOf(back), "the retry comes before the exit");
    assert.ok(retry.closest("#post-detail"), "the retry belongs to the post's region, not the page frame");
    // The panel offers both a way on to the feed and a retry.
    assert.equal(page.panel.querySelectorAll("button").length, 1);
    assert.equal(page.panel.querySelectorAll("a").length, 1);
    assert.equal(textOf(page.panel.querySelector("a")), "Open the Social feed");
  } finally {
    page.restore();
  }
});

test("a retry that succeeds puts the reader on the post, not back at the top", async () => {
  let failing = true;
  const page = await openPostPage("?id=p-image", (url) => {
    if (failing) throw new TypeError("Failed to fetch");
    return seedOnly([SEED_POST])(url);
  });
  try {
    const retry = page.panel.querySelector(".detail-retry");
    retry.focus();
    assert.equal(page.document.activeElement, retry);

    // A retry that fails again must not drop focus on the floor: the button the
    // reader is standing on is replaced by a new one, so focus follows it.
    retry.click();
    await waitFor(page.settled, "the second failure rendered");
    const second = page.panel.querySelector(".detail-retry");
    assert.notEqual(second, retry, "the failed state re-rendered");
    assert.equal(page.document.activeElement, second, "focus follows the retry it replaced");

    failing = false;
    second.click();
    await waitFor(page.settled, "the retry recovered");
    // And when it works, focus lands on what was asked for. -1 keeps the post
    // out of the tab sequence, so nothing new appears in it.
    const article = page.panel.querySelector(".detail-post");
    assert.equal(page.document.activeElement, article);
    assert.equal(article.getAttribute("tabindex"), "-1");
    assert.equal(tabSequence(page.document).includes(article), false);
  } finally {
    page.restore();
  }
});

// The clipboard the shipped page reaches for. post-page.js injects nothing —
// the browser's own clipboard is read at press time — so a test that wants to
// watch the write has to stand one on the global and put it back afterwards.
// With no writeText at all, the browser has no clipboard to offer.
function installClipboard(writeText) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const clipboard = writeText ? { writeText } : undefined;
  Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
  return () => Object.defineProperty(globalThis, "navigator", saved);
}

const PERMALINK = "https://labs.wawalu.org/post.html?id=p-image";
const RETIRED_ADDRESS_SENTENCE = "Copy this page’s address to share this post.";

// The one act this page can perform on the post it is showing. Asserted end to
// end because both halves of it are only true together: the page reads its id
// out of `?id=`, and the address the button copies has to be a link that reads
// back to the same post.
test("a loaded post can hand over its own link, and says so where the post is", async () => {
  let copied = null;
  const restoreClipboard = installClipboard(async (value) => { copied = value; });
  // Opened the way a feed links here: with the author and provenance those
  // surfaces add, and a fragment. What is copied is the post, not this reader's
  // route to it.
  const page = await openPostPage("?id=p-image&author=Mina%20Okafor&from=profile", seedOnly([SEED_POST]), "#comments");
  try {
    assert.equal(page.document.querySelectorAll(".share-button").length, 1, "one copy control on the page");
    const copy = page.panel.querySelector(".share-button");
    assert.equal(textOf(copy), "Copy link to this post");
    assert.equal(copy.tagName, "BUTTON");
    assert.ok(copy.closest("#post-detail"), "the control belongs to the post's region, not the page frame");
    // Nothing reaches the clipboard on render.
    assert.equal(copied, null);
    assert.equal(textOf(page.panel.querySelector(".share-status")), "");

    copy.click();
    await waitFor(() => copied !== null, "the clipboard was written");
    assert.equal(copied, PERMALINK);
    await waitFor(() => textOf(page.panel.querySelector(".share-status")) !== "", "the control reported what happened");
    const status = page.panel.querySelector(".share-status");
    assert.equal(textOf(status), "Link copied.");
    assert.equal(status.getAttribute("role"), "status");
    assert.equal(status.getAttribute("aria-live"), "polite");
    assert.equal(page.panel.querySelectorAll("input").length, 0, "a copy that worked draws no manual field");
    // The button replaced the sentence that sent readers to the address bar.
    assert.equal(textOf(page.document.body).includes(RETIRED_ADDRESS_SENTENCE), false);

    // Reading order, and so tab order: the post, then the control that copies
    // it, then the page's standing routes out — by document position, with no
    // tabindex spent on any of it.
    const sequence = tabSequence(page.document);
    assert.equal(copy.getAttribute("tabindex"), null);
    assert.ok(sequence.includes(copy), "the control is reachable by keyboard");
    assert.ok(sequence.indexOf(page.panel.querySelector(".detail-author-link")) < sequence.indexOf(copy),
      "the post's own content is reached before the control that copies its link");
    for (const id of ["#post-back", "#post-people", "#post-publish"]) {
      assert.ok(sequence.indexOf(copy) < sequence.indexOf(page.document.querySelector(id)),
        `the copy control precedes ${id}`);
    }
    // It takes nothing away from the routes off the page.
    assertExits(page, MINA, "with a copy control");
  } finally {
    page.restore();
    restoreClipboard();
  }
});

// Tab order by pressing Tab, not only by index: from the post's last stop, one
// press reaches the control and the next reaches the feed link.
test("Tab moves from the post to its copy control, then reporting, then the feed", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  try {
    const sequence = tabSequence(page.document);
    const copy = page.panel.querySelector(".share-button");
    const before = sequence[sequence.indexOf(copy) - 1];
    assert.ok(before.closest(".detail-post"), "the stop before the control is the post's own content");
    before.focus();
    // pressTab restarts at the first stop when nothing is focused, so the start
    // is confirmed before stepping.
    assert.ok(page.document.activeElement === before, "Tab starts from the post");
    assert.equal(textOf(pressTab(page.document)), "Copy link to this post");
    assert.equal(textOf(pressTab(page.document)), "Report post");
    const next = pressTab(page.document);
    assert.equal(next.id, "post-back");
    assert.equal(textOf(next), "Read the Social feed");
  } finally {
    page.restore();
  }
});

// A refused write and a browser with no clipboard end the same way: the link in a
// read-only field, focused and selected, with the instruction and no success.
test("a clipboard that refuses or is missing hands over the link to copy by hand", async () => {
  const cases = [
    ["refused", async () => { throw new Error("denied"); }],
    ["missing", undefined],
  ];
  for (const [name, writeText] of cases) {
    const restoreClipboard = installClipboard(writeText);
    const page = await openPostPage("?id=p-image&from=profile", seedOnly([SEED_POST]));
    // The harness models no text selection, so select() is counted instead.
    const proto = Object.getPrototypeOf(page.document.createElement("input"));
    proto.select = function () { this.selected = (this.selected ?? 0) + 1; };
    try {
      const copy = page.panel.querySelector(".share-button");
      const status = page.panel.querySelector(".share-status");
      for (const press of [1, 2]) {
        copy.click();
        await waitFor(() => textOf(status) !== "", `${name}: the control reported the refusal`);
        const fields = page.panel.querySelectorAll("input");
        assert.equal(fields.length, 1, `${name}, press ${press}: one manual field, never a second`);
        const field = fields[0];
        assert.equal(field.value, PERMALINK);
        assert.equal(field.getAttribute("readonly"), "", "read as the attribute the control sets");
        const labels = page.panel.querySelectorAll(`label[for="${field.id}"]`);
        assert.equal(labels.length, 1);
        assert.equal(textOf(labels[0]), "Link to this post for manual copying");
        assert.ok(page.document.activeElement === field, `${name}: focus moved to the field`);
        assert.equal(field.selected, press, `${name}: the field's text was selected`);
        assert.ok(textOf(status).includes("Select the text and use your device’s copy command."));
        assert.equal(textOf(page.panel).includes("Link copied."), false, `${name}: a refusal said it copied`);
      }
    } finally {
      delete proto.select;
      page.restore();
      restoreClipboard();
    }
  }
});

// The states with no post: a control offering to copy a link to a post that is
// not there would hand over an address for a page that says the same nothing.
test("no state without a post offers to copy a link to one", async () => {
  const cases = [
    ["not found", "?id=p-gone", seedOnly([SEED_POST])],
    ["failure", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [state, search, answer] of cases) {
    const page = await openPostPage(search, answer);
    try {
      assert.equal(page.panel.querySelectorAll(".share-button").length, 0, `${state}: a link to copy without a post`);
      assert.equal(page.panel.querySelectorAll(".share-status").length, 0, `${state}: a confirmation with nothing to confirm`);
      assert.equal(page.panel.querySelectorAll("input").length, 0, `${state}: a manual-copy field with no post`);
      assert.equal(textOf(page.document.getElementById("main-content")).includes("Copy link to this post"), false,
        `${state}: the label survived into a state with no post`);
    } finally {
      page.restore();
    }
  }
});

// Before the script runs at all, and while the lookup is still running: the
// shipped markup and the wait are both states with no post in them.
test("the wait a cold visitor meets offers no link to copy", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    assert.equal(page.document.querySelectorAll(".share-button").length, 0, "the shipped markup offers a copy before a post exists");

    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");
    const panel = page.document.querySelector("#post-detail");
    assert.equal(panel.querySelectorAll(".share-button").length, 0, "the wait offers a copy before a post exists");
    assert.equal(panel.querySelectorAll("input").length, 0, "the wait draws a manual-copy field before a post exists");
    // Which is also why nothing inside the waiting region is tabbable yet.
    assert.equal(tabSequence(page.document).filter((node) => node.closest("#post-detail")).length, 0);

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assert.equal(panel.querySelectorAll(".share-button").length, 1, "the post brought the control with it");
  } finally {
    page.restore();
  }
});

// Reporting is available only after a post resolves (#2570).
const reportControls = (document) => ({
  buttons: document.querySelectorAll(".post-report-button").length,
  labelled: document.querySelectorAll("button").filter((node) => textOf(node) === REPORT_POST_LABEL).length,
  panels: document.querySelectorAll("#post-report-panel").length,
});

// The sentence that points at the control, byte for byte, in the page a reader
// actually gets. It names the control by the one name every surface uses for
// it — so a renamed control fails here rather than leaving a reader hunting for
// words that are no longer on the screen — and it is on the page in exactly the
// state that draws the control. The way out is named by the words its link
// carries, and that one holds in every state.
function assertReportingRouteReads(document, where, drawn) {
  assert.equal(textOf(document.body).split(INVITATION_REPORT).length - 1, drawn ? 1 : 0,
    drawn ? `${where}: the page does not state the reporting route exactly once`
      : `${where}: the page routes a reader to a reporting control it has not drawn`);
  assert.ok(INVITATION_REPORT.includes(REPORT_POST_LABEL), "the route names the reporting control something else");
  const social = document.querySelector("#post-back");
  assert.equal(textOf(social), SOCIAL.label, `${where}: the route names a Social link the page does not ship`);
  assert.equal(social.getAttribute("href"), SOCIAL.href, `${where}: the named link does not go to Social`);
  assert.doesNotMatch(textOf(document.body), /Report post is on Social, not on this page/);
}

test("the permalink offers reporting only once a post resolves", async () => {
  const cold = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    assert.deepEqual(reportControls(cold.document), { buttons: 0, labelled: 0, panels: 0 },
      "the shipped markup offers a reporting control");
    assertReportingRouteReads(cold.document, "before the script runs", false);

    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([SEED_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "loading", "the script took the region");
    assert.deepEqual(reportControls(cold.document), { buttons: 0, labelled: 0, panels: 1 },
      "the wait offers a reporting control");

    assert.equal(cold.document.querySelector("#post-report-guidance"), null);
    release();
    await waitFor(() => cold.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    const panel = cold.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-post").filter((node) => !node.classList.contains("detail-skeleton")).length === 1,
      "the real post replaced the placeholder");
    // The loaded post: the state a reader would expect the control beside, and
    // the one the sentence has to be true of. The post brought its own control
    // with it — Copy link to this post — so this is a count over real buttons.
    assert.deepEqual(reportControls(cold.document), { buttons: 1, labelled: 1, panels: 1 },
      "a loaded post must offer reporting");
    assert.equal(cold.document.querySelectorAll("button").length > 0, true, "no button rendered, so the count above proves nothing");
    assertReportingRouteReads(cold.document, "once the post rendered", true);
  } finally {
    cold.restore();
  }

  for (const [state, search, answer] of [
    ["not-found", "?id=p-gone", seedOnly([SEED_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      assert.equal(page.panel.dataset.postState, state, `the page landed in ${page.panel.dataset.postState}, not ${state}`);
      assert.deepEqual(reportControls(page.document), { buttons: 0, labelled: 0, panels: 1 },
        `${state}: a reporting control with no post to report`);
      assert.equal(page.document.querySelector("#post-report-guidance"), null);
      assertReportingRouteReads(page.document, state, false);
    } finally {
      page.restore();
    }
  }
});

test("single post: shared report preselection, validation, retained draft, retry and focus", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([SEED_POST]));
  const { document } = page;
  const get = (id) => document.querySelector(`#post-report-${id}`);
  try {
    const button = document.querySelector(".post-report-button");
    assert.equal(button.dataset.postId, SEED_POST.id);
    const guidance = document.querySelector("#post-report-guidance");
    assert.equal(button.getAttribute("aria-describedby"), guidance.id);
    assert.match(textOf(guidance), /Concerned about this post\?.*attached automatically/);
    assert.equal(button.parentNode, guidance.parentNode);
    assert.match(button.getAttribute("aria-label"), /^Report post by Mina Okafor, /);
    button.click();
    assert.equal(document.activeElement.id, "post-report-title");
    assert.equal(get("panel").getAttribute("aria-labelledby"), "post-report-title");
    assert.match(textOf(get("post")), /Mina Okafor: “Focus rings landed everywhere\.”/);
    // The harness cannot Tab from tabindex=-1; inspect natural panel order.
    assert.equal(tabSequence(document).filter((node) => node.closest("#post-report-panel"))[0].id, "post-report-reason-0");
    get("submit").click();
    assert.equal(get("reason-error").getAttribute("role"), "alert");
    assert.equal(get("reason-error").hidden, false);
    assert.equal(document.activeElement.id, "post-report-reason-0");
    get("reason-2").click();
    get("context").value = "Please review this.";
    get("email").value = "invalid";
    get("submit").click();
    assert.equal(document.activeElement.id, "post-report-email");
    assert.equal(get("email").getAttribute("aria-invalid"), "true");
    get("email").value = "visitor@example.org";
    for (const close of [() => pressKey(document, "Escape"), () => get("close").click()]) {
      close();
      assert.equal(get("panel").hidden, true);
      assert.ok(document.activeElement === button);
      button.click();
      assert.equal(get("reason-2").checked, true);
      assert.equal(get("context").value, "Please review this.");
      assert.equal(get("email").value, "visitor@example.org");
    }
    const sent = [];
    let finish;
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "/api/post-reports");
      sent.push(JSON.parse(init.body));
      if (sent.length === 1) return new Promise((resolve) => {
        finish = () => resolve({ ok: false, status: 503, json: async () => ({}) });
      });
      return { ok: true, json: async () => ({ status: "received" }) };
    };
    get("submit").click();
    assert.equal(get("submit").disabled, true);
    get("close").click();
    pressKey(document, "Escape");
    assert.equal(get("panel").hidden, false, "cannot close an in-flight report");
    finish();
    await waitFor(() => !get("retry").hidden, "failed send offers retry");
    assert.match(textOf(get("status")), /Your report was not sent/);
    assert.equal(get("status").getAttribute("aria-live"), "polite");
    assert.equal(document.activeElement.id, "post-report-retry");
    get("retry").click();
    await waitFor(() => get("form").hidden, "retry succeeds");
    assert.deepEqual(sent, Array.from({ length: 2 }, () => ({ post_id: SEED_POST.id, reason: "spam", context: "Please review this.", email: "visitor@example.org" })));
    assert.match(textOf(get("status")), /^Report sent\./);
    assert.equal(document.activeElement.id, "post-report-status");
    get("close").click();
    assert.ok(document.activeElement === button);
    button.click();
    assert.equal(get("form").hidden, false);
    assert.equal(get("reason-2").checked, false);
    assert.equal(get("context").value, "");
    assert.equal(get("email").value, "visitor@example.org");
  } finally { page.restore(); }
});

// Shared-link classification must not depend on a second, unrelated source.
const SHARED_UUID = "a4e749d7-40a3-4cc0-96dd-920e378eedc3";
for (const status of [400, 404, 410]) {
  test(`shared API ${status} is unavailable without a demo fallback or Retry`, async (t) => {
    const page = await openPostPage(`?id=${SHARED_UUID}`, async () => ({ ok: false, status }));
    t.after(() => page.restore());
    assert.deepEqual(page.requests, [`/api/social-posts/${SHARED_UUID}`]);
    assert.equal(page.panel.dataset.postState, "not-found");
    assert.match(textOf(page.panel), /Social post unavailable/);
    assert.match(textOf(page.panel), /No Social post exists at this link\./);
    assert.doesNotMatch(textOf(page.panel), /deleted|removed|expired|moved|Try again/i);
    assert.equal(page.panel.querySelector(".detail-retry"), null);
    const feed = page.panel.querySelector(".detail-state-feed");
    assert.equal(feed.getAttribute("href"), "/social.html");
    assert.equal(textOf(feed), "Open the Social feed");
  });
}

for (const id of ["", "broken/id", "<post>", " space ", "x".repeat(101)]) {
  test(`malformed shared identifier ${JSON.stringify(id)} never requests or offers Retry`, async (t) => {
    const page = await openPostPage(`?id=${encodeURIComponent(id)}`, () => { throw new Error("offline"); });
    t.after(() => page.restore());
    assert.deepEqual(page.requests, []);
    assert.equal(page.panel.dataset.postState, "not-found");
    assert.equal(page.panel.querySelector(".detail-retry"), null);
  });
}

for (const outcome of ["loaded", "error", "not-found"]) {
  test(`shared retry announces pending then ${outcome} without stealing departed focus`, async (t) => {
    let release;
    let attempts = 0;
    const page = await openPostPage(`?id=${SHARED_UUID}`, () => {
      if (++attempts === 1) return { ok: false, status: 503 };
      return new Promise((resolve) => { release = resolve; });
    });
    t.after(() => page.restore());
    assert.equal(page.panel.dataset.postState, "error");
    const retry = page.panel.querySelector(".detail-retry");
    assert.equal(textOf(retry), "Try again");
    retry.focus();
    pressKey(page.document, "Enter");
    assert.equal(page.document.activeElement, page.panel, "focus stays at the persistent post region while waiting");
    assert.equal(page.panel.dataset.postState, "loading");
    assert.match(textOf(page.panel), /Loading this Social post…/);
    assert.equal(page.panel.querySelector(".detail-retry"), null);
    assert.equal(page.panel.querySelector(".detail-state-feed"), null);
    assert.equal(page.panel.getAttribute("aria-live"), "polite");
    assert.equal(page.panel.getAttribute("aria-atomic"), "true");
    const exit = page.document.querySelector("#post-back");
    exit.focus();
    release(outcome === "loaded"
      ? { ok: true, status: 200, json: async () => ({ post: { id: SHARED_UUID, author: SEED_POST.author, content: SEED_POST.body, timestamp: SEED_POST.createdAt } }) }
      : { ok: false, status: outcome === "error" ? 500 : 404 });
    await waitFor(page.settled, "retry settled");
    assert.equal(attempts, 2);
    assert.equal(page.panel.dataset.postState, outcome);
    assert.equal(page.panel.getAttribute("aria-busy"), "false");
    assert.equal(page.document.activeElement, exit);
    // A second failure is the failure state again, once: one Try again, one
    // feed link, never a stack left over from the first attempt (#2920).
    const actions = { loaded: [0, 0], error: [1, 1], "not-found": [0, 1] }[outcome];
    assert.deepEqual([page.panel.querySelectorAll(".detail-retry").length,
      page.panel.querySelectorAll(".detail-state-feed").length], actions);
    if (outcome === "error") assert.equal((textOf(page.panel).match(/This Social post could not be loaded\./g) ?? []).length, 1);
  });
}

test("an older retry cannot overwrite the most recent request", async (t) => {
  const pending = [];
  let attempts = 0;
  const page = await openPostPage("?id=p-image", () => {
    if (++attempts === 1) throw new Error("offline");
    return new Promise((resolve) => pending.push(resolve));
  });
  t.after(() => page.restore());
  const oldRetry = page.panel.querySelector(".detail-retry");
  oldRetry.click();
  oldRetry.click();
  assert.equal(pending.length, 2);
  pending[1](seedResponse([SEED_POST]));
  await waitFor(page.settled, "newest request settled");
  pending[0]({ ok: false, status: 500 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.panel.dataset.postState, "loaded");
  assert.match(textOf(page.panel), /Focus rings landed everywhere/);
});

test("a response for an earlier identifier cannot replace the navigated post", async (t) => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-old" } });
  t.after(() => page.restore());
  let navigate;
  window.addEventListener = (type, handler) => { if (type === "popstate") navigate = handler; };
  const pending = [];
  globalThis.fetch = () => new Promise((resolve) => pending.push(resolve));
  await importPageModule("/post-page.js");
  window.location.search = "?id=p-image";
  navigate();
  pending[1](seedResponse([SEED_POST]));
  const panel = page.document.querySelector("#post-detail");
  await waitFor(() => panel.dataset.postState === "loaded", "new identifier loaded");
  pending[0](seedResponse([]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(panel.dataset.postState, "loaded");
  assert.match(textOf(panel), /Focus rings landed everywhere/);
});
