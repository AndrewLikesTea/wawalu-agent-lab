// The four states of the single-post permalink, drawn end to end.
//
// A link pasted into a chat window is opened cold by someone with no context,
// and it has to say what happened whichever way the lookup goes. There are
// exactly four answers — loading, loaded, not-found, error — and this file's
// central claim is that exactly one of them is *in the document* at a time.
// Not one visible: one present. A state hidden with CSS or folded into a closed
// disclosure still contributes its heading to the page's heading count and is
// still reachable by a screen reader, so the inactive branches have to be gone.
//
// Two harness notes, both learned the hard way in this repo:
//   * never assert that a queried node equals null — that walks the whole
//     parsed page and hangs well past the test timeout. Count instead.
//   * this harness models no layout, so text inside a collapsed disclosure
//     still reads as present. Which is the second reason absence, not hiding,
//     is the thing being asserted.

import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DomEvent, loadPage, parseHtml, pressEnter, pressTab, tabSequence, textOf } from "./support/browser.js";
import { postDetailHref } from "../src/social-links.js";
import { POST_EXAMPLE_PROVENANCE, POST_PUBLISHED_PROVENANCE, postProvenanceSentence } from "../src/post-detail.js";
import { EXAMPLE_POST_LABEL, FEED_LOADING_LINE, PUBLISHED_POST_REACH, PUBLISHED_POST_TERMS } from "../src/social.js";
import { loadingSummaryText } from "../src/profile.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { POST_COPY_LABEL } from "../src/post-share.js";

const SEED_URL = "/social-demo-data.json";

const IMAGE_POST = {
  id: "p-image",
  author: "Mina Okafor",
  body: "Focus rings landed everywhere.",
  caption: "The middle card, ringed.",
  createdAt: "2026-07-14T09:00:00.000Z",
  likes: 3,
  comments: 1,
  image: { src: "/media/focus-ring.svg", alt: "A card wrapped in a blue focus ring", width: 1200, height: 900 },
};

const TEXT_POST = {
  id: "p-text",
  author: "Rowan Diaz",
  body: "Shipped the retry path today.",
  createdAt: "2026-07-15T11:30:00.000Z",
  likes: 1,
  comments: 0,
};

// The headline each state puts on screen. Whichever one is active, the other
// three of these must not appear anywhere in the page's text.
const STATE_HEADLINES = {
  loading: "Loading this Social post…",
  loaded: "Post published as Mina Okafor",
  "not-found": "Social post unavailable",
  error: "Social post could not be opened",
};

const seedResponse = (posts) => ({ ok: true, status: 200, json: async () => ({ posts }) });

async function openPostPage(search, answer) {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search } });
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

const seedOnly = (posts) => (url) => {
  if (url === SEED_URL) return seedResponse(posts);
  throw new Error(`Unexpected request: ${url}`);
};

// One state, counted rather than inspected for absence. Every state panel — the
// wait, the post, and both unresolved explanations — carries the same marker,
// so a second one anywhere in the document fails here whether it is on screen,
// off screen, or inside something collapsed.
function assertOneState(page, expected, where) {
  const panels = page.document.querySelectorAll("[data-post-state-panel]");
  const present = panels.map((node) => node.getAttribute("data-post-state-panel"));
  assert.deepEqual(present, [expected], `${where}: expected exactly the ${expected} state, found ${present.join(" + ") || "none"}`);

  // The region agrees with the panel it is holding: one value, one state.
  assert.equal(page.panel.dataset.postState, expected, `${where}: the region names the state it holds`);

  // And no other state's headline survives in the text — including any that a
  // stylesheet might have hidden rather than removed.
  const text = textOf(page.document.querySelector("main"));
  for (const [state, headline] of Object.entries(STATE_HEADLINES)) {
    if (state === expected) continue;
    assert.equal(text.includes(headline), false, `${where}: the ${state} state's "${headline}" is still in the page`);
  }

  // At most one state heading in the panel: the two unresolved states own an
  // h2, the wait is a status line, and a loaded post is headed by the page's h1.
  const headings = page.panel.querySelectorAll(".empty-title");
  assert.equal(headings.length, ["not-found", "error"].includes(expected) ? 1 : 0, `${where}: state headings in the panel`);
}

/* ------------------------------- not found -------------------------------- */

test("a post id that does not exist is headed as not found, with no wait left behind", async () => {
  const page = await openPostPage("?id=p-never-existed", seedOnly([IMAGE_POST, TEXT_POST]));
  try {
    const heading = page.panel.querySelector(".empty-title");
    assert.equal(textOf(heading), "Social post unavailable");
    assert.match(textOf(page.panel), /No Social post exists at this link\./);
    assert.doesNotMatch(textOf(page.panel), /removed|private|signed-in|your post/i);

    // The line the page ships with is gone, not pushed below the explanation.
    assert.equal(textOf(page.panel).includes(STATE_HEADLINES.loading), false);
    assert.equal(page.panel.querySelectorAll(".detail-loading").length, 0);

    // A way back to the feed lives with the explanation, so the next step is
    // named in the same place as the problem.
    const feed = page.panel.querySelector(".detail-state-feed");
    assert.equal(feed.tagName, "A");
    assert.equal(feed.getAttribute("href"), "/social.html");
    assert.equal(textOf(feed), "Open the Social feed");

    // Nothing to retry: the feed answered, and asking it again cannot change
    // the answer. Only the error state owns a retry.
    assert.equal(page.panel.querySelectorAll("button").length, 0);

    assertOneState(page, "not-found", "an id that does not exist");
  } finally {
    page.restore();
  }
});

// The wait and the answer share one slot, and the slot is the guarantee.
//
// Held open across the transition rather than sampled at the end: the claim is
// not "the not-found state looks right afterwards", it is that the sentence a
// reader was given while the lookup ran is *gone from the document* the moment
// there is an answer, because the same region was emptied and refilled. Two
// nodes toggled by a class or by `hidden` would pass an end-state check and
// still leave the loading sentence in the accessibility tree — and would leave
// the next render path someone adds free to show both.
test("the wait and the not-found answer are one slot, so they can never both stand", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-never-existed" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = page.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    // While it runs: the wait, and nothing else claiming to be a state.
    assert.equal(panel.querySelectorAll("[data-post-state-panel]").length, 1);
    assert.equal(textOf(panel).includes("Social post unavailable"), false, "the answer must not be pre-rendered behind the wait");
    assert.match(textOf(panel), /Loading this Social post…/, "the wait names what is coming");

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the lookup settled");

    // Afterwards: the answer in words, and not one node of the wait left — not
    // hidden, not emptied, not carried along beside it. Counted, never compared
    // against null, which walks the whole parsed page.
    assert.equal(panel.querySelectorAll(".detail-loading").length, 0);
    assert.equal(panel.querySelectorAll(".detail-loading-text").length, 0);
    assert.equal(panel.querySelectorAll("[data-post-state-panel]").length, 1);
    assert.equal(textOf(page.document.querySelector("main")).includes(STATE_HEADLINES.loading), false);
    assert.match(textOf(panel), /No Social post exists at this link\./);

    // One slot: the same region node held both, so there is no second element
    // for a later state to be parked in.
    assert.equal(page.document.querySelectorAll("#post-detail").length, 1);
    assert.equal(panel.dataset.postState, "not-found");

    // And the stated outcome reads before the standing route onward, which is
    // still there in its shipped position and wording.
    const flow = page.document.querySelector("#main-content").querySelectorAll("#post-detail,#post-back");
    assert.deepEqual(flow.map((node) => node.id), ["post-detail", "post-back"]);
    assert.equal(textOf(page.document.querySelector("#post-back")), SOCIAL_LINK);
  } finally {
    page.restore();
  }
});

// The distinction the page has to draw: a feed that answered and had no such
// post, versus a feed that could not be asked. Same absent post, two answers.
test("an answered feed with no matching id is not-found, not an error", async () => {
  const answered = await openPostPage("?id=p-gone", seedOnly([IMAGE_POST]));
  try {
    assertOneState(answered, "not-found", "the feed answered");
    assert.equal(textOf(answered.panel).includes("could not be loaded"), false);
  } finally {
    answered.restore();
  }

  // A non-ok response is not an answer about the post — it is a feed that could
  // not be read — so the same missing post lands in the error state instead.
  const refused = await openPostPage("?id=p-gone", () => ({ ok: false, status: 503, json: async () => ({}) }));
  try {
    assertOneState(refused, "error", "the feed returned 503");
    assert.match(textOf(refused.panel), /This Social post could not be loaded\./);
    // The status code is the page's business, not the reader's.
    assert.equal(textOf(refused.panel).includes("503"), false);
  } finally {
    refused.restore();
  }
});

// A link can fail to name a post in more ways than one: it can carry an id
// nobody posted under, it can carry an id a chat client truncated, or it can
// carry none at all. To the reader those are one answer — this link did not
// reach a post — so they are one state, with one heading and one sentence
// that never guesses why (#2920).
const NO_POST = /No Social post exists at this link\./;
const NOT_FOUND_ROUTES = [
  ["no id at all", "", () => { throw new Error("a link with no id must not ask the network"); }, NO_POST],
  ["a truncated id", "?id=8f14e45f-ceea-467a", seedOnly([IMAGE_POST, TEXT_POST]), NO_POST],
  ["an id that is only spaces", "?id=%20%20", seedOnly([IMAGE_POST]), NO_POST],
  ["an unknown seed id", "?id=p-never-posted", seedOnly([IMAGE_POST, TEXT_POST]), NO_POST],
];

test("a link with no id, or a truncated one, lands in the same not-found state as a stale id", async () => {
  for (const [route, search, answer, sentence] of NOT_FOUND_ROUTES) {
    const page = await openPostPage(search, answer);
    try {
      // The same named state, heading, and plain-text outcome.
      assertOneState(page, "not-found", route);
      assert.equal(textOf(page.panel.querySelector(".empty-title")), "Social post unavailable", `${route}: the heading names what happened`);
      assert.equal(textOf(page.panel.querySelector(".detail-state-label")), "Not found", `${route}: the outcome is visible text`);
      assert.match(textOf(page.panel), sentence, `${route}: the sentence says no post is here`);
      assert.doesNotMatch(textOf(page.panel), /deleted|removed|expired|moved/i, `${route}: no guess at why`);

      // The wait is gone from the document, not pushed below the answer.
      assert.equal(textOf(page.document.querySelector("main")).includes(STATE_HEADLINES.loading), false, `${route}: the wait is still on the page`);
      assert.equal(page.panel.querySelectorAll(".detail-loading").length, 0, `${route}: a loading node survived`);

      // One next step: the feed. Counted, because the assertion is about how
      // many routes forward this state offers, not which node is where.
      assert.equal(page.panel.querySelectorAll(".empty-action").length, 1, `${route}: one next step, not a stack`);
      assert.equal(textOf(page.panel.querySelector(".detail-state-feed")), "Open the Social feed");
      assert.equal(page.panel.querySelectorAll("button").length, 0, `${route}: nothing here can be retried`);
    } finally {
      page.restore();
    }
  }
});

// The People link's words are about one display name's other posts. On a state
// with no post there is no such name — not even when the arriving URL claimed
// one, because a claim is not a name this page resolved — so the link is gone
// from the document rather than left pointing at People-in-general under words
// that promise a person. Social stays: the feed is true either way.
test("the states with no post withdraw the People link and keep the one to Social", async () => {
  const cases = [
    ["not-found", "?id=p-never-existed", seedOnly([IMAGE_POST])],
    ["not-found, with an author in the URL", "?id=p-gone&author=Mina%20Okafor", seedOnly([IMAGE_POST])],
    ["no id", "", () => { throw new Error("a link with no id must not ask the network"); }],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [where, search, answer] of cases) {
    const page = await openPostPage(search, answer);
    try {
      const exits = page.document.querySelectorAll(".detail-back").filter((link) => !link.hidden);
      // The feed, and the reader's own next post. Neither depends on this
      // lookup having found anything, so both survive a link that reached no
      // post at all.
      assert.deepEqual(exits.map(textOf), NO_POST_EXITS, `${where}: the routes out`);
      assert.equal(exits[0].getAttribute("href"), "/social.html");
      assert.equal(exits[1].getAttribute("href"), "/social.html#post-form");
      // Withdrawn from the document, not hidden: a hidden link still reads to a
      // screen reader in this harness, which models no layout at all.
      assert.equal(page.document.querySelector("#post-people").hidden, true, `${where}: the People link is rendered`);
      assert.equal(textOf(page.document.querySelector("main")).includes(PEOPLE_LINK), false, `${where}: its words are still on the page`);
      // And it is not merely out of the tab order while still being read.
      assert.equal(tabSequence(page.document).filter((stop) => textOf(stop) === PEOPLE_LINK).length, 0);
    } finally {
      page.restore();
    }
  }
});

// Withdrawing a link is fine. Withdrawing the link a reader is standing on,
// and saying nothing about where they now are, is not: focus would fall to the
// document and a keyboard reader would restart from the top of the page.
test("a reader standing on the People link keeps their place when it is withdrawn", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-gone" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = page.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    // Standing on it while the lookup is still open, which is when it is still
    // offered — a post may yet arrive.
    const people = page.document.querySelector("#post-people");
    people.focus();
    assert.equal(page.document.activeElement, people);

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the lookup settled");

    // The post was not there, so the link is gone — and focus is on the exit
    // beside it rather than nowhere.
    assert.equal(page.document.querySelector("#post-people").hidden, true);
    assert.equal(page.document.activeElement, page.document.querySelector("#post-back"));
  } finally {
    page.restore();
  }
});

/* --------------------------------- error ---------------------------------- */

test("an unreachable feed is named as such, with a keyboard-reachable retry after the heading", async () => {
  const page = await openPostPage("?id=p-image", () => { throw new TypeError("Failed to fetch"); });
  try {
    assertOneState(page, "error", "the fetch threw");

    // It says the load failed and passes no verdict on the post, which is what
    // keeps Try again worth pressing.
    assert.match(textOf(page.panel), /This Social post could not be loaded\./);
    assert.equal(textOf(page.panel.querySelector(".detail-retry")), "Try again");
    assert.equal(page.panel.querySelector(".detail-state-feed").getAttribute("href"), "/social.html");
    assert.equal(textOf(page.panel.querySelector(".empty-title")), "Social post could not be opened");
    assert.equal(textOf(page.panel.querySelector(".detail-state-feed")), "Open the Social feed");
    // A word, not just colour: the state reads with the stylesheet gone.
    assert.equal(textOf(page.panel.querySelector(".detail-state-label")), "Unreachable");

    const retry = page.panel.querySelector(".detail-retry");
    // A real button. Not a div with a click handler: this is why it is in the
    // tab order and why Enter and Space work on it without a keydown handler.
    assert.equal(retry.tagName, "BUTTON");
    assert.equal(retry.type, "button");

    // Source order, not merely visual order: the explanation is reached before
    // the control that acts on it.
    const order = page.panel.querySelectorAll("h2,p,button");
    assert.ok(order.indexOf(page.panel.querySelector(".empty-title")) < order.indexOf(retry),
      "the retry must come after the heading in the document, not just below it");

    // In the natural tab order, and ahead of the page's standing exit: the post
    // slot sits above the routes off the page, so the action that can still
    // produce the post is reached before the ones that leave without it.
    const sequence = tabSequence(page.document);
    assert.ok(sequence.includes(retry), "the retry is reachable by keyboard");
    const social = page.document.querySelector("#post-back");
    const publish = page.document.querySelector("#post-publish");
    assert.ok(sequence.indexOf(retry) < sequence.indexOf(social));
    assert.ok(sequence.indexOf(social) < sequence.indexOf(publish), "feed then publish follows reading order");

    retry.focus();
    assert.equal(page.document.activeElement, retry, "and it can hold focus");
  } finally {
    page.restore();
  }
});

// The visible focus indicator is the site's own, not a new one: .empty-action
// carries the shared ring, and the global button rule covers it besides. No
// stylesheet on this page removes an outline without replacing it.
test("the retry shows the site's existing focus ring", async () => {
  const page = await openPostPage("?id=p-image", () => { throw new TypeError("Failed to fetch"); });
  try {
    const retry = page.panel.querySelector(".detail-retry");
    assert.ok(retry.classList.contains("empty-action"), "the retry uses the site's action styling");
  } finally {
    page.restore();
  }

  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /\.empty-action:focus-visible \{[^}]*outline:3px solid var\(--focus-ring\)/);
  assert.match(css, /button:focus-visible,a:focus-visible \{[^}]*outline:3px solid var\(--focus-ring\)/);
  assert.equal(/outline\s*:\s*(none|0)/.test(css.match(/\.detail-[a-z-]*:focus[^}]*\}/g)?.join("") ?? ""), false,
    "no post-page rule may remove a focus outline");
});

test("retry re-attempts the fetch and can take the page from error to loaded", async () => {
  let failing = true;
  const page = await openPostPage("?id=p-image", (url) => {
    if (failing) throw new TypeError("Failed to fetch");
    return seedOnly([IMAGE_POST])(url);
  });
  try {
    assertOneState(page, "error", "the first attempt failed");
    const attempts = page.requests.length;

    failing = false;
    page.panel.querySelector(".detail-retry").click();
    await waitFor(page.settled, "the retry finished");

    assert.ok(page.requests.length > attempts, "the retry must re-run the fetch, not redraw the last answer");
    // error → loaded, with nothing of the failure left standing.
    assertOneState(page, "loaded", "after a retry that worked");
    assert.equal(textOf(page.document.querySelector("#page-title")), "Post published as Mina Okafor");
    assert.equal(page.panel.getAttribute("aria-busy"), "false");
  } finally {
    page.restore();
  }
});

// The same recovery, driven from the keyboard alone: tab to the control and
// press Enter. Nothing here calls click() — the point is that a reader who
// never touches a pointer can get out of the error state, and that the page
// re-attempts the load in place rather than reloading itself.
test("the retry is reached by Tab and fired by Enter, and the People link returns with the post", async () => {
  let failing = true;
  const page = await openPostPage("?id=p-image", (url) => {
    if (failing) throw new TypeError("Failed to fetch");
    return seedOnly([IMAGE_POST])(url);
  });
  try {
    assertOneState(page, "error", "the first attempt failed");
    const attempts = page.requests.length;

    // Tabbed to, not focused by hand: the control has to be in the sequence a
    // keyboard reader actually walks.
    const retry = page.panel.querySelector(".detail-retry");
    let presses = tabSequence(page.document).length;
    while (page.document.activeElement !== retry && presses > 0) {
      pressTab(page.document);
      presses -= 1;
    }
    assert.equal(page.document.activeElement, retry, "Tab must reach the retry");

    failing = false;
    pressEnter(page.document);
    await waitFor(page.settled, "the retry finished");

    assert.ok(page.requests.length > attempts, "Enter must re-run the load, not redraw the last answer");
    assertOneState(page, "loaded", "after an Enter-driven retry");
    // No reload: the same document is still standing, which is the only reason
    // the assertions above can see the page at all.
    assert.equal(page.document.querySelectorAll("h1").length, 1);
    // A post again, so the link whose words are about its author comes back.
    assert.deepEqual(page.document.querySelectorAll(".detail-back").map(textOf), CHROME_LINKS);
    assert.equal(page.document.querySelector("#post-people").getAttribute("href"), "/profile.html?author=Mina%20Okafor");
  } finally {
    page.restore();
  }
});

/* -------------------------------- loaded ---------------------------------- */

test("a loaded post links its display name to that name's People view", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    assertOneState(page, "loaded", "a post that loaded");

    const link = page.panel.querySelector(".detail-author-link");
    assert.equal(link.tagName, "A");
    // The link's text is the name. "Profile" or "View profile" would leave a
    // screen reader's list of links unable to say whose profile any of them is.
    assert.equal(textOf(link), "Mina Okafor");
    // The People view's own URL shape (profile.js's profileHref), not a second
    // vocabulary invented for this one page.
    assert.equal(link.getAttribute("href"), "/profile.html?author=Mina%20Okafor");
    assert.ok(tabSequence(page.document).includes(link), "the name is reachable by keyboard");

    // The permalink is no longer a dead end: there is a way onward as well as
    // a way back.
    assert.equal(page.panel.querySelectorAll(".detail-author-link").length, 1);
  } finally {
    page.restore();
  }
});

test("a name with characters that need encoding still reaches its People view", async () => {
  const post = { ...TEXT_POST, author: "Ada Ø’Neil & Co" };
  const page = await openPostPage("?id=p-text", seedOnly([post]));
  try {
    const link = page.panel.querySelector(".detail-author-link");
    assert.equal(textOf(link), "Ada Ø’Neil & Co");
    assert.equal(link.getAttribute("href"), `/profile.html?author=${encodeURIComponent("Ada Ø’Neil & Co")}`);
  } finally {
    page.restore();
  }
});

test("a post with an image is captioned by the description the poster stored", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    const images = page.panel.querySelectorAll("img");
    assert.equal(images.length, 1, "one image, not a placeholder beside it");
    assert.equal(images[0].alt, "Posted image");
    assert.equal(page.panel.querySelector(".detail-image-description-text").textContent, IMAGE_POST.image.alt);
    // The caption belongs to the image rather than merely sitting under it.
    assert.equal(textOf(page.panel.querySelector(".detail-caption")), "The middle card, ringed.");
    assertOneState(page, "loaded", "a post with an image");
  } finally {
    page.restore();
  }
});

/* ------------------- the description, and its parity ---------------------- */

// The composer refuses to publish an image without a description, and until now
// the only reader who ever got that description was one using a screen reader:
// it lived in an alt attribute and nowhere else. On a permalink — the one page
// opened cold, from a link pasted into a chat window — that is the difference
// between reading the post and guessing at it. It is now on screen, under a
// label saying what it is, in the caption type this site already uses for
// exactly this text on the feed and on a People tile.
const DESCRIPTION_LABEL = "Image description:";

test("a loaded post shows the poster's image description under a visible label", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    const label = page.panel.querySelector(".detail-image-description-label");
    const text = page.panel.querySelector(".detail-image-description-text");
    assert.equal(textOf(label), DESCRIPTION_LABEL, "the description is labelled in words, not by position");
    assert.equal(textOf(text), IMAGE_POST.image.alt, "and the label is followed by what the poster wrote");

    // The post's words, then the image, then its description as the figure's
    // caption (#2814), all inside the post region.
    const parts = page.panel.querySelectorAll(".detail-caption,.detail-image,.detail-image-description-text");
    assert.deepEqual(parts.map((node) => node.className),
      ["detail-caption", "detail-image", "detail-image-description-text"],
      "the post's caption, then the image, then its description");

    // No new type role and no new hue: the caption carries the class the feed
    // and a People tile already draw this text with. styles.css has no headroom
    // for a fourth spelling of one rule, and a fourth spelling is how three
    // surfaces start disagreeing about what a caption looks like.
    const note = page.panel.querySelector(".detail-image-description");
    assert.equal(note.tagName, "FIGCAPTION");
    assert.ok(note.classList.contains("description-note"), "the existing caption role, reused");
    const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    assert.doesNotMatch(css, /\.detail-image-description[\s,{]/, "the reused class must not grow a rule of its own");

    // It is text, not a control: the first screen's tab budget is tight and
    // nothing here may spend any of it.
    const stops = tabSequence(page.document);
    assert.equal(stops.filter((stop) => stop.closest("figure")).length, 0, "the figure adds no tab stop");
    assertOneState(page, "loaded", "a described post");
  } finally {
    page.restore();
  }
});

// One value, used twice. The alt attribute and the sentence on screen are not
// two copies of the description kept in step by hand — they are the same string,
// read from one place in src/post-detail.js, which is why they cannot drift.
test("the concise image alt leaves the full description in the visible caption", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    const img = page.panel.querySelector(".detail-image");
    const visible = page.panel.querySelector(".detail-image-description-text");
    // Read off the node's own text, so the label beside it cannot pad the
    // comparison, and compared with === rather than a regex.
    assert.notEqual(img.alt, visible.textContent);
    assert.equal(img.alt, "Posted image");
    assert.equal(visible.textContent, IMAGE_POST.image.alt);
  } finally {
    page.restore();
  }
});

// The state a shared link is most likely to land in months later: the post is
// still there and the image behind it is not. What a reader gets then is the
// description in the image's place and a sentence saying the image could not be
// shown — never a blank box, and never a tinted frame as the only signal.
test("an image that cannot be shown is replaced by its description and a sentence saying so", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    const before = tabSequence(page.document).length;
    page.panel.querySelector(".detail-image").dispatchEvent(new DomEvent("error"));

    const fallback = page.panel.querySelector(".detail-media-fallback");
    assert.equal(fallback.hidden, false, "the placeholder is in the document and not hidden");
    assert.equal(page.panel.querySelectorAll(".detail-image").length, 0, "the broken image element is gone, not left as a blank box");
    assert.equal(page.panel.querySelector(".detail-media").dataset.state, "error");

    // The description stands where the image was, unprefixed, so it is still the
    // exact string the alt held.
    const spoken = textOf(fallback);
    assert.ok(spoken.includes(IMAGE_POST.image.alt), "the description takes the image's place");
    assert.match(spoken, /We couldn’t show the image on this post/);
    assert.ok(spoken.includes("Image unavailable"), "and the state is labelled in words, not by tint alone");

    // The post is still a post: the display name, the timestamp and the caption
    // all survive the image, and so does the labelled description under it.
    assert.equal(textOf(page.panel.querySelector(".detail-author-link")), IMAGE_POST.author);
    assert.equal(textOf(page.panel.querySelector(".detail-caption")), IMAGE_POST.caption);
    assert.equal(textOf(page.panel.querySelector(".detail-image-description-text")), IMAGE_POST.image.alt);
    assert.equal(page.panel.querySelectorAll("time").length, 1);

    // A failure that offers nothing to press: same tab stops broken as whole.
    assert.equal(tabSequence(page.document).length, before, "the failed image adds no control");
    assertOneState(page, "loaded", "a post whose image failed");
  } finally {
    page.restore();
  }
});

test("a post with no image renders no image element and no empty frame to hold one", async () => {
  const page = await openPostPage("?id=p-text", seedOnly([TEXT_POST]));
  try {
    // Counted, never asserted equal to null: a null-check walks the whole page.
    assert.equal(page.panel.querySelectorAll("img").length, 0);
    assert.equal(page.panel.querySelectorAll("figure").length, 0);
    assert.equal(page.panel.querySelectorAll(".detail-media").length, 0, "no empty frame reserving space for nothing");
    assert.equal(page.panel.querySelectorAll(".detail-image").length, 0);

    assert.equal(page.document.querySelector("#post-people").hidden, true);
    assert.ok(!tabSequence(page.document).includes(page.document.querySelector("#post-people")));
    // The post itself still reads in full.
    assert.match(textOf(page.panel), /Shipped the retry path today\./);
    assert.equal(textOf(page.panel.querySelector(".detail-author-link")), "Rowan Diaz");
    assertOneState(page, "loaded", "a post with no image");
  } finally {
    page.restore();
  }
});

/* ------------------------- the page's own chrome -------------------------- */

// What a cold visitor needs is not in the post. It is the frame around it: where
// this page sits, where to go next, and that none of it is real. A shared link
// can resolve to a post or to nothing at all, and the frame has to read the same
// either way — so this is asserted in the missing state as well as the loaded
// one, not just in the state that happens to work.
const SOCIAL_LINK = "Read the Social feed";
const PEOPLE_LINK = "See image posts by Mina Okafor on People";
// Both routes name Social; their labels explain whether to read or publish.
const PUBLISH_LINK = "Write a post on Social";
const CHROME_LINKS = [SOCIAL_LINK, PEOPLE_LINK, PUBLISH_LINK];
// What each state offers. Social is true whatever the lookup did — the feed
// exists either way — so it stands in all four. People is offered only where
// there is a post, because its words are about that post's display name and a
// state with no post has no name to put behind them. Publish is about the
// reader rather than about this post, so it stands in all four states too —
// nothing a lookup can answer decides whether a visitor may write one of their
// own, and the reader who wants to write rather than read should not have to
// sit out a fetch they have no stake in to be offered it.
const NO_POST_EXITS = [SOCIAL_LINK, PUBLISH_LINK];
const EXITS_BY_STATE = {
  loading: NO_POST_EXITS,
  loaded: CHROME_LINKS,
  "not-found": NO_POST_EXITS,
  error: NO_POST_EXITS,
};
// The data boundary used to stand as its own sentence, a promise about the post
// a link opened even when a visitor published it. Only the invented posts can
// make it, so it now lives inside CONTEXT_SENTENCE (#2296).
const RETIRED_DATA_SENTENCE = "Posts use no customer or production data.";
// What a pasted link opens, for a reader who has never seen the feed. It is
// context about the page, not about this post — which is why it holds in the
// states where the lookup found nothing — so it reads after the post rather
// than in front of it. A loaded post replaces it with the answer about itself
// (#2607); the paragraph and its place in reading order are the same either way.
// Social's bytes for the provenance, word for word, and People's (#2734). It
// used to close with "; anyone can read a post a visitor publishes" — this page's
// point of view on a fact the other two pages each stated in their own — and that
// fact is PUBLISHED_POST_REACH now, said once per page in one wording. Since
// #2895 it also ends on Social's sentence about the invented posts' names.
const CONTEXT_SENTENCE = "Posts labeled “Example post” are invented to show how Social works; they use no customer or production data. Their display names are invented.";
// As it ships, id and all. The id is not decoration: it is the handle
// src/post-page.js writes the per-post answer through, so a paragraph that loses
// it keeps hedging about a post the page has already read.
const CONTEXT_MARKUP = `<p id="post-provenance">${CONTEXT_SENTENCE}</p>`;

test("the words of a route out never change, and the post provenance survives every state", async () => {
  const cases = [
    // p-image is seeded content, so the loaded state answers with the invented
    // wording. Both answers are exercised end to end further down this file.
    ["loaded", "?id=p-image", seedOnly([IMAGE_POST]), POST_EXAMPLE_PROVENANCE],
    ["not-found", "?id=p-never-existed", seedOnly([IMAGE_POST]), CONTEXT_SENTENCE],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }, CONTEXT_SENTENCE],
  ];
  for (const [state, search, answer, provenance] of cases) {
    const page = await openPostPage(search, answer);
    try {
      const main = page.document.querySelector("#main-content");

      // The labels this state offers, in this order. Counted and read, never
      // checked for absence against null. No state rewrites a label — a state
      // with nothing to say behind one withdraws the whole link instead.
      assert.deepEqual(page.document.querySelectorAll(".detail-back").filter((link) => !link.hidden).map(textOf), EXITS_BY_STATE[state],
        `the ${state} state changed the page's routes out`);

      // Neither says "Back", and neither carries a return glyph: nobody arriving
      // on a pasted link has a step to undo.
      for (const label of CHROME_LINKS) assert.doesNotMatch(label, /←|Back/);

      assert.equal(textOf(main).includes(provenance), true,
        `the ${state} state lost the post provenance`);
      // Whichever one this state carries, it carries only that one: the hedge and
      // the per-post answer are the same paragraph, never two paragraphs saying
      // the same thing in two voices.
      assert.equal(textOf(page.document.querySelector("#post-provenance")), provenance,
        `the ${state} state states its provenance somewhere other than the page's one paragraph for it`);
      assert.equal(textOf(main).includes(RETIRED_DATA_SENTENCE), false,
        `the ${state} state still says every post carries no customer or production data`);
      assert.equal(textOf(main).split("customer or production data").length - 1, 1,
        `the ${state} state makes the demo-data claim outside the provenance sentence`);

      // And none of it lives in the region the fetch replaces — which is the
      // whole reason it survives. renderPostDetail() empties #post-detail on
      // every render, so anything inside it is gone the moment a state changes.
      assert.equal(page.panel.querySelectorAll(".detail-back").length, 0,
        `the ${state} state's routes out must sit in the page frame, not the panel`);
      assert.equal(textOf(page.panel).includes(provenance), false,
        `the ${state} state must not repeat the provenance sentence inside the panel`);
    } finally {
      page.restore();
    }
  }

  // The frame paints before any script runs, so the words above are read from
  // the shipped markup too, not only from a page that has finished loading.
  const html = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  assert.ok(html.includes(`>${SOCIAL_LINK}</a>`), `${SOCIAL_LINK} must ship in the markup`);
  assert.ok(html.includes(CONTEXT_MARKUP), "the post provenance must ship in the markup");
  assert.equal(html.includes(RETIRED_DATA_SENTENCE), false, "the unscoped data boundary must not ship in the markup");
  // The eyebrow names the surface the post came out of and stops there. It no
  // longer says "post" a line above the h1 that says it and two lines above the
  // sentence that says it again, and it no longer says "demo": this page paints
  // before the lookup has read the post, and a shared link can carry a real,
  // public post a visitor published. CONTEXT_SENTENCE above is the page's only
  // provenance claim before load, and it names both cases.
  assert.match(html, /<p class="eyebrow">Social<\/p>/);
  assert.doesNotMatch(html, /<p class="eyebrow">[^<]*demo/,
    "the permalink eyebrow classifies a post the page has not read");
});

/* --------------------- what this one post is (#2607) ---------------------- */

// A seed id never reaches /api/social-posts — src/post-page.js only asks the API
// for a UUID — so the live path has to be exercised with one, and the stub has to
// answer in the API's wire shape (content, timestamp, source) rather than the
// feed's. A row with no `source` is what the invented records look like; one
// stamped "shiplog-web" is the only thing that means a visitor published it, and
// the API is the only writer of that value (src/social-posts-api.js).
const LIVE_EXAMPLE_ID = "6b2d8f14-0a3c-4d5e-9f81-2c3b4a5d6e7f";
const LIVE_PUBLISHED_ID = "9c7e1a24-5b6d-4e3f-8a92-1b2c3d4e5f60";

const liveRow = (id, source) => ({
  id,
  author: "Mina Okafor",
  content: "Focus rings landed everywhere.",
  timestamp: "2026-07-14T09:00:00.000Z",
  like_count: 3,
  comment_count: 1,
  ...(source ? { source } : {}),
});

const liveOnly = (row) => (url) => {
  if (url === `/api/social-posts/${row.id}`) return { ok: true, status: 200, json: async () => ({ post: row }) };
  throw new Error(`Unexpected request: ${url}`);
};

// The rule, stated where it is decided rather than inferred from the page: the
// source field alone, and a row that carries none is sample content. Nothing here
// looks at the id, the display name, or the shape of the record.
test("only the visitor source earns the published sentence, and an absent one reads as an example", () => {
  assert.equal(postProvenanceSentence({ source: "shiplog-web" }), POST_PUBLISHED_PROVENANCE);
  assert.equal(postProvenanceSentence({ source: "agent-demo" }), POST_EXAMPLE_PROVENANCE);
  assert.equal(postProvenanceSentence({}), POST_EXAMPLE_PROVENANCE);
  // No post, no claim: this is what keeps the waiting and dead-end states from
  // calling a post that has not arrived an example.
  assert.equal(postProvenanceSentence(null), "");

  // Neither sentence borrows the other's claim. The example one may promise the
  // data boundary because only an invented post can; the published one may not
  // be called an example, which is the single thing this page must never say
  // about somebody's real post.
  assert.match(POST_EXAMPLE_PROVENANCE, /example post/);
  assert.match(POST_EXAMPLE_PROVENANCE, /no customer or production data/);
  assert.doesNotMatch(POST_PUBLISHED_PROVENANCE, /example|invented|demonstrat/i);
  assert.doesNotMatch(POST_PUBLISHED_PROVENANCE, /customer or production data/);
  // Short, active, one sentence each — the same bar the hedge they replace meets.
  for (const sentence of [POST_EXAMPLE_PROVENANCE, POST_PUBLISHED_PROVENANCE]) {
    assert.ok(sentence.split(/\s+/).length <= 25, `"${sentence}" is longer than 25 words`);
    assert.equal(sentence.split(/[.!?]/).filter((part) => part.trim()).length, 1, `"${sentence}" is more than one sentence`);
  }
});

test("a loaded post says whether it is an example or somebody's published post, in the painted page", async () => {
  const cases = [
    ["an example record", liveRow(LIVE_EXAMPLE_ID, null), POST_EXAMPLE_PROVENANCE, POST_PUBLISHED_PROVENANCE, 1],
    ["a visitor's post", liveRow(LIVE_PUBLISHED_ID, "shiplog-web"), POST_PUBLISHED_PROVENANCE, POST_EXAMPLE_PROVENANCE, 0],
  ];
  for (const [name, row, expected, refused, badges] of cases) {
    const page = await openPostPage(`?id=${row.id}`, liveOnly(row));
    try {
      assert.equal(page.panel.dataset.postState, "loaded", `${name}: the live lookup did not produce a post`);
      assert.deepEqual(page.requests, [`/api/social-posts/${row.id}`],
        `${name}: the page did not take the live API path`);

      // In the painted DOM, in the page's one provenance paragraph — not only in
      // the authored markup, which ships the hedge.
      const main = textOf(page.document.querySelector("#main-content"));
      assert.equal(textOf(page.document.querySelector("#post-provenance")), expected,
        `${name}: the provenance paragraph does not say what this post is`);
      assert.equal(times(main, expected), 1, `${name}: the sentence is said ${times(main, expected)} times`);
      assert.equal(times(main, refused), 0, `${name}: the page also makes the other provenance claim`);
      // And the hedge it replaced is gone: a page that has read the post does not
      // go on describing what a post on Social may be.
      assert.equal(times(main, CONTEXT_SENTENCE), 0, `${name}: the page still hedges about a post it has read`);

      // The marker on the post agrees with the sentence beside it — both are
      // decided by isExamplePost — and a visitor's post carries neither.
      const markers = page.panel.querySelectorAll(".badge-example");
      assert.equal(markers.length, badges, `${name}: ${markers.length} example badges on the post`);
      assert.equal(times(main, EXAMPLE_POST_LABEL), badges === 0 ? 0 : 1,
        `${name}: the two-word marker is on the page ${times(main, EXAMPLE_POST_LABEL)} times`);
    } finally {
      page.restore();
    }
  }
});

test("the wait claims nothing about a post that has not arrived, and a retry takes the claim back", async () => {
  const row = liveRow(LIVE_EXAMPLE_ID, null);
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: `?id=${row.id}` } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => {
      release = () => resolve({ ok: true, status: 200, json: async () => ({ post: row }) });
    });
    await importPageModule("/post-page.js");
    const panel = page.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    // While the lookup runs the paragraph is the hedge, which names both cases and
    // commits to neither. Neither per-post answer is on the page: one would be
    // calling a post that has not arrived an example, and the other would be
    // crediting a visitor with publishing it.
    const waiting = textOf(page.document.querySelector("#main-content"));
    assert.equal(textOf(page.document.querySelector("#post-provenance")), CONTEXT_SENTENCE);
    for (const sentence of [POST_EXAMPLE_PROVENANCE, POST_PUBLISHED_PROVENANCE]) {
      assert.equal(times(waiting, sentence), 0, `the wait says "${sentence}" about a post it does not have`);
    }
    // Nothing on screen is marked. The hedge quotes the marker to say what it
    // means (#2683), so the words are on the page once, inside that paragraph —
    // the marker itself is a badge, and a wait has no post to put one on.
    assert.equal(page.document.querySelectorAll(".badge-example").length, 0,
      "the placeholder is marked as an example post");
    assert.equal(times(waiting, EXAMPLE_POST_LABEL), 1,
      "the hedge stopped naming the marker a reader is told to look for");
    assert.equal(times(textOf(page.document.querySelector("#post-provenance")), EXAMPLE_POST_LABEL), 1,
      "the marker's words are on the page outside the paragraph that explains them");

    release();
    await waitFor(() => page.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assert.equal(textOf(page.document.querySelector("#post-provenance")), POST_EXAMPLE_PROVENANCE);
  } finally {
    page.restore();
  }
});

// The retry path. A failed first attempt has no post, so the paragraph is the
// hedge; the attempt that works is where the page earns the right to be specific,
// and it has to become specific in that paint rather than keeping the wording it
// was drawn with.
test("a retry that works replaces the hedge with the answer about the post it found", async () => {
  const row = liveRow(LIVE_PUBLISHED_ID, "shiplog-web");
  let failing = true;
  const page = await openPostPage(`?id=${row.id}`, (url) => {
    if (failing) throw new TypeError("Failed to fetch");
    return liveOnly(row)(url);
  });
  try {
    assertOneState(page, "error", "the first attempt failed");
    assert.equal(textOf(page.document.querySelector("#post-provenance")), CONTEXT_SENTENCE,
      "a state with no post is specific about one");

    failing = false;
    page.panel.querySelector(".detail-retry").click();
    await waitFor(page.settled, "the retry finished");

    assertOneState(page, "loaded", "after a retry that worked");
    assert.equal(textOf(page.document.querySelector("#post-provenance")), POST_PUBLISHED_PROVENANCE,
      "the recovered post never got its own sentence");
    const main = textOf(page.document.querySelector("#main-content"));
    assert.equal(times(main, CONTEXT_SENTENCE), 0);
    assert.equal(times(main, EXAMPLE_POST_LABEL), 0, "a post a visitor published was marked invented");
  } finally {
    page.restore();
  }
});

// The row a visitor lands next to when a shared link is all they have.
//
// Nobody arrives here with history behind them, so what the page offers onward
// is the whole of their map: the person who published this, the feed it came
// out of, and the page where they can write one of their own. Read off the
// links themselves rather than by walking children — this harness keeps text
// nodes in node.children, and a hidden link still carries its words, so what is
// *offered* is the visible set and nothing else.
const offeredRow = (document) => {
  const links = document.querySelectorAll(".detail-back").filter((link) => !link.hidden);
  for (const link of links) assert.ok(link.closest(".detail-page-exits"), `${link.id} left the onward row`);
  return links;
};

test("the onward row offers the feed, the display name and a post of your own", async () => {
  // Loaded: all three, in reading order, each carrying its own words.
  const loaded = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    const row = offeredRow(loaded.document);
    assert.equal(row.length, 3, "a loaded permalink offers exactly three controls");
    assert.deepEqual(row.map(textOf), CHROME_LINKS, "the row's reading order");
    assert.deepEqual(row.map((link) => link.getAttribute("href")), [
      "/social.html",
      `/profile.html?author=${encodeURIComponent(IMAGE_POST.author)}`,
      "/social.html#post-form",
    ], "each control's destination");
    // The People link's words and its filter are one claim about one display
    // name, so the name has to be readable in the label as well as in the URL.
    assert.ok(textOf(row[1]).includes(IMAGE_POST.author), "the People link must name the display name it filters to");

    // Nothing distinguishing them is colour: each carries its own text, no
    // aria-label stands in for words the eye cannot read, and all three share
    // the one focus-ring rule this site declares for `.detail-back`.
    for (const link of row) {
      assert.equal(link.getAttribute("aria-label"), null, `${link.id} must name its destination in visible text`);
      assert.equal(link.classList.contains("detail-back"), true, `${link.id} must inherit the site's focus ring`);
    }

    // Tab order follows reading order, walked off the sequence a keyboard
    // reader actually travels.
    const sequence = tabSequence(loaded.document);
    const stops = row.map((link) => sequence.indexOf(link));
    assert.equal(stops.filter((stop) => stop < 0).length, 0, "every control in the row is reachable by keyboard");
    assert.deepEqual(stops.slice().sort((a, b) => a - b), stops, "tab order must follow the row's reading order");
  } finally {
    loaded.restore();
  }

  // Loading: the feed and a post of your own — two onward destinations, neither
  // of which depends on this lookup. Only People is missing, because a link
  // here would have to guess at a name, and a stub or a disabled control would
  // promise one the page does not have.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    await waitFor(() => waiting.document.querySelector("#post-detail").querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    const row = offeredRow(waiting.document);
    assert.equal(row.length, 2, "a lookup still running offers the two routes that do not depend on it");
    assert.deepEqual(row.map(textOf), NO_POST_EXITS);
    // Two destinations, not one said twice: different hrefs and different
    // words, in the state a cold visitor meets first.
    assert.deepEqual(row.map((link) => link.getAttribute("href")), ["/social.html", "/social.html#post-form"]);
    assert.equal(row.filter((link) => link.id === "post-people").length, 0, "no People link before the display name is known");
    // Withheld, not stubbed: the withheld link holds no placeholder name for a
    // later render to have to correct.
    assert.equal(textOf(waiting.document.querySelector("#post-people")), "");

    release();
    await waitFor(() => waiting.document.documentElement.dataset.shiplogPostDetail === "ready", "the lookup settled");
  } finally {
    waiting.restore();
  }

  // Not found and unreachable: no post, so no display name — but the feed and
  // the reader's own next post are true either way, and both stay reachable.
  for (const [state, search, answer] of [
    ["not-found", "?id=p-never-existed", seedOnly([IMAGE_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      const row = offeredRow(page.document);
      assert.deepEqual(row.map(textOf), NO_POST_EXITS, `${state}: the feed and a post of your own`);
      assert.equal(row.filter((link) => link.id === "post-people").length, 0, `${state}: no People link without a post`);
      assert.equal(row.filter((link) => link.id === "post-publish").length, 1, `${state}: the publish route survives`);
      const sequence = tabSequence(page.document);
      for (const link of row) assert.ok(sequence.includes(link), `${state}: ${link.id} must stay reachable by keyboard`);
    } finally {
      page.restore();
    }
  }

  // The publish destination is not a shape invented for this row.
  // src/social-page.js opens the collapsed composer for exactly this fragment,
  // so the link lands a visitor in the form rather than beside a hidden panel.
  const [socialPage, social] = await Promise.all([
    readFile(new URL("../src/social-page.js", import.meta.url), "utf8"),
    readFile(new URL("../src/social.html", import.meta.url), "utf8"),
  ]);
  assert.match(socialPage, /hash === "#post-form"/, "Social must still open its composer on #post-form");
  assert.match(social, /id="post-form"/, "and still ship the element that fragment names");
});

// Who reads a published post, and whether it can be taken back. It used to be
// said three times — Social's intro, Social's composer, and the permalink's
// hero — two of them nowhere near a control that can publish anything. A
// warning repeated on pages where the act is impossible is a warning a reader
// stops reading, and it was spent before it could cost anything. It is now said
// exactly once, at the Publish post button, which names it as its own
// accessible description so it is announced at the moment of the act.
// Two sentences since #2648, in the bytes People's helper already used: the
// terms of publishing, then the one instruction. It was four, and the two that
// went said public and permanent separately and named the reporting route a
// third time.
// Three sentences since #2734. The terms split off the reporting clause so that
// the terms themselves could be rendered on this page too: this page draws a
// Report post button on a loaded post and on none of its three other states, so
// a clause promising one could not travel with them. What stays Social's alone is
// this whole paragraph — its id, its class, the reporting clause and the
// instruction to a publisher.
const CONSEQUENCE = "A published post is public and cannot be edited or deleted by the person who published it. To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”. Any visitor can select Report post on a published post to ask the Wawalu team to review it. Do not include customer or production data.";
const consequencesIn = (html) => [...html.matchAll(/<p class="[^"]*publish-consequence[^"]*"[^>]*>([\s\S]*?)<\/p>/g)].map((match) => match[1].replace(/<[^>]+>/g, ""));

test("the publication consequence is said once, at the button that publishes", async () => {
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const post = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  const people = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");

  // One on Social — the composer's, beside Publish post — and none on the
  // permalink, which has no composer and cannot publish. Counted, so a second
  // copy or a lost one is a failure rather than a silent pass.
  assert.deepEqual(consequencesIn(social), [CONSEQUENCE],
    "Social must carry the consequence exactly once, beside Publish post");
  assert.deepEqual(consequencesIn(post), [],
    "the permalink publishes nothing and must not carry the consequence");
  // People is the third page that shows published posts, and it publishes
  // nothing either: it picks a display name and lists that name's image posts.
  // Pinned at zero so the composer's paragraph cannot spread back across the
  // reading pages. The terms themselves are People's own sentence — it wrote them
  // (#2484) and Social's composer adopted them (#2648) — and they sit inside the
  // helper that hands a reader to that composer, not in a paragraph of their own.
  assert.deepEqual(consequencesIn(people), [],
    "People publishes nothing and must not carry the composer's own paragraph");
  assert.equal(people.split(CONSEQUENCE).length - 1, 1,
    "People's helper no longer closes on the terms of publishing, in Social's bytes");
  // The permalink carries the terms of publishing and nothing else from this
  // paragraph (#2734): PUBLISHED_POST_TERMS stands below the post in its own
  // sentence, and the reporting clause and the instruction to a publisher stay
  // with the composer. So the paragraph as Social writes it is absent here,
  // classed or not, while the one sentence the three pages share is present.
  assert.equal(post.includes(CONSEQUENCE), false, "the permalink must not repeat the whole paragraph unclassed");
  assert.equal(post.split(PUBLISHED_POST_TERMS).length - 1, 1,
    "the permalink must state the terms of publishing exactly once, in the shared wording");
  assert.equal(post.includes("Any visitor can select Report post on a published post to ask the Wawalu team to review it."), false,
    "the permalink promises a Report post control it draws in one of its four states");

  // It stands ahead of the control it is about, and the button names it, so it
  // is read on focus rather than only seen.
  assert.ok(social.indexOf('id="post-consequence"') < social.indexOf('id="post-submit"'),
    "the consequence must precede the Publish post button");
  assert.match(social, /id="post-submit"[^>]*aria-describedby="post-consequence post-publish-blocker social-notice"/);

  // The description resolves: every id the button names is on the page, and the
  // consequence's id is unique, so the announcement cannot land on the wrong
  // node or on nothing at all.
  const document = parseHtml(social);
  const described = document.querySelector("#post-submit").getAttribute("aria-describedby").split(/\s+/);
  assert.deepEqual(described, ["post-consequence", "post-publish-blocker", "social-notice"]);
  for (const id of described) {
    assert.equal(document.querySelectorAll(`#${id}`).length, 1, `aria-describedby names ${id} exactly once on the page`);
  }
  assert.equal(textOf(document.querySelector("#post-consequence")), CONSEQUENCE,
    "the id the button names must hold the consequence itself");

  // The line this replaced described storage, not audience. Neither page may
  // say it again.
  for (const [name, page] of [["social.html", social], ["post.html", post]]) {
    assert.equal(page.includes("shared across browsers"), false,
      `${name} must say who can read a post, not where the bytes live`);
  }
});

/* --------------------------- one state at a time -------------------------- */

test("every state the page can reach puts exactly one of the four on screen", async () => {
  // Loading is held open on purpose: a fetch that never settles is the only way
  // to read the state a visitor meets first.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = waiting.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    assertOneState({ ...waiting, panel }, "loading", "while the lookup runs");
    assert.equal(panel.getAttribute("aria-busy"), "true");
    // The wait carries visible words, not a bare spinner: the dot is aria-hidden
    // decoration and the sentence is the state.
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), "Loading this Social post…");
    assert.equal(panel.querySelector(".detail-loading-dot").getAttribute("aria-hidden"), "true");

    release();
    await waitFor(() => waiting.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assertOneState({ ...waiting, panel }, "loaded", "once the post arrived");
  } finally {
    waiting.restore();
  }

  // And the three states a settled lookup can land in.
  const cases = [
    ["loaded", "?id=p-image", seedOnly([IMAGE_POST])],
    ["not-found", "?id=p-gone", seedOnly([IMAGE_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [state, search, answer] of cases) {
    const page = await openPostPage(search, answer);
    try {
      assertOneState(page, state, `the ${state} state`);
      // Whatever the state, the page's own h1 is the only h1 on it, so the
      // heading outline has one top level rather than one per rendered state.
      assert.equal(page.document.querySelectorAll("h1").length, 1, `the ${state} state adds a second h1`);
      // And what publishing makes public outlives all three (#2734). Both
      // sentences are standing copy below the post and outside
      // #post-provenance, which is the paragraph src/post-page.js overwrites,
      // so neither can be carried off by a lookup that found nothing or failed.
      // Counted on the painted page, not the markup, and counted rather than
      // matched: a second copy drawn by a state renderer fails here too.
      const painted = textOf(page.document.querySelector("#main-content"));
      for (const sentence of [PUBLISHED_POST_REACH, PUBLISHED_POST_TERMS]) {
        assert.equal(painted.split(sentence).length - 1, 1,
          `the ${state} state does not say this exactly once: ${sentence}`);
      }
    } finally {
      page.restore();
    }
  }
});

// Every state says what it is in words, so none of them depends on a colour or
// an icon to be understood. Asserted on text with every class name ignored.
test("all four states carry a visible text label, not colour alone", async () => {
  const labels = {
    loading: /Loading this Social post…/,
    loaded: /Rowan Diaz/,
    "not-found": /Social post unavailable/,
    error: /Social post could not be opened/,
  };

  const settledCases = [
    ["loaded", "?id=p-text", seedOnly([TEXT_POST])],
    ["not-found", "?id=p-gone", seedOnly([TEXT_POST])],
    ["error", "?id=p-text", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [state, search, answer] of settledCases) {
    const page = await openPostPage(search, answer);
    try {
      assert.match(textOf(page.panel), labels[state], `the ${state} state must name itself in words`);
    } finally {
      page.restore();
    }
  }

  // The loading state's label ships in the markup, so it is read there — before
  // a single line of script has run, which is when a cold visitor meets it.
  const html = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  assert.match(html, labels.loading);
});

/* --------------------- the page names itself, then leaves ----------------- */

// A permalink is the page most likely to be someone's first contact with this
// product, because it is the page that gets pasted into a chat window. What
// that link promised is one post, so the post is what the page leads with —
// under the heading that names it, and above everything the page says about the
// surface it came from. It used to read out as: skip link, nav, the eyebrow and
// heading, three paragraphs about Social, two links off the page, and only then
// the post itself. The context and the routes onward are what a reader wants
// after the post, not in front of it.
//
// Read off single combined queries, which come back in document order — the
// harness rejects descendant selectors like "section #id", and a node compared
// against null walks the whole parsed page.
function assertLeadsWithThePost(document, where) {
  const main = document.querySelector("#main-content");

  const order = main.querySelectorAll("#page-title,#post-detail,#post-back,#post-people,#post-publish").map((node) => node.id);
  assert.deepEqual(order, ["page-title", "post-detail", "post-back", "post-people", "post-publish"],
    `${where}: the permalink must name the post, then show it, then offer a way onward`);

  // The whole page sequence: eyebrow, heading, the post's own region, the
  // links, then what the post is. The context paragraph carries the data claim,
  // and it does not precede the post. Found by its id rather than by its words,
  // because its words are the point: the same paragraph in the same place says
  // what a post on Social may be before the lookup, and what this one is after it.
  const flow = main.querySelectorAll("h1,p,div");
  const eyebrow = flow.findIndex((node) => node.classList.contains("eyebrow"));
  const heading = flow.findIndex((node) => node.id === "page-title");
  const slot = flow.findIndex((node) => node.id === "post-detail");
  const context = flow.findIndex((node) => node.id === "post-provenance");
  const exits = flow.findIndex((node) => node.classList.contains("detail-page-exits"));
  assert.ok(eyebrow >= 0 && slot >= 0 && context >= 0 && exits >= 0,
    `${where}: the page lost a part of its sequence`);
  const reading = [eyebrow, heading, slot, exits, context];
  assert.deepEqual(reading.slice().sort((a, b) => a - b), reading,
    `${where}: eyebrow, heading, the post, the routes out, then what Social is`);

  // They live in the standing block that carries the eyebrow and the heading —
  // not inside #post-detail, which every render empties. The post's own slot
  // sits in that same block, above them.
  for (const id of ["#post-back", "#post-people", "#post-publish", "#post-detail"]) {
    assert.ok(main.querySelector(id).closest(".hero-post"), `${where}: ${id} must sit in the standing block`);
  }
  // Asserted as a boolean, never as a node compared against null: a failing
  // node comparison serialises the whole parsed page and outlives the timeout.
  for (const id of ["#post-back", "#post-people", "#post-publish"]) {
    assert.equal(Boolean(main.querySelector(id).closest("#post-detail")), false, `${where}: ${id} must survive a re-render`);
  }

  // Only links valid for this state are offered and reachable.
  const sequence = tabSequence(document);
  const offered = main.querySelectorAll(".detail-back").filter((link) => !link.hidden);
  // Every state offers the feed and the reader's own next post; only a loaded
  // one adds the display name it can now name.
  const expected = main.querySelector("#post-people").hidden ? NO_POST_EXITS : CHROME_LINKS;
  assert.deepEqual(offered.map(textOf), expected, `${where}: a route out changed`);
  for (const id of offered.map((link) => `#${link.id}`)) {
    assert.ok(sequence.includes(main.querySelector(id)), `${where}: ${id} must stay reachable by keyboard`);
  }

  // Following the skip link lands on the region that holds the heading, and the
  // first of the two routes out a reader tabs to is Social, never People.
  const skip = document.querySelector(".skip-link");
  assert.equal(skip.getAttribute("href"), "#main-content");
  assert.equal(main.querySelectorAll("#page-title").length, 1, `${where}: the skip target must contain the heading`);
  const reached = sequence.slice(sequence.indexOf(skip) + 1).filter((stop) => stop.classList.contains("detail-back"));
  assert.equal(textOf(reached[0]), SOCIAL_LINK, `${where}: the first route out reached after the skip link`);
}

test("the permalink leads with the post and puts the feed context under it, loading and loaded", async () => {
  // The loading state is the one a cold visitor meets first, and it is drawn by
  // its own branch of renderPostDetail(), so it is held open and read on its own
  // rather than inferred from the state that follows it.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = waiting.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");
    assertLeadsWithThePost(waiting.document, "while the lookup runs");

    release();
    await waitFor(() => waiting.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    assertLeadsWithThePost(waiting.document, "once the post arrived");
  } finally {
    waiting.restore();
  }

  // And in the markup itself, which is the order a reader gets before any
  // script has run — including a reader whose script never runs at all.
  const html = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  const at = (needle) => html.indexOf(needle);
  assert.ok(at('<p class="eyebrow">Social</p>') < at('<h1 id="page-title">'), "the eyebrow precedes the heading");
  assert.ok(at('<h1 id="page-title">') < at('id="post-detail"'), "the heading precedes the post's own region");
  assert.ok(at('id="post-detail"') < at(CONTEXT_MARKUP), "the post precedes what the page says about Social");
  assert.ok(at(`>${PUBLISH_LINK}</a>`) < at(CONTEXT_MARKUP), "both Social routes precede the intro");
  assert.ok(at(`>${SOCIAL_LINK}</a>`) < at('id="post-people"'), "Social precedes People, the order the nav names them in");
  // Moved in the markup, not turned around in CSS: a stylesheet reorder would
  // leave reading order and tab order in the order this change exists to end.
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  for (const rule of [".detail-page-exits", ".workspace-single", ".hero"]) {
    const declarations = css.match(new RegExp(`^\\${rule} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
    assert.doesNotMatch(declarations, /order:\s*-?\d|column-reverse|wrap-reverse|position:\s*absolute/,
      `${rule} must not re-sequence the page visually`);
  }
});

// A loaded post is the whole point of the reorder, and it is the state where the
// post region has content of its own to place: the caption, the display name,
// the time, and the image described by its alt text. All of it reads before the
// paragraph about Social and before both cross-links.
test("a loaded post's caption, name, time and image all read before the feed context", async () => {
  const page = await openPostPage("?id=p-image", seedOnly([IMAGE_POST]));
  try {
    assertLeadsWithThePost(page.document, "a loaded post");
    assertOneState(page, "loaded", "a loaded post");

    const main = page.document.querySelector("#main-content");
    // One combined query, which comes back in document order. Everything the
    // post is made of, then the context sentence, then the two routes out.
    const flow = main.querySelectorAll(".detail-author-link,.detail-date,.detail-image,.detail-caption,#post-back,#post-people");
    const names = flow.map((node) => node.id || node.className);
    assert.deepEqual(names, ["detail-author-link", "detail-caption", "detail-image", "post-date detail-date", "post-back", "post-people"],
      "the post's parts must all precede the routes off the page");

    // The image sits in the post region rather than beside it.
    const image = main.querySelector(".detail-image");
    assert.equal(image.alt, "Posted image");
    assert.ok(image.closest("#post-detail"), "the image belongs to the post's own region");

    // And the context paragraph itself is after the post, not merely below it.
    const blocks = main.querySelectorAll("#post-detail,p");
    const slot = blocks.findIndex((node) => node.id === "post-detail");
    const context = blocks.findIndex((node) => node.id === "post-provenance");
    assert.ok(slot >= 0 && context > slot, "the paragraph describing the post must follow the post");

    // Tab order agrees with reading order: the post's own link to its author is
    // reached before either cross-link.
    const sequence = tabSequence(page.document);
    const author = main.querySelector(".detail-author-link");
    assert.ok(sequence.indexOf(author) < sequence.indexOf(main.querySelector("#post-back")),
      "a focusable inside the post region must precede the cross-links");
  } finally {
    page.restore();
  }
});

// The URL shape is the contract with every permalink already pasted into a chat
// window: `?id=`, built by postDetailHref and read by post-page.js. Reordering
// the page may not change it, so a link built the way the feed and the People
// grid build theirs still resolves to the same post — with the optional author
// and provenance parameters those surfaces add, too.
test("a permalink built the old way still resolves to the same post", async () => {
  for (const search of [
    postDetailHref(IMAGE_POST.id).replace("/post.html", ""),
    postDetailHref(IMAGE_POST.id, IMAGE_POST.author, "profile").replace("/post.html", ""),
    "?id=p-image",
  ]) {
    assert.match(search, /^\?id=p-image(&|$)/, "the permalink still carries its post id in ?id=");
    const page = await openPostPage(search, seedOnly([IMAGE_POST, TEXT_POST]));
    try {
      assertOneState(page, "loaded", `a permalink at ${search}`);
      assert.equal(textOf(page.panel.querySelector(".detail-author-link")), IMAGE_POST.author);
      assert.equal(textOf(page.document.querySelector("#page-title")), `Post published as ${IMAGE_POST.author}`);
      assert.equal(textOf(page.panel.querySelector(".detail-caption")), IMAGE_POST.caption);
    } finally {
      page.restore();
    }
  }
});

/* ------------------ what the page is, said exactly once ------------------- */

// Someone opening a forwarded link has never seen Social, so the page has to say
// what it is — once. It used to say it four times over before the post: the
// eyebrow read "Social · post · demo", the h1 reads "Post from Social", the wait
// was a whole sentence about the product opening a single shared post from
// Social, and the standing sentence under the post says it again. The eyebrow
// now carries the surface alone — the demo marker the feed pages then had went
// with it, because this page paints before its lookup has read the post — the
// wait joins the loading voice used on Social and People, and the one sentence
// that explains what a shared link opens is left to do the explaining alone.
//
// Assembled from parts so this file can name the retired line without becoming
// the place it survives.
const RETIRED_WAIT = ["Shiplog is opening a single", "shared post from Social…"].join(" ");
// Retired shared-post labels and the wordings that came with them (#2283).
const RETIRED_NAMES = [
  ["Shared", "post"].join(" "),
  ["public shared", "post"].join(" "),
  ["invented", "demos"].join(" "),
  ["A shared link opens", "one post"].join(" "),
];
const times = (haystack, needle) => haystack.split(needle).length - 1;

// Every file the site ships, not just the two that carried the old wait: a
// string retired from a page and left standing in a module is still a string a
// reader can meet.
async function shippedSources() {
  const root = new URL("../src/", import.meta.url);
  const names = await readdir(root, { recursive: true });
  const wanted = names.filter((name) => /\.(html|js)$/.test(name));
  return Promise.all(wanted.map(async (name) => [`src/${name}`, await readFile(new URL(name, root), "utf8")]));
}

test("the post page introduces itself once, answering what a cold visitor cannot know", async () => {
  const sources = new Map(await shippedSources());
  for (const [name, source] of sources) {
    assert.equal(times(source, RETIRED_WAIT), 0, `${name} still ships the retired wait`);
    for (const retired of RETIRED_NAMES) {
      assert.equal(times(source, retired), 0, `${name} still ships "${retired}"`);
    }
  }

  // The two feed waits name what is loading. The permalink keeps its own
  // context-setting wait for a cold visitor. Both are read as values rather than
  // matched as literals in the source.
  //
  // They differ on purpose. Social's says the wait and nothing else (#2506):
  // the offer of the composer it used to carry is the empty state's, and a page
  // that has not heard back cannot know whether the empty state is where it is
  // going. People's still names the act and the page that can perform it,
  // because People has no composer of its own to hand a reader to.
  assert.equal(FEED_LOADING_LINE, "Posts are loading.");
  assert.equal(loadingSummaryText(), "Image posts are loading. Each one was published on Social.");

  // The wait a cold visitor meets, held open. Read off the rendered page rather
  // than the markup, because this is the state the module redraws.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = waiting.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    const wait = textOf(panel.querySelector(".detail-loading-text"));
    assert.equal(wait, "Loading this Social post…");
    assert.doesNotMatch(wait, /public|shared/,
      "the wait names the post by the page's one name and nothing else");
    assertSaidOnce(waiting.document, "while the lookup runs");

    release();
    await waitFor(() => waiting.document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
    // p-image is seeded, so the paragraph that was hedging now says which of the
    // two it is. Still one paragraph, still said once.
    assertSaidOnce(waiting.document, "once the post arrived", POST_EXAMPLE_PROVENANCE);
  } finally {
    waiting.restore();
  }

  // And in the two states where the lookup found nothing, which is where the
  // standing copy is doing the most work.
  for (const [state, search, answer] of [
    ["not-found", "?id=p-gone", seedOnly([IMAGE_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      assertSaidOnce(page.document, `the ${state} state`);
    } finally {
      page.restore();
    }
  }
});

// One explanation of what this page is, and one statement of its data boundary.
// Counted over the rendered page's own content — the About Shiplog band
// below it is the site's directory and is not this page introducing itself.
//
// `provenance` is which sentence this state's one provenance paragraph is holding:
// the hedge that names both cases before the lookup answers, or the answer about
// the post once one has loaded (#2607). The two phrases below are then counted
// against that sentence rather than against a literal 1, which is the same rule
// stated once: the page says each of them exactly as often as its one provenance
// paragraph says it, and nowhere else.
function assertSaidOnce(document, where, provenance = CONTEXT_SENTENCE) {
  const main = textOf(document.querySelector("#main-content"));
  assert.equal(times(main, RETIRED_WAIT), 0, `${where}: the retired wait is back on the page`);
  assert.equal(times(main, provenance), 1, `${where}: the provenance is said ${times(main, provenance)} times`);
  assert.equal(times(main, RETIRED_DATA_SENTENCE), 0, `${where}: the unscoped data boundary is back on the page`);
  assert.equal(times(main, "customer or production data"), times(provenance, "customer or production data"),
    `${where}: the data boundary is said ${times(main, "customer or production data")} times`);
  // And no second wording of the same fact anywhere in the page's content. The
  // display-name sentence a loaded post adds is a different fact and is not
  // counted; neither is the two-word badge on the post, which is the marker
  // Social's cards and People's tiles carry rather than a second sentence.
  assert.equal(times(main, "invented to show"), times(provenance, "invented to show"),
    `${where}: invented provenance is said a second way`);
  // The claim this page must not make, in any wording: that a shared link is
  // demo content by virtue of being a shared link. A reader forwarded a post a
  // visitor published is one of the readers this page has to be true for, so
  // no sentence here may sort every link into a demo feed.
  assert.doesNotMatch(main, /demo feed/, `${where}: the page sorts every shared link into a demo feed`);
  // Including the eyebrow, which paints in every state — before the lookup has
  // read anything, and after it has read a post it cannot classify.
  assert.equal(textOf(document.querySelector(".hero-post").querySelector(".eyebrow")), "Social",
    `${where}: the eyebrow classifies the post instead of naming its surface`);
  assert.doesNotMatch(main, /single shared post|Social · post/, `${where}: the page restates itself`);
}

/* ------------- what the page is, before it says it is loading ------------- */

// A reader reaches this page two ways: by selecting Open post on Social or
// People, or from a link somebody sent. It used to read eyebrow, heading, then
// straight into the loading line — a page saying it was busy before it had said
// what it was. This is the lead that answers that, and it stands above the
// loading line.
//
// It has to be true for both readers and in all four states, so it says what
// the page is for rather than what it shows. #2308: it names Social in Social's
// own words for itself, for a reader who has never seen the feed. #2329: the
// sentence telling readers to copy the address went, because the loaded post now
// carries a Copy link to this post button that copies the post's own link.
// #2698: "the feed", not "Shiplog’s shared feed". One name for this feed across
// Social, People and this page — Social heads its own list "Social feed" and the
// route out below reads "Read the Social feed" — so the
// appositive here defines the feed rather than giving it a fourth name.
const SOCIAL_DESCRIPTION = "feed of short posts about shipped work";
const ADDRESS_SENTENCE = "Copy this page’s address to share this post.";
const LEAD_SENTENCE = `This page is for one post from Social, the ${SOCIAL_DESCRIPTION}.`;
const RETIRED_LEAD = "This page is for one post from Social; its address links to that post alone, so you can copy it to share the post.";
const sentencesOf = (text) => text.split(/(?<=[.!?])\s+/).filter((part) => part.trim());
// "post" and "posts" both count: a sentence that leans on the word three times
// reads as the page repeating itself.
const postWordsIn = (sentence) => (sentence.match(/\bposts?\b/gi) ?? []).length;

// Where the lead has to be, in every state: after the heading, before the
// region that carries the loading line, and outside that region — which is what
// lets it survive, since renderPostDetail() empties #post-detail on each render.
//
// Read off one combined query, which comes back in document order, and matched
// by text rather than by a class, because the sentence carries neither an id nor
// a class of its own. Counted, never compared against null.
function assertLeadReads(document, where) {
  const main = document.querySelector("#main-content");
  const blocks = main.querySelectorAll("h1,p,div");
  const found = blocks.filter((node) => textOf(node) === LEAD_SENTENCE);
  assert.equal(found.length, 1, `${where}: the lead is on the page ${found.length} times, not once`);

  const heading = blocks.findIndex((node) => node.id === "page-title");
  const lead = blocks.findIndex((node) => textOf(node) === LEAD_SENTENCE);
  const slot = blocks.findIndex((node) => node.id === "post-detail");
  assert.ok(heading >= 0 && slot >= 0, `${where}: the page lost its heading or its post region`);
  assert.deepEqual([heading, lead, slot], [heading, lead, slot].slice().sort((a, b) => a - b),
    `${where}: the order must be heading, then what the page is, then the post's own region`);

  // Outside the region every render replaces — asserted as a boolean, because a
  // failing node comparison serialises the whole parsed page.
  assert.equal(Boolean(found[0].closest("#post-detail")), false,
    `${where}: the lead must sit in the standing frame, not in the region the fetch empties`);
  assert.ok(found[0].closest(".hero-post"), `${where}: the lead must sit in the hero beside the heading`);
}

test("the post page says what it is before it says it is loading", async () => {
  const html = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  // Shipped in the markup, so it is on screen at first paint — before this
  // page's script has been fetched, and for a reader whose script never runs.
  assert.ok(html.includes(`<p>${LEAD_SENTENCE}</p>`), "the lead must ship in the markup");

  const content = html.slice(0, html.indexOf('<footer class="site-footer"'));
  assert.equal(content.split(LEAD_SENTENCE).length - 1, 1, "the lead is written once, not once per state");

  const at = (needle) => html.indexOf(needle);
  assert.ok(at('<h1 id="page-title">') < at(LEAD_SENTENCE), "the heading precedes the lead");
  assert.ok(at(LEAD_SENTENCE) < at('id="post-detail"'), "the lead precedes the post's own region");
  assert.ok(at(LEAD_SENTENCE) < at(STATE_HEADLINES.loading), "the lead precedes the line saying the page is busy");
  assert.ok(at(LEAD_SENTENCE) < at(CONTEXT_SENTENCE), "the page says what it is before it hedges what a post may be");

  // One short sentence, plain enough to read at a glance: what Social is. The
  // address sentence is gone from the markup, not only from the lead.
  const sentences = sentencesOf(LEAD_SENTENCE);
  assert.equal(sentences.length, 1, "one short sentence, not a paragraph");
  assert.equal(html.includes(ADDRESS_SENTENCE), false, "the copy button replaced the address sentence");
  for (const sentence of sentences) {
    assert.ok(postWordsIn(sentence) <= 2, `"${sentence}" says post more than twice`);
  }
  assert.ok(LEAD_SENTENCE.split(/\s+/).length <= 25, "the lead stays at 25 words or fewer");

  // True for a reader who selected Open post as much as for one who was sent a
  // link: it names the address, not a "shared link" only one of them followed.
  assert.doesNotMatch(LEAD_SENTENCE, /shared link/i, "the lead only fits a reader who was sent a link");
  assert.equal(html.includes(RETIRED_LEAD), false, "the one-sentence lead this replaced is gone");
  assert.equal(content.includes("Social is a shared feed of short posts"), false,
    "the permalink must not restate Social's whole intro sentence");

  // What the feed holds, in Social's own words rather than a paraphrase of them.
  // Social's feed panel stopped opening on a sentence that defined the feed
  // (#2648) — the hero and the footer's destination row say it there — so the
  // phrase is anchored to what Social still ships: the page description and that
  // row.
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const FEED_HOLDS = "short posts about shipped work";
  assert.ok(SOCIAL_DESCRIPTION.includes(FEED_HOLDS), "the lead stopped borrowing Social's words for its posts");
  assert.ok(social.includes(FEED_HOLDS), "Social no longer says what its posts are in the words this lead borrows");
  assert.equal(social.includes(`Social is a ${SOCIAL_DESCRIPTION}, images optional.`), false,
    "Social's feed panel defines the feed again, under a hero and beside a footer row that already do");

  // Social's provenance sentence, which this page now says verbatim: naming
  // the invented set by the marker its posts print leaves nothing to localise
  // (#2683), where "the example posts here" had to become "on Social" for a page
  // that holds one post and no feed. Social's copy ended there since #2648 and
  // this page's does too since #2734 — the clause it used to add about who can
  // read a published post is now a sentence of its own below the post, in the
  // one wording all three pages render.
  const SOCIAL_PROVENANCE = "Posts labeled “Example post” are invented to show how Social works; they use no customer or production data. Their display names are invented.";
  assert.ok(social.includes(SOCIAL_PROVENANCE),
    "Social no longer says the provenance sentence this page follows");
  assert.equal(CONTEXT_SENTENCE, SOCIAL_PROVENANCE,
    "this page's provenance sentence stopped being Social's, word for word");

  // The strings this page already owns are untouched, byte for byte.
  assert.ok(html.includes(`<span class="detail-loading-text">${STATE_HEADLINES.loading}</span>`), "the loading line is unchanged");
  assert.ok(html.includes(CONTEXT_MARKUP), "the provenance sentence is unchanged");
  assert.equal(html.includes(RETIRED_DATA_SENTENCE), false, "the unscoped data boundary stays retired");
  for (const label of CHROME_LINKS.filter((text) => text !== PEOPLE_LINK)) {
    assert.ok(html.includes(`>${label}</a>`), `${label} is unchanged`);
  }
});

test("the lead stands once, in the same place, through loading, a loaded post, and both failures", async () => {
  // Loading held open: the state a cold visitor meets first, drawn by its own
  // branch of renderPostDetail() rather than inferred from the one after it.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = waiting.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");
    assertLeadReads(waiting.document, "while the lookup runs");
    // And it is above the wait it explains, not merely on the page with it.
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), STATE_HEADLINES.loading);

    release();
    // Waited on the post's own content rather than on any authored string: the
    // display name is drawn by post-detail.js and appears nowhere in the markup,
    // so this cannot pass on turn zero.
    await waitFor(() => panel.querySelectorAll(".detail-author-link").length === 1, "the post arrived");
    assert.equal(textOf(panel.querySelector(".detail-author-link")), IMAGE_POST.author);
    assertLeadReads(waiting.document, "once the post arrived");
  } finally {
    waiting.restore();
  }

  // The two states with no post at all, where a reader is told the least and
  // this sentence is the only thing on screen saying where they have landed.
  for (const [state, search, answer] of [
    ["not-found", "?id=p-never-existed", seedOnly([IMAGE_POST])],
    ["error", "?id=p-image", () => { throw new TypeError("Failed to fetch"); }],
  ]) {
    const page = await openPostPage(search, answer);
    try {
      assertOneState(page, state, `the ${state} state`);
      assertLeadReads(page.document, `the ${state} state`);
      // The lead is not repeated by the state's own panel, and the state's
      // words are not swallowed by it either.
      assert.equal(textOf(page.panel).includes(LEAD_SENTENCE), false, `${state}: the panel must not repeat the lead`);
      assert.match(textOf(page.panel.querySelector(".empty-title")), /Social post unavailable|Social post could not be opened/);
    } finally {
      page.restore();
    }
  }
});

test("the painted page tells a cold visitor what Social is, once, and no longer points at the address bar", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    const { document } = page;
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");

    // The frame around the lead is unchanged while the page waits: a loaded post
    // renames the title and the heading after its display name, so they are read
    // here, before it arrives.
    assert.equal(textOf(document.querySelector("title")), "Social post · Wawalu Lab");
    assert.equal(document.title, "Social post · Wawalu Lab");
    assert.equal(textOf(document.querySelector("#page-title")), "Social post");
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), STATE_HEADLINES.loading);

    release();
    await waitFor(() => panel.querySelectorAll(".detail-author-link").length === 1, "the post arrived");

    // Read off the live document, not the markup: the block under the heading.
    const blocks = document.querySelector(".hero-post").querySelectorAll("h1,p");
    const lead = textOf(blocks[blocks.findIndex((node) => node.id === "page-title") + 1]);
    assert.equal(lead, LEAD_SENTENCE);
    assert.ok(lead.includes(`Social, the ${SOCIAL_DESCRIPTION}.`), "the lead must describe Social in Social's own words");
    for (const sentence of sentencesOf(lead)) {
      assert.ok(postWordsIn(sentence) <= 2, `"${sentence}" says post more than twice`);
    }

    const body = textOf(document.body);
    assert.equal(body.includes(ADDRESS_SENTENCE), false, "no state may send a reader to the address bar");
    assert.equal(panel.querySelectorAll(".share-button").length, 1, "the loaded post carries the copy button instead");
    assert.equal(body.includes(RETIRED_LEAD), false, "the one-sentence lead this replaced is gone");
    assert.equal(textOf(document.querySelector("#post-back")), SOCIAL_LINK);
    assert.equal(textOf(document.querySelector("#post-publish")), PUBLISH_LINK);
  } finally {
    page.restore();
  }
});

/* ------------- the link the feeds promise, named on arrival --------------- */

// Both feeds and the destination give one instruction for sharing a post, and
// all three name the same control (#3374). Social and People say: select Open
// post, then select Copy link to this post. The post page ships "copy this
// page's address" — the one route its waiting, not-found and error states have —
// and src/post-page.js rewrites that same paragraph to name the Copy link to
// this post button once the loaded post draws it, seed and live alike.
//
// Asserted in the painted page per state rather than inferred from the markup,
// because which sentence stands in which state is the claim being tested.
const SHARED_PHRASE = "a link you can share";
const ADDRESS_NOTE = "To share this post, copy this page’s address.";
const LOADED_NOTE = `To share this post, select ${POST_COPY_LABEL}.`;
const RETIRED_ADDRESS_NOTE = `This page’s address opens this one post, so it is ${SHARED_PHRASE}.`;
const FEED_PROMISE = `Select Open post to see a post on its own page, then select ${POST_COPY_LABEL} to share it.`;
const RETIRED_FEED_PROMISES = [
  "Select Open post to see a post on its own page, with a link you can share.",
  "Select Open post to see a post on its own page. Then select Copy link to this post to share its link.",
];

// What the shipped note may never do: name a control. The copy button is drawn
// on the loaded post and on nothing else, so an instruction to select one is an
// instruction three of this page's four states cannot be followed on.
const NAMES_A_CONTROL = /\bselect\b|\bbutton\b|copy link|\bpress\b|\btap\b|address bar/i;

function assertAddressNoteStands(document, where, { loaded = false } = {}) {
  const main = document.querySelector("#main-content");
  const text = textOf(main);
  const wanted = loaded ? LOADED_NOTE : ADDRESS_NOTE;
  const other = loaded ? ADDRESS_NOTE : LOADED_NOTE;
  assert.equal(textOf(main.querySelector("#post-address")), wanted,
    `${where}: the sharing instruction does not match the controls on the page`);
  assert.equal(times(text, wanted), 1, `${where}: the note is said ${times(text, wanted)} times`);
  assert.equal(times(text, other), 0, `${where}: the other state's sharing instruction is on the page`);
  assert.equal(document.querySelectorAll("#post-copy").length, loaded ? 1 : 0,
    `${where}: the instruction and the ${POST_COPY_LABEL} button disagree`);
  if (loaded) assert.equal(textOf(document.querySelector("#post-copy")), POST_COPY_LABEL);
  assert.equal(times(text, RETIRED_ADDRESS_NOTE), 0, `${where}: the descriptive note this instruction replaced is back`);
  assert.equal(times(text, "To share this post"), 1,
    `${where}: the sharing instruction is said ${times(text, "To share this post")} times`);

  // Outside the region every render empties — asserted as a boolean, never as a
  // node compared against null.
  assert.equal(Boolean(main.querySelector("#post-address").closest("#post-detail")), false,
    `${where}: the note sits inside the region the fetch replaces`);
  assert.equal(textOf(document.querySelector("#post-detail")).includes("To share this post"), false,
    `${where}: the panel says the instruction the standing note owns`);

  // And it reads after the post and after the routes out: a reader gets what the
  // link promised before they are told what the link is. It reads before the
  // longer provenance guidance, so the short instruction is not buried under it.
  const flow = main.querySelectorAll("h1,p,a,#post-detail");
  const detail = flow.findIndex((node) => node.id === "post-detail");
  const note = flow.findIndex((node) => node.id === "post-address");
  const social = flow.findIndex((node) => node.id === "post-back");
  const provenance = flow.findIndex((node) => node.id === "post-provenance");
  assert.ok(detail >= 0 && note >= 0 && social >= 0 && provenance >= 0,
    `${where}: the post region, the note, the feed route or the provenance guidance left the page's content`);
  assert.ok(detail < social && social < note,
    `${where}: the note must read after the post and after the routes out`);
  assert.ok(note < provenance, `${where}: the sharing instruction must read before the provenance guidance`);
  assert.ok(text.indexOf(wanted) < text.indexOf(textOf(main.querySelector("#post-provenance"))),
    `${where}: the rendered text puts the provenance guidance ahead of the sharing instruction`);
}

test("the post page explains the link both feeds promise", async () => {
  const html = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  // Shipped in the markup, so it is on screen at first paint and for a reader
  // whose script never runs.
  assert.ok(html.includes(`<p class="hint" id="post-address">${ADDRESS_NOTE}</p>`), "the note must ship in the markup");

  const stripped = html.replace(/<!--[\s\S]*?-->/g, "");
  const content = stripped.slice(0, stripped.indexOf('<footer class="site-footer"'));
  assert.equal(times(content, ADDRESS_NOTE), 1, "the note is written once, not once per state");

  // One short sentence, the bar every standing sentence on this page meets.
  assert.equal(ADDRESS_NOTE.split(/[.!?]/).filter((part) => part.trim()).length, 1, "one sentence, not two");
  assert.ok(ADDRESS_NOTE.split(/\s+/).length <= 25, "the note stays at 25 words or fewer");
  assert.doesNotMatch(ADDRESS_NOTE, NAMES_A_CONTROL, "the note names a control this page does not always draw");

  // A direct instruction about the post, and the address is what it tells the
  // reader to copy — not a thing the reader must go and find.
  assert.match(ADDRESS_NOTE, /^To share this post, copy this page’s address\.$/);
  assert.doesNotMatch(ADDRESS_NOTE, /\b(entry|item|record)\b/i, "the note calls the post something else");
  assert.equal(html.includes(RETIRED_ADDRESS_NOTE), false, "the descriptive note this instruction replaced still ships");

  // Placed under the post, outside the region the lookup empties.
  const at = (needle) => html.indexOf(needle);
  assert.ok(at('id="post-detail"') < at(ADDRESS_NOTE), "the post precedes the note about its link");
  assert.ok(at(`>${SOCIAL_LINK}</a>`) < at(ADDRESS_NOTE), "the routes out precede the note about its link");
  assert.equal(html.match(/<div id="post-detail"[\s\S]*?<\/div>/)[0].includes(ADDRESS_NOTE), false,
    "the note must not sit in #post-detail");

  // Both feeds give the same one instruction, word for word, and it names the
  // control the loaded post page draws by the name that page gives it.
  for (const file of ["social.html", "profile.html"]) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.equal(times(source, FEED_PROMISE), 1, `src/${file} no longer explains opening and sharing exactly once`);
    assert.equal(times(source, POST_COPY_LABEL), 1, `src/${file} names ${POST_COPY_LABEL} more or less than once`);
    for (const retired of RETIRED_FEED_PROMISES) {
      assert.equal(source.includes(retired), false, `src/${file} still ships a retired sharing instruction`);
    }
  }
  assert.ok(LOADED_NOTE.includes(POST_COPY_LABEL), "the loaded post page names the copy control another way");
  assert.equal(html.includes(FEED_PROMISE), false, "the permalink restates the feeds' instruction instead of answering it");
});

test("the post page's sharing instruction falls back to the address when no post loads", async () => {
  const page = await openPostPage("?id=no-such-post", seedOnly([IMAGE_POST]));
  try {
    assertOneState(page, "not-found", "a post that is not there");
    assertAddressNoteStands(page.document, "a post that is not there");
  } finally {
    page.restore();
  }
});

test("the note about this page's address stands through loading, a loaded example, and a visitor's post", async () => {
  // Loading held open: what a reader meets before the lookup answers, drawn by
  // its own branch of renderPostDetail() rather than inferred from the next one.
  const waiting = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search: "?id=p-image" } });
  try {
    let release;
    globalThis.fetch = () => new Promise((resolve) => { release = () => resolve(seedResponse([IMAGE_POST])); });
    await importPageModule("/post-page.js");
    const panel = waiting.document.querySelector("#post-detail");
    await waitFor(() => panel.querySelectorAll(".detail-loading").length === 1, "the loading state rendered");
    assert.equal(textOf(panel.querySelector(".detail-loading-text")), STATE_HEADLINES.loading);
    assertAddressNoteStands(waiting.document, "while the lookup runs");

    // And through the repaint into a loaded invented example. Waited on the
    // post's own content — the display name is drawn by src/post-detail.js and
    // appears nowhere in the markup — so this cannot pass on turn zero.
    release();
    await waitFor(() => panel.querySelectorAll(".detail-author-link").length === 1, "the example post arrived");
    assert.equal(textOf(panel.querySelector(".detail-author-link")), IMAGE_POST.author);
    assert.equal(textOf(waiting.document.querySelector("#post-provenance")), POST_EXAMPLE_PROVENANCE,
      "the seeded post did not load as an invented example");
    assertAddressNoteStands(waiting.document, "once the example post arrived", { loaded: true });
  } finally {
    waiting.restore();
  }

  // A post a visitor really published: the live API path, a UUID id, and the
  // source field without which the record would be dropped and the page would
  // land in a state with no post at all.
  const row = liveRow(LIVE_PUBLISHED_ID, "shiplog-web");
  const page = await openPostPage(`?id=${row.id}`, liveOnly(row));
  try {
    assertOneState(page, "loaded", "a post a visitor published");
    assert.deepEqual(page.requests, [`/api/social-posts/${row.id}`], "the page did not take the live API path");
    assert.equal(textOf(page.panel.querySelector(".detail-author-link")), row.author, "the visitor's post did not render");
    assert.ok(textOf(page.panel).includes(row.content), "the visitor's post rendered without its text");
    assert.equal(textOf(page.document.querySelector("#post-provenance")), POST_PUBLISHED_PROVENANCE,
      "the page did not read this as a post a visitor published");
    assertAddressNoteStands(page.document, "a post a visitor published", { loaded: true });
  } finally {
    page.restore();
  }
});


test("the shared image post exit carries special-character display names as text and encoded URL state", async () => {
  const author = `<& "猫" O'Neil + 50%/?=#`;
  const page = await openPostPage(`?id=${IMAGE_POST.id}`, seedOnly([{ ...IMAGE_POST, author }]));
  try {
    const link = page.document.querySelector("#post-people");
    assert.equal(link.hidden, false);
    assert.equal(link.textContent, `See image posts by ${author} on People`);
    assert.equal(new URL(link.href, "https://labs.wawalu.org").searchParams.get("author"), author);
    assert.ok(tabSequence(page.document).includes(link));
    const stops = tabSequence(page.document);
    assert.ok(stops.indexOf(page.document.querySelector("#post-back")) < stops.indexOf(link));
    assert.ok(stops.indexOf(link) < stops.indexOf(page.document.querySelector("#post-publish")));
  } finally { page.restore(); }
});


test("the standalone image link preserves padded and long display names", async () => {
  for (const author of ["  Mina  ", "N".repeat(60)]) {
    const page = await openPostPage(`?id=${IMAGE_POST.id}`, seedOnly([{ ...IMAGE_POST, author }]));
    try {
      const link = page.document.querySelector("#post-people");
      assert.equal(link.hidden, false);
      assert.equal(link.textContent, `See image posts by ${author} on People`);
      assert.equal(new URL(link.href, "https://labs.wawalu.org").searchParams.get("author"), author);
      assert.ok(tabSequence(page.document).includes(link));
    } finally { page.restore(); }
  }
});
