import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import {
  createPost,
  sortPostsNewestFirst,
  counterState,
  filterPosts,
  normalizeApiPosts,
  normalizeSocialApiPosts,
  normalizeImage,
  feedSummarySentence,
  noMatchMessage,
  noMatchGuidance,
  CLEAR_FILTERS_LABEL,
  feedHeading,
  DEFAULT_FEED_HEADING,
  MAX_POST_LENGTH,
  MAX_AUTHOR_LENGTH,
  MAX_IMAGE_ALT_LENGTH,
  DEFAULT_AUTHOR,
  EXAMPLE_POST_LABEL,
  PUBLISHED_POST_REACH,
  PUBLISHED_POST_TERMS,
  PUBLISH_FAILED_NOTE,
  mountSocialFeed,
  mountComposerDisclosure,
} from "../src/social.js";
import { loadPage, pressKey, tabSequence, textOf, typeText } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { PAINT_HANDOFF_KEY } from "../src/publishing-media.js";
import { bootSocial, handoffRecord } from "./support/social-paint-arrival.js";

const sample = [
  { id: "p-old", author: "Kai",  body: "first",  createdAt: "2026-07-10T00:00:00.000Z" },
  { id: "p-new", author: "Ari",  body: "latest", createdAt: "2026-07-14T00:00:00.000Z" },
  { id: "p-mid", author: "Mina", body: "middle", createdAt: "2026-07-12T00:00:00.000Z" },
];

const ids = (posts) => posts.map((post) => post.id);

// Other-post guidance is shared by Social and People. Invented names are
// explained with the Example-post provenance in the introduction.
const DISPLAY_NAME_SENTENCE = "On any other post, whoever published it chose the name. Nobody owns or verifies a display name, and anyone can publish under any name.";
// The other-post statement does not repeat the Example-post label.
function assertOtherNameCase(text, where) {
  assert.doesNotMatch(text, /\bdemo\b/i, `${where} calls the posts a demo`);
  assert.match(text, /On any other post, whoever published it chose the name\./, `${where} dropped who chose every other name`);
}
// The wording the feed list carried before, kept here so the test that forbids
// it names what it is forbidding.
const RETIRED_FEED_VARIANT = "Every display name below is invented for this demo or a name a visitor published under.";
// The composer's display-name hint. The name is fixed on the one post it is
// published with (#2270) — not a rule about a profile or account, which a bare
// "cannot be changed after publishing" let a first-time publisher read into it.
const AUTHOR_HINT = "Your display name appears with this post in the Social feed, on the post's own page and, for an image post, on People. Leave it blank and this post is published under “Guest”; People shows every blank-name image post together under “Guest”. Display names are not verified and anyone can publish under any name; you cannot change yours on this post after you publish.";

// Tag-balance check for the hand-authored SVG assets. A mismatched or unclosed
// tag makes a browser drop the image, which would silently demote every seeded
// card to its "Image unavailable" state — a failure unit tests would otherwise
// never see.
function unbalancedTag(markup) {
  const stack = [];
  for (const [, closing, opening, , selfClosing] of markup.matchAll(/<(?:\/([\w:-]+)|([\w:-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?))>/g)) {
    if (closing) {
      if (stack.pop() !== closing) return `unbalanced </${closing}>`;
    } else if (!selfClosing) {
      stack.push(opening);
    }
  }
  return stack.length ? `unclosed <${stack.at(-1)}>` : null;
}

test("creates a normalized post with deterministic metadata", () => {
  const post = createPost(
    { author: "  Mina  ", body: "  Shipped it!  " },
    { id: "post-1", createdAt: "2026-07-14T12:00:00.000Z" },
  );
  assert.deepEqual(post, {
    id: "post-1",
    author: "Mina",
    body: "Shipped it!",
    createdAt: "2026-07-14T12:00:00.000Z",
  });
});

test("author is optional and falls back to the default byline", () => {
  const post = createPost({ body: "no name given" }, { id: "p", createdAt: "2026-07-14T00:00:00.000Z" });
  assert.equal(post.author, DEFAULT_AUTHOR);
  const blank = createPost({ author: "   ", body: "whitespace name" }, { id: "p2", createdAt: "2026-07-14T00:00:00.000Z" });
  assert.equal(blank.author, DEFAULT_AUTHOR);
});

test("rejects an empty or over-budget body", () => {
  // Whitespace is the only body that reaches this refusal — the textarea's own
  // `required` accepts three spaces — so the sentence a reader meets in the
  // composer's notice has to describe that, not a field they failed to fill in.
  assert.throws(() => createPost({ author: "Kai", body: "   " }), {
    name: "TypeError",
    message: "A post cannot be blank.",
  });
  assert.throws(() => createPost({ body: "x".repeat(MAX_POST_LENGTH + 1) }), TypeError);
  // Exactly at the limit is allowed.
  assert.doesNotThrow(() => createPost({ body: "x".repeat(MAX_POST_LENGTH) }, { id: "p", createdAt: "2026-07-14T00:00:00.000Z" }));
});

test("rejects an over-budget author", () => {
  assert.throws(() => createPost({ author: "x".repeat(MAX_AUTHOR_LENGTH + 1), body: "hello" }), TypeError);
});

test("orders posts reverse-chronologically without mutating the input", () => {
  const before = ids(sample);
  assert.deepEqual(ids(sortPostsNewestFirst(sample)), ["p-new", "p-mid", "p-old"]);
  assert.deepEqual(ids(sample), before);
});

test("counterState reports remaining budget and warning thresholds", () => {
  const empty = counterState("");
  assert.equal(empty.remaining, MAX_POST_LENGTH);
  assert.equal(empty.empty, true);
  assert.equal(empty.over, false);

  const near = counterState("x".repeat(MAX_POST_LENGTH - 5));
  assert.equal(near.remaining, 5);
  assert.equal(near.near, true);
  assert.equal(near.over, false);

  const over = counterState("x".repeat(MAX_POST_LENGTH + 3));
  assert.equal(over.remaining, -3);
  assert.equal(over.over, true);
  assert.equal(over.near, false);
});

// The feed's instructions are not keyboard instructions. social.js binds no key
// over the list, so the paragraph that described Tab and the arrow keys
// described the browser; what a reader entering the list needs is how many posts
// are below it and how they are sorted, and that is the summary sentence the
// list now points its description at.
test("the feed list is described by its summary sentence, not by keyboard instructions", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const feed = page.document.querySelector("#post-feed");
  assert.equal(feed.getAttribute("aria-describedby"), "feed-summary");
  // The eyebrow that used to carry the order is gone: the sentence it described
  // ends "newest first", and one screen states the order once.
  assert.equal(page.document.querySelectorAll("#feed-order").length, 0);

  const markup = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const rendered = markup.replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(rendered, /arrow keys/, "no keyboard sentence survives on the feed");
  assert.doesNotMatch(rendered, /native/, "the feed instructions never name the browser's own behaviour");
  assert.doesNotMatch(rendered, /Clear filters shows every post again/,
    "the button's label is not restated as a sentence beside it");
  assert.equal(rendered.match(/class="hint feed-hint"/), null);

  const posts = [0, 1, 2, 3, 4].map((i) => ({
    id: `p${i}`, author: `A${i}`, body: `body ${i}`, createdAt: `2026-07-0${i + 1}T00:00:00.000Z`,
  }));
  mountSocialFeed(page.document, { posts, state: "ready" });
  const cards = page.document.querySelectorAll(".post-card");
  assert.deepEqual(cards.map((card) => card.tabIndex), [undefined, undefined, undefined, undefined, undefined]);
  // Text-only posts also link their display names to People.
  assert.equal(page.document.querySelectorAll(".post-author").length, 0);
  const names = page.document.querySelectorAll(".post-name");
  assert.equal(names.length, 5);
  assert.deepEqual(names.map((name) => name.tagName), ["A", "A", "A", "A", "A"]);
  assert.deepEqual(names.map((name) => textOf(name)).sort(), ["A0", "A1", "A2", "A3", "A4"]);
});

test("normalizeImage accepts same-origin assets and rejects everything else", () => {
  assert.deepEqual(normalizeImage({ src: "/media/focus-ring.svg", alt: "  A blue ring  ", width: 1200, height: 900 }), {
    src: "/media/focus-ring.svg",
    alt: "A blue ring",
    width: 1200,
    height: 900,
  });
  // Alt is optional; the caption describes the image when it is absent.
  assert.deepEqual(normalizeImage({ src: "/media/a.png" }), { src: "/media/a.png", alt: "" });
  assert.equal(normalizeImage({ src: "/media/a.png", alt: "x".repeat(MAX_IMAGE_ALT_LENGTH + 40) }).alt.length, MAX_IMAGE_ALT_LENGTH + 40);

  // Dimensions are only kept as a usable pair, and only when sane.
  assert.equal("width" in normalizeImage({ src: "/media/a.png", width: 800 }), false);
  assert.equal("height" in normalizeImage({ src: "/media/a.png", width: 0, height: 900 }), false);
  assert.equal("width" in normalizeImage({ src: "/media/a.png", width: 12.5, height: 900 }), false);

  for (const src of [
    "https://cdn.example.com/a.png", // off-origin: blocked by img-src 'self'
    "//cdn.example.com/a.png", // protocol-relative
    "data:image/svg+xml,<svg/>", // inline payload
    "javascript:alert(1)",
    "media/a.png", // not root-relative
    "/media/../../etc/passwd",
    "/media/a.png?track=1", // query string is not part of the asset alphabet
    "/media/a b.png",
    "",
    "   ",
  ]) {
    assert.equal(normalizeImage({ src }), null, `expected ${JSON.stringify(src)} to be rejected`);
  }
  assert.equal(normalizeImage(null), null);
  assert.equal(normalizeImage({ src: 42 }), null);
});

test("filters posts by display name and common time ranges", () => {
  const now = Date.parse("2026-07-14T12:00:00.000Z");
  const posts = [
    { id: "recent-mina", author: "Mina", body: "now", createdAt: "2026-07-14T11:30:00.000Z" },
    { id: "older-mina", author: "Mina", body: "yesterday", createdAt: "2026-07-13T10:00:00.000Z" },
    { id: "recent-kai", author: "Kai", body: "today", createdAt: "2026-07-14T11:00:00.000Z" },
  ];
  assert.deepEqual(ids(filterPosts(posts, { author: "Mina", range: "all", now })), ["recent-mina", "older-mina"]);
  assert.deepEqual(ids(filterPosts(posts, { author: "all", range: "hour", now })), ["recent-mina", "recent-kai"]);
  assert.deepEqual(ids(filterPosts(posts, { author: "Mina", range: "day", now })), ["recent-mina"]);
});

test("normalizes valid API posts and drops malformed records", () => {
  const posts = normalizeApiPosts({ posts: [
    { id: "api-1", author_id: "11111111-1111-4111-8111-111111111111", agent_name: "Priya", title: "Shipped", content: "Keyboard flow is live.", created_at: "2026-07-14T11:00:00.000Z" },
    { id: "bad", author_id: "agent", agent_name: "Priya", title: "", content: "missing title", created_at: "2026-07-14T11:00:00.000Z" },
  ] });
  assert.deepEqual(posts, [{
    id: "api-1",
    author: "Priya",
    title: "Shipped",
    body: "Keyboard flow is live.",
    createdAt: "2026-07-14T11:00:00.000Z",
  }]);
  assert.deepEqual(normalizeApiPosts(null), []);
});

test("normalizes durable social API posts and drops malformed records", () => {
  assert.deepEqual(normalizeSocialApiPosts({ posts: [
    { id: "social-1", author: "Priya", content: "Shipped.", timestamp: "2026-07-18T12:00:00Z", source: "agent-orchestrator" },
    { id: "bad", author: "Priya", content: "", timestamp: "2026-07-18T12:00:00Z", source: "agent-orchestrator" },
  ] }), [{ id: "social-1", author: "Priya", body: "Shipped.", createdAt: "2026-07-18T12:00:00Z", source: "agent-orchestrator" }]);
});

test("carries image posts through the API normalizer in either field shape", () => {
  const base = { id: "social-1", author: "Priya", content: "Shipped.", timestamp: "2026-07-18T12:00:00Z", source: "agent-orchestrator" };
  const image = { src: "/media/focus-ring.svg", alt: "A blue focus ring", width: 1200, height: 900 };

  const [nested] = normalizeSocialApiPosts({ posts: [{ ...base, image }] });
  assert.deepEqual(nested.image, image);

  // The flat column shape the durable API would most plausibly grow.
  const [flat] = normalizeSocialApiPosts({ posts: [{
    ...base,
    image_url: "/media/release-timeline.svg",
    image_alt: "A rising bar chart",
    image_width: 1200,
    image_height: 900,
  }] });
  assert.deepEqual(flat.image, { src: "/media/release-timeline.svg", alt: "A rising bar chart", width: 1200, height: 900 });

  // A text-only post stays text-only — no empty image key.
  assert.equal("image" in normalizeSocialApiPosts({ posts: [base] })[0], false);
});

test("a rejected image preserves its description without fetching the source", () => {
  const posts = normalizeSocialApiPosts({ posts: [{
    id: "social-2",
    author: "Priya",
    content: "The caption still has to survive.",
    timestamp: "2026-07-18T12:00:00Z",
    source: "agent-orchestrator",
    image: { src: "https://cdn.example.com/tracker.gif", alt: "off-origin" },
  }] });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body, "The caption still has to survive.");
  assert.deepEqual(posts[0].image, { src: "", alt: "off-origin" });
});

test("social page is wired, labeled, and linked from the other pages", async () => {
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const [home, releases, page, wiring, component, styles] = await Promise.all([
    read("src/index.html"),
    read("src/releases.html"),
    read("src/social.html"),
    read("src/social-page.js"),
    read("src/social.js"),
    read("src/styles.css"),
  ]);

  // Reachable from the existing navigation (agents.html is out of scope/forbidden).
  assert.match(home, /href="\/social\.html"/);
  assert.match(releases, /href="\/social\.html"/);

  assert.match(page, /<title>Social · Wawalu Lab<\/title>/);
  assert.match(page, /id="post-feed"/);
  assert.match(page, /id="post-name-filter"/);
  assert.match(page, /id="post-time-filter"/);
  assert.match(page, /id="feed-announcer"[^>]*aria-live="polite"/);
  assert.match(wiring, /\/api\/social-posts\?limit=100/);
  assert.match(wiring, /method: "POST"/);
  assert.match(wiring, /connection\.dataset\.state = "live"/);
  assert.match(wiring, /connection\.dataset\.state = "degraded"/);
  assert.match(styles, /\.feed-connection\[data-state="degraded"\] \.live-dot \{[^}]*border-radius:1px;[^}]*transform:rotate\(45deg\)/,
    "an unavailable live service changes the connection marker's shape, not only its colour");
  // Posts come from the API, never from browser storage. The one storage read is
  // the image Paint hands to the composer (#2298), taken once and then removed.
  assert.deepEqual((wiring.match(/.*localStorage.*/g) ?? []).map((line) => line.trim()),
    ["try { file = takePaintHandoff(globalThis.localStorage); } catch { /* blocked storage */ }"]);
  assert.match(page, /src="\/social-page\.js"/);
  // Compose inputs carry explicit labels + describedby wiring.
  assert.match(page, /<label for="post-author">/);
  // The post text is the one field a post cannot exist without, so its label
  // says so in the same parenthetical the other three fields use, and its hint —
  // the refusal an empty post actually meets — is named by the textarea itself.
  assert.match(page, /<label for="post-body">Your post <span class="label-optional label-required">\(required\)<\/span><\/label>/);
  assert.match(page, /aria-describedby="post-body-guide post-body-hint post-counter-label post-counter"/);
  // The budget, and nothing about what the browser will do to an empty field:
  // the hint used to narrate a refusal before the reader had typed anything. The
  // number is the textarea's own maxlength. It opened "Required." as well, which
  // is the label's own parenthetical said twice a line apart (#1826).
  assert.match(page, /id="post-body-hint">Up to 280 characters\.<\/span>/);
  assert.doesNotMatch(page, /id="post-body-hint">Required\./);
  assert.doesNotMatch(page, /your browser asks you to fill this in/);
  assert.doesNotMatch(page, /nothing is published\.<\/span>/);
  assert.match(page, /id="post-counter"[^>]*aria-live="polite"/);
  // The count ships empty and social.js removes the element outright while a
  // fetch is open: "Counting posts…" was a third description of the one wait the
  // status region and the connection line were already reporting.
  assert.match(page, /id="post-count"><\/span>/);
  // The feed ships one short retrieval status and nothing beside it. The
  // connection line ships wordless: authored, its promise stood directly above
  // "Loading the Social feed…", so the shipped frame made a promise about posts
  // nobody had seen and then said it had none yet. src/social.js writes the
  // sentence when it puts the line back on a rendered feed;
  // tests/live-connection-copy.test.js owns the three states it can be in.
  assert.match(page, /id="feed-status"><\/span>/);
  assert.doesNotMatch(page, /will appear here on their own/);
  // The shipped wait, once, and it is one sentence (#2506). The invitation it
  // used to end with belongs to the empty state, which the frame before
  // hydration has no way of knowing it is heading for.
  assert.equal((page.match(/Posts are loading\./g) ?? []).length, 1);
  assert.doesNotMatch(page, /id="feed-state"[^>]*>[^<]*Select /);
  assert.doesNotMatch(page, /id="feed-state"[^>]*>[^<]*Publish /);
  assert.doesNotMatch(page, /id="post-count"[^>]*>0 posts<\/span>/);
  // One announced region for a filter change, and it is the summary: the count
  // beside the heading says a thinner version of the same news, so announcing
  // both read every change out twice.
  assert.doesNotMatch(page, /id="post-count"[^>]*aria-live/);
  // Atomic, because the sentence is one claim and not a set of clauses to read
  // whichever of changed; and a focus target, because a successful Retry takes
  // the button the reader was standing on with it and this is the line that
  // says what came back (#2499). tabindex="-1" adds no tab stop.
  assert.match(page, /<p class="feed-summary" id="feed-summary" aria-live="polite" aria-atomic="true" tabindex="-1"><\/p>/);
  // The live region ships empty, not hidden and not counting: a `hidden` region
  // announces unreliably when its text arrives, and a zero before the first
  // fetch is a claim the page has not earned.
  assert.doesNotMatch(page, /id="feed-summary"[^>]*hidden/);
  assert.doesNotMatch(page, /id="feed-summary"[^>]*role="status"/);
  assert.doesNotMatch(page, /id="feed-summary"[^>]*>Showing/);
  assert.match(page, /required/);
  assert.match(page, /id="post-image"[^>]*type="file"[^>]*accept="image\/png,image\/jpeg,image\/gif,image\/webp"/);
  assert.match(page, /href="\/paint\/"/);
  assert.match(page, /id="compose-preview-image" alt=""/);
  // The preview failure is not in the page as served. It shipped in the markup
  // behind `hidden`, so a page nobody had uploaded anything to still carried a
  // sentence about a file that had failed to decode. The element stays — the
  // wiring fills it on the image's error event — and it ships empty.
  const previewFailure = "We couldn’t create an image preview. Select Remove image, then “Choose image from this device” to try again.";
  assert.ok(page.includes('<p id="compose-preview-error" hidden></p>'));
  assert.doesNotMatch(page, /create an image preview/);
  assert.doesNotMatch(page, /Confirm that the preview appears/);
  assert.ok(wiring.includes(`export const PREVIEW_FAILURE = "${previewFailure}";`));
  assert.ok(wiring.includes("fallback.textContent = PREVIEW_FAILURE;"));
  assert.ok(wiring.includes("setStatus(PREVIEW_FAILURE, true);"));
  assert.match(page, /id="post-image-alt"/);
  assert.match(page, /id="post-media-status" role="status" aria-live="polite"/);
  assert.match(page, /id="post-submit"[^>]*aria-describedby="post-consequence post-publish-blocker social-notice"/);
  assert.match(page, /id="social-notice" role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(wiring, /selectionGeneration/);
  assert.match(component, /Publishing…/);
  assert.match(wiring, /takePaintHandoff/);
  assert.match(wiring, /caption: post\.body/);

  // No innerHTML anywhere in the interactive layers (no user-generated HTML).
  assert.doesNotMatch(`${component}\n${wiring}`, /innerHTML/);
});

// The composer used to explain three things that had not happened: what the
// browser would do to an empty post, that an image preview had failed, and
// how to recover from that failure. All three shipped in the markup, so a
// first-time visitor read them before touching a control. What is pinned here is
// the page as a reader meets it on arrival.
test("the composer describes no failure that has not happened yet", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  // Read from the rendered body, not the source: `hidden` is no defence here —
  // this harness reads text straight through it, the way find-in-page and reader
  // mode do — so the text has to be absent, not concealed.
  const rendered = textOf(page.document.querySelector("body"));
  for (const gone of [
    "your browser asks you to fill this in",
    "nothing is published",
    "create an image preview",
    "Confirm that the preview appears",
  ]) {
    assert.ok(!rendered.includes(gone), `the page still says "${gone}" before anything has failed`);
  }

  // The element that says it when a preview does fail is still here, still
  // hidden, and still the one src/social-page.js writes to. Counted, never
  // compared against null.
  assert.equal(page.document.querySelectorAll("#compose-preview-error").length, 1);
  assert.equal(textOf(page.document.querySelector("#compose-preview-error")), "");

  // What the post hint says instead: the budget the counter beside it counts
  // down from, and only that — the label above it is where the field says it is
  // required.
  assert.equal(textOf(page.document.querySelector("#post-body-hint")), "Up to 280 characters.");
  assert.equal(page.document.querySelector("#post-body").getAttribute("maxlength"), "280");

  // One offer of Paint on the page, and it is the composer's. The hero carried a
  // second button with the same four words, and the feed's empty state a third.
  const paint = page.document.querySelectorAll("a")
    .filter((anchor) => textOf(anchor).startsWith("Create or open an image in Paint"));
  assert.equal(paint.length, 1, "Social offers Paint more than once again");
  assert.match(textOf(paint[0]), /\(opens in a new tab\)/);
});

// The control that opens the composer used to read "Write a post without an
// image" while the form it opens labels its image field "(optional)" — one page
// telling a reader both that a post cannot carry an image and that it may. The
// field label is the anchor term and is unchanged; the entry control names the
// act and stops there. The heading it reveals says the same words: it read
// "Create a Social post", so the panel named one act with two verbs, and the
// second one is the verb this page keeps for images. "Create" on Social means
// an image and nothing else.
//
// The approved name for the entry into this flow is "Write a post", on both the
// opener and heading. The submit button says something else (#2173): the name
// was on three strings for two different acts, so a reader pressed the opener,
// nothing published, and met near-identical words at the foot of the form with
// no way to tell re-opening from committing.
//
// Both halves used to lead on "Publish" — "Publish a post" and "Publish post" —
// which left one word naming two controls, only one of which publishes
// anything (#2389). The opener names the writing that comes first and "Publish"
// is now the submit's alone.
//
// That something else is "Publish post" (#2252). It read "Publish this post"
// while three other strings already called the same button "Publish post" —
// People's empty-state action, this form's image-description refusal, and the
// last of the Paint steps — so the one press had two names and the refusal
// named a control the page did not carry. One name for the act, and it stays
// distinct from the opener's. The arrow remains absent: every other arrow on
// this site decorates a route, and this button moves the reader nowhere.
//
// The same pass pins the destination for image posts: this site has no page
// called Profile, so "profile" survives on Social only as the People page's URL
// and the class that styles its nav item, never as a word a reader sees.
test("the opener and heading use Write a post, and the submit reads Publish post", async (t) => {
  const markup = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const entry = page.document.querySelector(".hero-actions")
    .querySelectorAll("#post-compose-open");
  assert.equal(entry.length, 1, "the hero offers exactly one route into the composer");
  assert.equal(textOf(entry[0]), "Write a post",
    "the control that opens the composer does not use the approved writing term");
  // A disclosure, told the way this site's other one is told: the button owns
  // the state, the panel it names is the composer, and it starts collapsed.
  assert.equal(entry[0].tagName, "BUTTON");
  assert.equal(entry[0].type, "button", "the trigger would submit something");
  assert.equal(entry[0].getAttribute("aria-expanded"), "false");
  assert.equal(entry[0].getAttribute("aria-controls"), "post-compose-panel");
  assert.equal(page.document.querySelector("#post-compose-panel").hidden, true);
  assert.equal(textOf(page.document.querySelector("#post-form-title")), "Write a post",
    "the composer heading does not match the control that opens it");
  // The one press that publishes, in the words every other string on the site
  // uses for it. It is the bare act and the opener is the flow, so the two
  // labels stay apart. "Create" survives on this page for images only, in the
  // first Paint step.
  assert.equal(textOf(page.document.querySelector("#post-submit")), "Publish post",
    "the submit control drifted from its own label, or grew an arrow back");
  const panelWords = textOf(page.document.querySelector("#post-compose-panel"))
    .replaceAll("Create or open an image in Paint", "");
  assert.doesNotMatch(panelWords, /\bcreate\b/i,
    "the composer names the post with a second verb again");
  // Counted, not compared against null: a surviving element sends assert.equal
  // through the whole parsed page instead of failing.
  assert.equal(page.document.querySelector(".form-panel").querySelectorAll(".eyebrow").length, 0,
    "the composer carries a third name above its first field again");
  const rendered = textOf(page.document.querySelector("body"));
  assert.doesNotMatch(rendered, /without an image/i,
    "a rendered string on Social says a post cannot carry an image");
  // Attributes too: a stale aria-label or title would go unread by the check
  // above. Rationale comments are prose about the copy, not the copy itself.
  assert.doesNotMatch(markup.replace(/<!--[\s\S]*?-->/g, ""), /without an image/i,
    "a stale label survives in an attribute or a hidden string");

  // The composer's own words, unchanged: the intro offers the image, the field
  // label is the term everything else defers to.
  const hint = textOf(page.document.querySelector("#post-form-hint"));
  assert.match(hint, /Add an image if you want one/);
  assert.equal(textOf(page.document.querySelector(".media-picker").querySelector("legend")), "Image (optional)");

  // The byline field is named after the concept every other surface reads it
  // as. It was labelled "Name (optional)" while its own hint, the feed filter
  // an inch below it, and People all said "display name" — one thing, two
  // words, within a single screen. Pinned so the term cannot drift back.
  const authorLabel = page.document.querySelectorAll("label")
    .filter((label) => label.getAttribute("for") === "post-author");
  assert.equal(authorLabel.length, 1, "the byline field carries exactly one visible label");
  assert.equal(textOf(authorLabel[0]), "Display name (optional)");
  assert.equal(page.document.querySelector("#post-author").getAttribute("aria-label"), null,
    "the accessible name comes from the visible label, not a second string beside it");

  // One name for the destination, and it is the one the nav, the footer, and
  // People's own heading use.
  assert.match(hint, /appears on People/, "the composer stops naming where an image post lands");
  assert.doesNotMatch(rendered, /profile/i, "Social names a page called Profile, which does not exist");
  const beyondTheUrl = markup.replace(/class="nav-profile"|href="\/profile\.html"/g, "");
  assert.doesNotMatch(beyondTheUrl.replace(/<!--[\s\S]*?-->/g, ""), /profile/i,
    "the word survives outside the People page's own URL and nav class");
});

// #2405: one rule, one telling. Social stated where a post with an image lands
// three times in three wordings — in the hero, at the image field, and under
// the display name — so a reader had to work out whether they were three rules
// or one, and the telling that matters at the moment of the act was the middle
// one. The image field's sentence is the survivor, because that is the control
// the rule depends on: choose an image and it applies, choose none and it does
// not.
test("where a post with an image lands is said once, at the field that attaches the image", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  mountComposerDisclosure(page.document);
  page.document.querySelector("#post-compose-open").click();

  const RULE = "appears on People, under the display name you publish it with";
  const rendered = textOf(page.document.querySelector("#main-content"));
  assert.equal(rendered.split(RULE).length - 1, 1,
    "the rule is told more than once, or the one telling of it is gone");
  assert.match(textOf(page.document.querySelector("#post-form-hint")), new RegExp(RULE),
    "the surviving telling is not the composer's, beside the image it is about");

  // And no paraphrase of it survives elsewhere on the page: a second wording is
  // the same defect as a second copy, and harder to notice.
  // The display-name hint explains the specific blank-name Guest grouping.
  assert.doesNotMatch(rendered.replace(AUTHOR_HINT, ""), /groups image posts/,
    "People's grouping is explained outside the display-name hint");
  assert.doesNotMatch(rendered, /published under one display name/,
    "the hero explains how an image post reaches People again");

  // The hero keeps one pointer to People, written as somewhere to go rather
  // than as a second account of what publishing does.
  const intro = textOf(page.document.querySelector(".social-feed-intro"));
  assert.equal(intro.split("People").length - 1, 1,
    "the intro names People more than once");
  assert.match(intro, /Select the display name on an image post to open People with that name’s image posts\./);
});

test("the composer calls its required 280-character text a post throughout", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const composer = page.document.querySelector("#post-compose-panel");
  assert.equal(textOf(composer.querySelector("#post-form-hint")),
    "Write your post. Add an image if you want one — a post with an image also appears on People, under the display name you publish it with.");
  // "Your post", not "Post": the page's other uses of the bare word name the
  // published thing — Publish post, Open post — and the label names the reader's
  // own draft (#1967). The noun is the same one everything else defers to.
  assert.equal(textOf(composer.querySelector('label[for="post-body"]')), "Your post (required)");
  assert.equal(textOf(composer.querySelector("#post-body-hint")), "Up to 280 characters.");
  // #1826: the field said it was required twice — once as the label's
  // parenthetical, once as the word the hint below it opened on. The
  // parenthetical is the survivor, because Image, Image description and Display
  // name all answer "must I fill this in?" in that same span. Counted across the
  // label and its hint together, so moving the word from one to the other still
  // fails here.
  const postField = composer.querySelector('label[for="post-body"]').parentNode;
  assert.equal(textOf(postField).toLowerCase().split("required").length - 1, 1,
    `the post field states that it is required more than once: ${textOf(postField)}`);
  assert.equal(textOf(composer.querySelector("#post-submit")), "Publish post");
  assert.equal(PUBLISH_FAILED_NOTE,
    "Your post, image, and image description are still in the composer, exactly as you left them.");
  // The two sentences the composer's notice can carry from createPost. They are
  // the "validation text" half of one name everywhere, and they never render
  // into the page, so the rendered sweep below cannot see them.
  for (const [refusal, message] of [
    [() => createPost({ body: "   " }), "A post cannot be blank."],
    [() => createPost({ body: "x".repeat(281) }), "A post must be 280 characters or fewer."],
  ]) {
    assert.throws(refusal, { name: "TypeError", message });
  }
  assert.doesNotMatch(textOf(composer), /\bcaption\b/i);
});

// The page never said who wrote the posts, so the bundled names read as other
// people's accounts. It says it once now, at the feed, in the two words the
// site already owns: "invented" for the bundled names, "display name" for what
// a post is published under. The intro used to carry it, four screens above the
// first card; a disclosure about the names on the cards belongs where the cards
// are, so this pins the sentence to the feed panel and pins the intro to not
// saying it a second time.
test("the feed says who wrote the posts, where the posts are", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const note = page.document.querySelector("#feed-source-note");
  assert.equal(page.document.querySelectorAll("#feed-source-note").length, 1,
    "the feed states who wrote the posts exactly once");
  assert.equal(textOf(note), DISPLAY_NAME_SENTENCE,
    "the feed stopped disclosing who wrote the posts");
  assertOtherNameCase(textOf(note), "the feed note");
  // One name for the set, and one word for what it is. The name is the marker
  // the cards print — EXAMPLE_POST_LABEL, the sibling of the "Example records"
  // badge the home page and Releases already carry (#2549, #2683) — quoted so
  // the reader is pointed at a thing on screen. "Invented" stays as what is
  // said about those posts, not as a second name. Every other word the site has
  // used for this concept is still refused: the whole point of the sentence is
  // that a reader meets one.
  assert.ok(textOf(page.document.querySelector(".social-feed-intro")).includes(`labeled “${EXAMPLE_POST_LABEL}”`),
    "the caveat no longer quotes the marker the cards carry");
  for (const rival of [/persona/i, /synthetic/i, /representative example/i, /\bsample/i, /\bseeded\b/i])
    assert.doesNotMatch(textOf(note), rival,
      "the bundled names must not be described a second way");
  assert.equal(textOf(page.document.querySelector(".social-feed-intro")).split(/\bexample\b/i).length - 1, 1,
    "the caveat names the set more than once");

  // In the feed panel itself, not in the hero and not in the composer. The
  // harness refuses descendant selectors, so the ancestry is walked.
  const panelOf = (node) => {
    for (let at = node.parentNode; at; at = at.parentNode)
      if (at.classList?.contains("list-panel")) return at;
    return undefined;
  };
  assert.ok(panelOf(note), "the sentence left the feed panel");
  assert.equal(panelOf(note).getAttribute("aria-labelledby"), "feed-title",
    "the panel it sits in is the one the feed heading names");

  // Prose, and only prose: a heading would claim a section, a live region would
  // announce a sentence that never changes, and a tab stop would put a fixed
  // fact in the keyboard path to the cards.
  assert.equal(note.getAttribute("aria-live"), null);
  assert.equal(note.getAttribute("role"), null);
  assert.equal(note.getAttribute("tabindex"), null);
  assert.equal(note.hasAttribute("hidden"), false);
  assert.ok(note.classList.contains("hint"),
    "the sentence uses the explanatory-prose class the panel already ships");

  // Said once on the page. The intro says where to go next and what the posts
  // above it are made of, and its last words stay the ones the permalink quotes.
  // The line above the intro says what a visitor does here in one sentence. The
  // intro is named rather than counted: since #2556 the hero also carries the
  // description of the "Ask about Shiplog" route.
  assert.equal(textOf(page.document.querySelector("#page-tagline")),
    "Read short posts about shipped work, and publish your own.");
  const intro = textOf(page.document.querySelector(".social-feed-intro"));
  assert.doesNotMatch(intro, /Display names|whoever published it/,
    "the intro says who wrote the posts a second time, four screens from a card");
  assert.match(intro, /Posts labeled “Example post” are invented to show how Social works; they use no customer or production data\. Their display names are invented\.$/,
    "the provenance sentence, with the demo-data claim inside it, must stay the intro's last words");
  // And it stops there (#2648). Who can read a published post is the composer's
  // sentence, stated at the press that makes one public; said here too it was a
  // warning four screens from the act, which is a warning a reader skims.
  assert.doesNotMatch(intro, /anyone can read a post you publish/,
    "the intro warns about publishing again, away from the control that publishes");
  // Name the opening and sharing controls, in the one sentence People and the
  // post page share (#3374): Copy link to this post is the name the loaded post
  // page prints on its button.
  // Not "in full": a Social card is never shortened, so the post page adds its
  // own page and a link to share, not more of the text.
  assert.match(intro, /Select Open post to see a post on its own page, then select Copy link to this post to share it\./,
    "the intro never says what Open post leads to");
  const mainText = textOf(page.document.querySelector("#main-content"));
  assert.equal(mainText.split("Copy link to this post").length - 1, 1,
    "Social gives more or fewer than one sharing instruction");

  // The eyebrow describes public posts; the provenance sentence distinguishes
  // invented posts from real visitor posts.
  const hero = textOf(page.document.querySelector(".hero-social"));
  assert.equal(textOf(page.document.querySelector(".hero-social").querySelector(".eyebrow")),
    "Social · public posts", "the page eyebrow must identify public posts");
  assert.doesNotMatch(hero, /\bdemo\b/i,
    "the hero must not classify visitor posts as demos");
  assert.equal(intro.split("no customer or production data").length - 1, 1,
    "the supporting introduction states the demo-data fact once");
  assert.doesNotMatch(intro, /demo feed/,
    "the intro must not classify the shared feed as a demo");
  // What the feed holds is said once on the page, and not here (#2648, #2688).
  // The hero's tagline says it, in the reading half of what a visitor does
  // here; this paragraph used to define the feed a second time one screen
  // under it. It now opens on the one thing the tagline does not say: which
  // neighbouring surface to open instead, and the link on the post that opens it
  // (#3186).
  assert.match(intro, /^Select the display name on an image post to open People with that name’s image posts\./,
    "the intro stopped opening on the surface a visitor confuses the feed with");
  assert.doesNotMatch(intro, /Social is a shared feed/,
    "the intro defines Social again, under a hero that already did");

  // Counted region by region, because the phrase belongs in exactly two places
  // on this page. In the body it is the heading block's and nothing else's: a
  // visitor who lands on Social cold reads it there and nowhere later (#2688),
  // so the feed summary, the feed note and the composer may not repeat it. In
  // the chrome it is the footer's destination list, which every page carries,
  // plus the footer's own follow-up topic line, which quotes the destination
  // row it sends the request about.
  const FEED_HOLDS = "short posts about shipped work";
  const times = (text) => text.split(FEED_HOLDS).length - 1;
  assert.equal(times(textOf(page.document.querySelector("#main-content"))), 1,
    "the page body says what the feed holds other than exactly once");
  assert.equal(times(textOf(page.document.querySelector("#page-tagline"))), 1,
    "the one place the body says what the feed holds is no longer the tagline");
  const directory = times(textOf(page.document.querySelector(".site-footer-demos")));
  assert.equal(directory, 1, "the footer's destination list stopped saying what Social holds");
  assert.equal(times(textOf(page.document.querySelector("#site-footer"))) - directory, 1,
    "Social says what the feed holds more than once outside the footer's destination list");
});

// The sentence is a claim about the feed's authors, not about a fetch, so it
// has to survive every state social.js swaps the list between. A disclosure
// that only renders once posts arrive is missing from the two states — an open
// fetch and an empty feed — where a reader has the most time to read it.
test("who wrote the posts survives loading, populated, empty, and no-match", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const sentence = DISPLAY_NAME_SENTENCE;
  const stillThere = (state) => {
    assert.equal(page.document.querySelectorAll("#feed-source-note").length, 1,
      `the sentence disappears in the ${state} state`);
    assert.equal(textOf(page.document.querySelector("#feed-source-note")), sentence,
      `the sentence is rewritten in the ${state} state`);
  };

  const posts = [
    { id: "ari", author: "Ari", body: "just shipped", createdAt: new Date(Date.now() - 60000).toISOString() },
  ];
  const feed = mountSocialFeed(page.document, { posts: [], state: "loading" });
  stillThere("loading");
  feed.setState("error");
  stillThere("error");
  feed.seed([]);
  stillThere("empty");
  feed.seed(posts);
  stillThere("populated");

  // Filter the one post out: the no-match branch replaces the list, and the
  // sentence is not in the part that gets replaced.
  const nameFilter = page.document.querySelector("#post-name-filter");
  const offered = nameFilter.options.map((option) => option.getAttribute("value"));
  assert.ok(offered.includes("Ari"), `Ari must be offered; the menu holds ${offered.join(", ")}`);
  const timeFilter = page.document.querySelector("#post-time-filter");
  timeFilter.value = "hour";
  nameFilter.value = "Ari";
  nameFilter.dispatchEvent({ type: "change", bubbles: true });
  stillThere("filtered");
});

// The intro's last sentence read as a promise about the whole page: a
// first-time visitor took "no customer or production data" to mean nothing
// here is real, including the post they were about to write, and then met the
// composer's warning that a published post cannot be deleted. Two true
// statements about two different sets of posts. The intro now says which set
// it means — the ones already in the feed, which the site invented — and hands
// the visitor's own post to the consequence at the Publish post button, which
// stays the one and only place that cost is stated.
// The demo-data claim now sits inside the provenance sentence, so it covers only
// the invented posts. Nothing checks what a visitor publishes, so the consequence
// asks them not to include that data instead of promising it is absent (#2296).
// It names that set by the marker its cards print rather than by position in the
// feed, so "which ones?" is answered on the card and not left to the reader
// (#2683) — which is also why the sentence no longer needs the word "here".
const PROVENANCE_SENTENCE = "Posts labeled “Example post” are invented to show how Social works; they use no customer or production data. Their display names are invented.";
const RETIRED_DATA_SENTENCE = "Posts use no customer or production data.";
const PUBLISH_INSTRUCTION = "Do not include customer or production data.";
// One sentence for the terms of publishing (#2648), in the bytes People's helper
// beside its grid already used (#2484), so the two pages state the same
// conditions in one wording. Both acts are still named apart (#2373): the
// publisher cannot take their own post down, and removal runs through Report
// post — said only the first, the composer contradicted the reporting
// explanation below the feed. What a report leads to stays that explanation's to
// state, once (#2471), so this names the control and stops.
// Two sentences since #2734, where there was one with a trailing clause: the
// terms themselves are PUBLISHED_POST_TERMS in src/social.js and the shared post
// page renders them too, and that page draws a Report post button on a loaded
// post and on none of its three other states — so the reporting clause could not
// travel with them and became its own sentence here.
const PUBLISH_TERMS = `${PUBLISHED_POST_TERMS} To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”. Any visitor can select Report post on a published post to ask the Wawalu team to review it.`;
const PUBLISH_CONSEQUENCE = PUBLISH_TERMS + " " + PUBLISH_INSTRUCTION;
// The four sentences this replaced. They stacked two facts a reader had to add
// up — public, and permanent — and then a third about reporting, and the first
// of them said who reads a display name in a second wording of the hint at the
// display name field.
const RETIRED_CONSEQUENCE = [
  "Anyone who visits Shiplog can read your post, its image, and the display name you publish it with.",
  "You cannot edit or delete your own post after you publish it",
  "Anyone can select Report post on a published post.",
  "Anyone can select Report post on it.",
];

test("the intro scopes the demo promise to the seeded posts, and the composer states the cost once", async (t) => {
  const { document, id } = await socialDisclosure(t);
  // Opened through the page's own control: the state a reader is in when they
  // are actually deciding whether to publish.
  id("post-compose-open").click();

  const intro = textOf(document.querySelector(".social-feed-intro"));
  assert.ok(intro.endsWith(PROVENANCE_SENTENCE),
    "the intro stopped saying which posts its demo promise covers, or stopped ending on it");
  assert.equal(intro.includes(RETIRED_DATA_SENTENCE), false,
    "the intro still promises that every post, a visitor's own included, carries no customer data");
  // The public-post eyebrow must not call real visitor posts demos.
  const hero = textOf(document.querySelector(".hero-social"));
  assert.doesNotMatch(hero, /\bdemo\b/i, "the hero must not call public posts demos");

  const main = textOf(document.querySelector("#main-content"));
  // Once each, on the whole page. Both sentences are the kind a later change
  // re-adds beside a card or in the composer "to be safe", and a promise made
  // twice in two wordings is what filed this.
  assert.equal(main.split("no customer or production data").length - 1, 1,
    "the demo-data phrase is stated more than once on Social");
  assert.equal(main.split(PROVENANCE_SENTENCE).length - 1, 1,
    "the sentence saying which posts are invented is not on the page exactly once");
  assert.equal(main.split(PUBLISH_CONSEQUENCE).length - 1, 1,
    "the publish consequence is not on the page exactly once");

  // And it is where the decision is made: in the composer, read before the
  // control that acts on it, and named by that control.
  const consequence = id("post-consequence");
  assert.equal(textOf(consequence), PUBLISH_CONSEQUENCE, "the publish consequence was rewritten");
  assert.equal(document.querySelectorAll(".publish-consequence").length, 1);
  assert.equal(foldedAway(consequence), false, "the consequence only renders inside something collapsed");
  const order = documentOrder(document);
  const submit = id("post-submit");
  assert.ok(order.indexOf(consequence) < order.indexOf(submit),
    "the consequence is read after the button it is about");
  assert.ok((submit.getAttribute("aria-describedby") ?? "").split(" ").includes("post-consequence"),
    "the publish control stopped naming the consequence");

  // No second wording of either idea anywhere else on the page. Checked against
  // the text with the consequence itself removed, so the sentence cannot vouch
  // for its own paraphrase.
  const elsewhere = main.split(PUBLISH_CONSEQUENCE).join(" ");
  for (const rival of [/cannot delete/i, /can’t delete/i, /delete it afterwards/i, /permanently/i, /public page/i, /anyone who visits/i, /cannot be edited or deleted/i]) {
    assert.doesNotMatch(elsewhere, rival,
      `Social states that a published post is public and permanent a second way (${rival})`);
  }
  // And the four sentences the one above replaced are gone from the page, not
  // moved somewhere quieter on it (#2648).
  for (const retired of RETIRED_CONSEQUENCE)
    assert.equal(main.includes(retired), false,
      `Social still carries a sentence merged into the terms of publishing: ${retired}`);
  assert.equal(main.includes("anyone can read a post you publish"), false,
    "the feed panel warns about publishing again, away from the control that publishes");
  // The intro says what a post is made of, and stops there: what publishing
  // costs belongs at the button, four screens down, not in a paragraph a reader
  // skims on the way to the feed.
  assert.doesNotMatch(intro, /delete|public|permanent/i,
    "the intro carries the publish consequence a second time");
});

// #2648: the two pages that talk about publishing state its terms in one
// wording. Social's composer says it at the press that publishes; People has no
// composer, so its helper beside the grid says it where it hands a reader to
// Social's. The two pages author their copy separately, so the bytes are what is
// compared — a paraphrase on either side is a reader reconciling two tellings of
// the same rule.
test("People and Social state the terms of publishing in the same bytes", async () => {
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const people = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");

  assert.equal(social.replace(/<[^>]+>/g, "").split(PUBLISH_CONSEQUENCE).length - 1, 1,
    "Social's composer does not carry the terms of publishing exactly once");
  assert.equal(people.split(PUBLISH_CONSEQUENCE).length - 1, 1,
    "People's helper no longer closes on the same terms, byte for byte");
  for (const retired of RETIRED_CONSEQUENCE) {
    assert.equal(social.includes(retired), false, `Social still authors a retired sentence: ${retired}`);
    assert.equal(people.includes(retired), false, `People still authors a retired sentence: ${retired}`);
  }
});

/* ------------------- the feed before the provenance (#1789) ------------------ */

// Document order, the same pre-order walk a browser reads the page in. The
// criterion is reading order and tab order, so this is asserted by position in
// the walk and never by a stylesheet, which the harness does not model anyway.
function documentOrder(document) {
  const order = [];
  const visit = (node) => {
    for (const child of node.children) {
      if (child.nodeType !== 1) continue;
      order.push(child);
      visit(child);
    }
  };
  visit(document);
  return order;
}

// Cards the feed actually drew. The loading skeleton carries .post-card too, so
// counting it would let an ordering assertion pass against a feed holding no
// posts at all.
const drawnCards = (document) =>
  [...document.querySelectorAll(".post-card")].filter((card) => !card.classList.contains("post-card-skeleton"));

// Is anything above this node a disclosure? The harness rejects descendant
// selectors, so the ancestry is walked. A live region inside a closed one is
// silent, and a sentence inside one is a sentence the reader has to ask for.
function insideDisclosure(node) {
  for (let at = node.parentNode; at; at = at.parentNode) if (at.tagName === "DETAILS") return true;
  return false;
}

// The reported defect: the display-name sentence opened the feed panel, above
// the filters, above the status region and above the first card, so the first
// screen of Social was provenance and the feed a reader came for was below it.
// The sentence is unchanged and still said once; it is read after the posts it
// explains now. It has to hold in every state the feed swaps between, because
// the states a reader waits longest in — an open fetch, a failed one, a feed
// the filters emptied — are exactly the ones where the ordering would rot
// unnoticed.
test("the status region and the posts are read before the demo disclaimer, in every feed state", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const { document } = page;

  const invariant = (state, { cards = 0, status = null } = {}) => {
    const order = documentOrder(document);
    const at = (node) => order.indexOf(node);
    const note = document.querySelector("#feed-source-note");
    const region = document.querySelector("#feed-state");
    const list = document.querySelector("#post-feed");

    // Said once, in the bytes it has always had.
    assert.equal(document.querySelectorAll("#feed-source-note").length, 1,
      `${state}: the page does not state the display-name caveat exactly once`);
    assert.equal(textOf(note), DISPLAY_NAME_SENTENCE, `${state}: the caveat was rewritten`);

    // The ordering criterion itself.
    assert.ok(at(region) < at(note), `${state}: the feed status is read after the caveat`);
    assert.ok(at(list) < at(note), `${state}: the posts list is read after the caveat`);
    assert.ok(at(document.querySelector(".social-toolbar")) < at(list),
      `${state}: the filters no longer sit above the posts they narrow`);

    // The live region did not move: same element, same id, same announcement
    // contract, and nothing foldable above it.
    assert.equal(region.getAttribute("role"), "status", `${state}: the status region stopped being a status`);
    assert.equal(region.getAttribute("aria-live"), "polite", `${state}: the status region stopped announcing`);
    assert.equal(insideDisclosure(region), false, `${state}: the status announces from inside a disclosure`);
    // And neither did the caveat go behind one: it is read without being asked
    // for, by a keyboard and by a screen reader alike.
    assert.equal(insideDisclosure(note), false, `${state}: the caveat has to be opened before it can be read`);
    assert.equal(note.getAttribute("tabindex"), null, `${state}: the caveat grew a tab stop`);
    assert.equal(note.hasAttribute("hidden"), false, `${state}: the caveat ships hidden`);

    // The state's own words, in the region that has always carried them.
    if (status !== null) assert.match(textOf(region), status, `${state}: the always-visible region lost its status`);

    const drawn = drawnCards(document);
    assert.equal(drawn.length, cards, `${state}: the feed drew ${drawn.length} cards rather than ${cards}`);
    if (cards > 0) assert.ok(at(drawn[0]) < at(note), `${state}: the first post card is read after the caveat`);
  };

  const feed = mountSocialFeed(document, { posts: [], state: "loading" });
  invariant("loading", { status: /^Posts are loading\.$/ });

  feed.setState("error");
  invariant("error", { status: /Social posts could not be loaded\./ });

  feed.seed([]);
  invariant("empty", { status: /No posts on Social yet\./ });

  // Three days old, so the time filter below can genuinely empty the feed.
  feed.seed([
    { id: "ari", author: "Ari", body: "just shipped", createdAt: new Date(Date.now() - 3 * 86400000).toISOString() },
  ]);
  invariant("populated", { cards: 1 });

  // Filter the one post out: the no-match branch replaces the list, and the
  // caveat is below the part that gets replaced.
  const nameFilter = document.querySelector("#post-name-filter");
  nameFilter.value = "Ari";
  document.querySelector("#post-time-filter").value = "hour";
  nameFilter.dispatchEvent({ type: "change", bubbles: true });
  invariant("filtered-empty", { status: /No posts by Ari from the past hour\./ });
});

// The other half of the same complaint: not just that the caveat is late, but
// that the panel's *first* words are the feed's own. They used to be a caveat
// about who owns a display name, which is the least useful thing a list region
// can open on. The first text a reader meets inside the panel is the heading
// social.js writes the count into — the bare noun while a fetch is open,
// because a count is a claim the page cannot make yet, and the number once it
// can. Source order, not a stylesheet: the harness models no layout, and the
// criterion is what a screen reader reads first anyway.
test("the Posts panel opens on the feed's own heading, not on the display-name caveat", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const { document } = page;
  const panel = document.querySelector(".list-panel");

  const opensOn = (state, expected) => {
    const text = textOf(panel);
    assert.ok(text.startsWith(expected),
      `${state}: the panel opens on "${text.slice(0, 60)}…" rather than "${expected}"`);
    // And the caveat is somewhere below, said once on the whole page.
    assert.equal(document.querySelectorAll("#feed-source-note").length, 1,
      `${state}: the display-name caveat is not on the page exactly once`);
    assert.equal(text.split(DISPLAY_NAME_SENTENCE).length - 1, 1,
      `${state}: the panel renders the display-name caveat more than once`);
    assert.ok(text.indexOf(DISPLAY_NAME_SENTENCE) > text.indexOf(expected),
      `${state}: the caveat is back above the panel's own heading`);
  };

  // The frame before any script runs: the heading is authored into the markup.
  opensOn("first paint", DEFAULT_FEED_HEADING);

  const feed = mountSocialFeed(document, { posts: [], state: "loading" });
  opensOn("loading", DEFAULT_FEED_HEADING);
  feed.setState("error");
  opensOn("error", DEFAULT_FEED_HEADING);
  feed.seed([]);
  opensOn("empty", feedHeading({ shown: 0 }));
  feed.seed([
    { id: "ari", author: "Ari", body: "just shipped", createdAt: new Date(Date.now() - 60000).toISOString() },
  ]);
  opensOn("populated", feedHeading({ shown: 1 }));
});

// All three pages that show a published post used to end on "Posts use no
// customer or production data.", a promise about every post, a visitor's own
// included, that nothing on Shiplog enforces. Each now makes the claim once,
// inside the sentence naming the invented posts, in that page's own noun and
// point of view.
test("Social, People, and a post permalink claim no customer data only for the invented posts", async (t) => {
  const scoped = {
    "social.html": PROVENANCE_SENTENCE,
    // All three say it in Social's bytes since #2734. Each used to close this
    // sentence with its own wording of who can read a published post — People's
    // "an image post you publish", the permalink's "a post a visitor publishes"
    // — which is one fact in three voices. That fact is PUBLISHED_POST_REACH
    // now, said once per page in one wording, and what is left here is the
    // provenance claim alone.
    "profile.html": PROVENANCE_SENTENCE,
    "post.html": PROVENANCE_SENTENCE,
  };
  for (const [file, sentence] of Object.entries(scoped)) {
    const page = await loadPage(new URL(`../src/${file}`, import.meta.url), {});
    t.after(() => page.restore());
    const rendered = textOf(page.document.querySelector("#main-content"));
    assert.equal(rendered.includes(RETIRED_DATA_SENTENCE), false,
      `${file} still says every post carries no customer or production data`);
    assert.equal(rendered.split(sentence).length - 1, 1,
      `${file} does not scope the demo-data claim to the invented posts exactly once`);
    assert.equal(rendered.split("no customer or production data").length - 1, 1,
      `${file} makes the demo-data claim somewhere else too`);
  }
});

// The same claims once Social's own module has loaded and painted a post a
// visitor published. The intro is authored markup, so the wait is on a painted
// card rather than on its text.
test("once Social has loaded a visitor's post, only the invented posts carry the demo-data claim", async (t) => {
  const { document, id } = await bootSocial(t, {
    routes: {
      // `source` or the row is dropped and the feed lands in its empty state.
      "/api/social-posts?limit=100": {
        posts: [{
          id: "visitor-2296", author: "Mina", content: "Shipped the export.",
          timestamp: "2026-09-10T09:00:00.000Z", source: "shiplog-web",
        }],
      },
    },
  });
  await waitFor(() => [...document.querySelectorAll(".post-card")]
    .filter((card) => !card.classList.contains("post-card-skeleton")).length === 1, "the visitor's post painted");
  id("post-compose-open").click();

  const main = textOf(document.querySelector("#main-content"));
  assert.equal(main.includes(RETIRED_DATA_SENTENCE), false,
    "the loaded page still says every post carries no customer or production data");
  assert.equal(main.split(PROVENANCE_SENTENCE).length - 1, 1,
    "the loaded page does not scope the demo-data claim to the invented posts exactly once");
  assert.equal(main.split("no customer or production data").length - 1, 1,
    "the loaded page makes the demo-data claim outside the provenance sentence");
  // The instruction is part of the consequence at Publish post, and nowhere else.
  assert.equal(textOf(id("post-consequence")), PUBLISH_CONSEQUENCE);
  assert.equal(main.split(PUBLISH_INSTRUCTION).length - 1, 1,
    "the loaded page gives the instruction somewhere other than the composer");
});

// What a display name is used to be explained three ways in three places: the
// feed list said where the names came from, the composer said nobody owns one,
// and People repeated the composer. Each dropped a fact the others carried, so a
// visitor learned the concept and then met a different version of it on the next
// screen. One sentence carries both facts now, and it is the same bytes on both
// pages — compared as rendered text, because that is what a reader receives.
test("Social and People define a display name once, in the same words", async (t) => {
  const rendered = [];
  for (const file of ["social.html", "profile.html"]) {
    const page = await loadPage(new URL(`../src/${file}`, import.meta.url), {});
    t.after(() => page.restore());
    const text = textOf(page.document.querySelector("#main-content"));
    assert.equal(text.split(DISPLAY_NAME_SENTENCE).length - 1, 1,
      `${file} renders the display-name definition ${text.split(DISPLAY_NAME_SENTENCE).length - 1} times, not once`);
    // No earlier wording of the same idea survives beside it. The composer's
    // publish consequence is the one other place "display name" appears with a
    // claim attached, and it claims something else entirely.
    assert.doesNotMatch(text, /not a signed-in user/,
      `${file} still explains a display name a second way`);
    assert.equal(text.includes(RETIRED_FEED_VARIANT), false,
      `${file} still carries the retired feed-list wording`);
    // Both halves, not one: this is the whole point of merging the three.
    assertOtherNameCase(text, file);
    assert.equal(text.split('labeled “Example post”').length - 1, 1);
    assert.equal(text.split(PROVENANCE_SENTENCE).length - 1, 1);
    assert.match(text, /Nobody owns or verifies a display name/, `${file} dropped that nobody owns a name`);
    rendered.push(text.match(/On any other post,[^]*?anyone can publish under any name\./)?.[0]);
  }
  assert.equal(new Set(rendered).size, 1,
    `Social and People drifted apart: ${rendered.join(" / ")}`);
  assert.equal(rendered[0], DISPLAY_NAME_SENTENCE);

  // The composer's publish consequence is out of this change and unchanged.
  const social = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => social.restore());
  assert.equal(textOf(social.document.querySelector("#post-consequence")), PUBLISH_CONSEQUENCE);
});

// The notice a reader meets under a real, permanent post once social.js has
// painted it (#2348): both cases, and no "demo". The note is authored markup,
// so the wait is on a painted card rather than on the note's own text.
test("once Social has painted a visitor's post, the display-name notice tells both cases apart", async (t) => {
  const { document } = await bootSocial(t, {
    routes: {
      "/api/social-posts?limit=100": {
        posts: [{
          id: "visitor-2348", author: "Mina", content: "Shipped the export.",
          timestamp: "2026-09-12T09:00:00.000Z", source: "shiplog-web",
        }],
      },
    },
  });
  await waitFor(() => [...document.querySelectorAll(".post-card")]
    .filter((card) => !card.classList.contains("post-card-skeleton")).length === 1, "the visitor's post painted");
  const note = textOf(document.querySelector("#feed-source-note"));
  assert.equal(note, DISPLAY_NAME_SENTENCE);
  assertOtherNameCase(note, "the painted feed note");
  const guidance = textOf(document.querySelector(".social-feed-intro").parentNode);
  assert.equal(guidance.split('labeled “Example post”').length - 1, 1);
  assert.equal(guidance.split(PROVENANCE_SENTENCE).length - 1, 1);
  assert.equal(guidance.split(DISPLAY_NAME_SENTENCE).length - 1, 1);
  assert.equal(document.querySelector("#feed-source-note").tagName, "SPAN");
});

// The opened composer pins one sentence beneath the display name field: what
// publishes to Social and cannot change. Where an image post lands is the image
// field's sentence, said there and nowhere else (#2405).
test("the display name field explains where the name appears and that it cannot change", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  // The composer ships collapsed now, so this asks the question about the state
  // a reader is actually in when they read the field: opened through the page's
  // own control, not by clearing `hidden` behind its back.
  mountComposerDisclosure(page.document);
  page.document.querySelector("#post-compose-open").click();

  const hints = page.document.querySelectorAll("#post-author-hint");
  assert.equal(hints.length, 1, "the display name field carries exactly one hint");

  // Attached to the field itself, not floated somewhere in the page: same field
  // group as the input, and named by the input's own aria-describedby.
  const input = page.document.querySelector("#post-author");
  assert.ok(hints[0].parentNode === input.parentNode,
    "the hint left the display name field's own group");
  assert.deepEqual((input.getAttribute("aria-describedby") ?? "").split(" "),
    ["post-author-hint"],
    "the input names a second hint beside its own");
  assert.equal(page.document.querySelectorAll("#post-author-identity").length, 0,
    "the People hint is back beside the display name field, in a third wording");

  const text = textOf(hints[0]);
  assert.equal(text, AUTHOR_HINT);
  // Every place the name appears, and what the shared "Guest" means on People
  // (#3080): a blank field joins everyone else who left it blank. Never
  // "published as", which People's authored copy forbids.
  for (const part of ["post's own page", "People", "Guest", "published under", "display name"])
    assert.ok(text.includes(part), `the hint no longer says "${part}"`);
  assert.doesNotMatch(text, /published as/i);
  // Three since #3323: counted by full stops; semicolons join related facts.
  assert.ok(text.split(".").filter((s) => s.trim()).length <= 3, "the hint runs past three sentences");
  assert.equal(textOf(page.document.querySelector("#main-content")).includes("People groups image posts from different publishers"), false,
    "the retired Guest-grouping sentence still renders on Social");
  // What a display name is not is the feed note's sentence, said once on the
  // page. Repeating it here would put the definition in two wordings again, and
  // the second copy would sit behind a panel a reader has to open.
  assert.doesNotMatch(text, /not a signed-in user|owns or verifies|are invented|whoever published it/,
    "the field states the display-name definition a second time");

  // Help text, not a control: the composer gains no tab stop and no widget.
  assert.equal(hints[0].querySelectorAll("a,button,input,select,textarea,summary").length, 0,
    "the help text grew something focusable");
  assert.equal(hints[0].getAttribute("tabindex"), null);
  // Nothing collapses or hides it: the harness models no layout and reads
  // straight through a closed details element, so walk the ancestors instead.
  const folded = [];
  for (let node = hints[0]; node; node = node.parentNode) {
    if (node.tagName === "DETAILS" || node.getAttribute?.("hidden") !== null) folded.push(node.tagName);
  }
  assert.deepEqual(folded, [], "the help text sits inside something hidden or collapsed");

  // This hint is where the display name's own rules are read: what it appears
  // beside, what it falls back to, and that this post keeps it. The consequence
  // at the Publish button states the terms of publishing and no longer names the
  // display name a second time (#2648) — a published post is public, and what
  // the name rides along with is this sentence's to say.
  assert.match(textOf(page.document.querySelector("#post-consequence")),
    /^A published post is public and cannot be edited or deleted by the person who published it\. To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”\. Any visitor can select Report post on a published post to ask the Wawalu team to review it\./);
  assert.doesNotMatch(textOf(page.document.querySelector("#post-consequence")), /display name/,
    "the consequence names the display name again, in a second wording of this field's hint");
  assert.equal(page.document.querySelectorAll(".publish-consequence").length, 1);
});

// Every toolbar control says what it sorts or narrows, in the site's own words:
// "Display name" is the term the composer and People already use for the name a
// post carries, and the feed's order is stated rather than left as a bare value.
// The word "agent" is a role name this product never shows on a post, so on this
// page it survives only as the name of the Agent observatory destination.
test("the feed toolbar names what each control filters, in the site's own terms", async (t) => {
  const markup = await readFile(new URL("../src/social.html", import.meta.url), "utf8");

  assert.doesNotMatch(markup, /All agents/, "the poster filter never offers a menu of \"agents\"");
  assert.match(markup, /<label for="post-name-filter">Filter posts by display name<\/label>/,
    "the poster filter reuses the composer's and People's term for a byline");
  assert.match(markup, /<option value="all">All display names<\/option>/,
    "the all-values option names the thing the menu holds, in the label's own term");
  assert.doesNotMatch(markup.replace(/<!--[\s\S]*?-->/g, ""), /Post order: newest first/,
    "the ordering eyebrow survives above a summary sentence that already ends \"newest first\"");
  // "Show posts" named no field — it read as the button beside it rather than
  // as the label above a menu. The label is the fact the menu narrows on.
  assert.match(markup, /<label for="post-time-filter">Published<\/label>/,
    "the time menu is labelled by what it filters on");
  assert.doesNotMatch(markup.replace(/<!--[\s\S]*?-->/g, ""), /Show posts/,
    "the label that read like a button survives somewhere on the page");
  assert.match(markup, /<option value="hour">From the past hour<\/option>/,
    "each option states what it includes, so the closed menu is already readable");
  // The all-values option is the one option here that is never read into a
  // sentence, so it is written as a menu entry that answers the label:
  // Published, any time. "From any time" opened like a start date — "from" and
  // an unbounded point — which is not what choosing it does.
  assert.match(markup, /<option value="all">Any time<\/option>/,
    "the all-values option does not answer the label it sits under");
  assert.doesNotMatch(markup.replace(/<!--[\s\S]*?-->/g, ""), /From any time/,
    "the all-values option still opens like a start date");
  assert.equal(markup.match(/<option value="all">/g).length, 2,
    "the relabelling changed which value means \"no filter\"");
  // The button carries no description paragraph: the one it had opened by
  // restating its own label. What the filters are doing to the feed is the
  // summary sentence's job (asserted on a booted page below).
  assert.doesNotMatch(markup, /post-filter-clear-hint/,
    "the button's label is not restated as a sentence beside it");
  assert.match(markup, /<button class="clear-filters social-clear" id="post-filter-clear" type="button">Clear filters<\/button>/,
    "Clear filters is the whole control: a label a reader has already read needs no gloss");

  // Only the Agent observatory destination may still carry the word — and the
  // repository address the shared About block links since #2152, where "agent"
  // is part of a repository name and not a word anyone reads: the link itself
  // says "Open the public repository this site is built from".
  const beyondNav = markup.replace(/Agent observatory/g, "").replace(/href="\/agents\.html"/g, "")
    .replace(/href="https:\/\/github\.com\/AndrewLikesTea\/wawalu-agent-lab"/g, "");
  assert.equal(beyondNav.match(/agent/gi), null, "no other copy on Social calls anyone an agent");

  // The default option is rebuilt by the feed itself, so it has to agree.
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  mountSocialFeed(page.document, { posts: sample, state: "ready" });
  const options = page.document.querySelector("#post-name-filter").options;
  assert.equal(textOf(options[0]), "All display names");
  assert.equal(options[0].getAttribute("value"), "all", "the filter's values are untouched by the relabelling");
  assert.equal(options.filter((option) => /agent/i.test(textOf(option))).length, 0);

  // Both menus, and only these two, carry a visible label tied to their own
  // control — so neither reads as the button they sit beside.
  const labels = page.document.querySelector(".social-toolbar").querySelectorAll("label");
  assert.deepEqual(labels.map((label) => textOf(label)), ["Filter posts by display name", "Published"]);
  assert.deepEqual(labels.map((label) => label.getAttribute("for")), ["post-name-filter", "post-time-filter"]);
  // One term for when a post went out (#2810): cards, People and the post page
  // say "published", so the time filter says it too, and "posting time" and
  // "publication time" (#2993) are gone.
  assert.match(textOf(labels[1]), /Published/);
  assert.doesNotMatch(textOf(page.document.body), /(posting|publication)[ -]time/i,
    "the rendered page still calls the time filter's subject \"posting time\" or \"publication time\"");
  const timeOptions = page.document.querySelector("#post-time-filter").options;
  assert.deepEqual(timeOptions.map((option) => option.getAttribute("value")), ["all", "hour", "day", "week"],
    "the rewording changed the time filter's values");
});

// The one sentence a settled feed owes a first-time visitor: how many posts,
// which filters produced them, and what order they are in. The order clause is
// part of it, because it is the page's only statement of the order now.
test("feedSummarySentence composes only the filters that are set, with correct plurals", () => {
  assert.equal(feedSummarySentence({ shown: 12 }), "Showing 12 posts, newest first.");
  assert.equal(feedSummarySentence({ shown: 1 }), "Showing 1 post, newest first.");
  // An unfiltered feed with nothing in it is the never-posted state, which the
  // empty panel already says more usefully than a sentence counting to zero.
  assert.equal(feedSummarySentence({ shown: 0 }), "");

  // A narrowed feed says what it was narrowed from. Without the denominator,
  // "Showing 2 posts" says nothing to a reader who cannot see the menus above
  // it. The filter reads "by Ari" — People's words for the same fact — and the
  // time clause is the menu's own option text.
  assert.equal(feedSummarySentence({ shown: 3, total: 12, range: "from the past 24 hours", author: "Ari" }),
    "Showing 3 of 12 posts by Ari from the past 24 hours, newest first.");
  assert.equal(feedSummarySentence({ shown: 1, total: 4, range: "from the past hour" }),
    "Showing 1 of 4 posts from the past hour, newest first.");
  assert.equal(feedSummarySentence({ shown: 2, total: 5, author: "Mina" }),
    "Showing 2 of 5 posts by Mina, newest first.");
  // The plural follows the total, which is the noun being counted out of.
  assert.equal(feedSummarySentence({ shown: 1, total: 1, author: "Mina" }),
    "Showing 1 of 1 post by Mina, newest first.");

  // A filtered zero orders nothing and counts nothing, so this sentence says
  // nothing: the no-match panel is the region that states the dead end, and it
  // is the one holding the control that undoes it. Composing the panel's two
  // sentences here as well put them on the page twice and announced them from
  // two polite regions — the defect this sentence exists to prevent, in its own
  // voice.
  assert.equal(feedSummarySentence({ shown: 0, total: 9, range: "from the past hour", author: "Ari" }), "");
  assert.equal(feedSummarySentence({ shown: 0, total: 9, author: "Ari" }), "");
  assert.equal(feedSummarySentence({ shown: 0, total: 1, range: "from the past hour" }), "");
});

// The filtered dead end used to render the never-posted panel, which told a
// reader the feed was empty while it was in fact full and their own two menus
// were hiding it. These two lines are the opposite claim, and they are checked
// against the never-posted copy so the two can never read as the same screen.
test("the no-match copy names the filters and cannot be confused with the never-posted state", () => {
  // Plain sentences. "No posts match these filters: Ari · from the past hour."
  // made a reader parse a labelled list before they could read the news.
  assert.equal(noMatchMessage({ author: "Ari", range: "from the past 24 hours" }),
    "No posts by Ari from the past 24 hours.");
  assert.equal(noMatchMessage({ author: "Ari" }), "No posts by Ari.");
  assert.equal(noMatchMessage({ range: "from the past hour" }), "No posts from the past hour.");

  // The way out names the control by the exact words printed on it, so a reader
  // can go looking for the thing they were just told to press.
  assert.equal(noMatchGuidance(12), "The current filters produced zero matches. Select Clear filters to see all 12 posts.");
  assert.equal(noMatchGuidance(1), "The current filters produced zero matches. Select Clear filters to see all 1 post.");
  assert.match(noMatchGuidance(4), new RegExp(`Select ${CLEAR_FILTERS_LABEL} `));

  for (const text of [noMatchMessage({ author: "Ari" }), noMatchGuidance(3)]) {
    assert.doesNotMatch(text, /No posts on Social yet/);
    assert.doesNotMatch(text, /create an image in Paint/);
  }
  assert.equal(CLEAR_FILTERS_LABEL, "Clear filters");
});

// The heading said "All posts" whatever the filters held, so a feed narrowed to
// one display name still announced itself as every post on Social. It names what
// is on screen now, in the same words the two menus and the sentence below use.
test("feedHeading names the set on screen and counts it, in the menus' own words", () => {
  // No count before a fetch has answered, and no "All" claim beside a sentence
  // that already says how many of how many posts are showing.
  assert.equal(DEFAULT_FEED_HEADING, "Social feed");

  assert.equal(feedHeading({ shown: 12 }), "Social feed: 12 posts");
  assert.equal(feedHeading({ shown: 1 }), "Social feed: 1 post");
  // An answered, unfiltered, empty feed. Same two words the empty panel opens
  // with ("No posts on Social yet."), so the heading cannot contradict it.
  assert.equal(feedHeading({ shown: 0 }), "Social feed: No posts");

  assert.equal(feedHeading({ shown: 2, author: "Ari" }), "Social feed: 2 posts by Ari");
  assert.equal(feedHeading({ shown: 1, range: "from the past hour" }), "Social feed: 1 post from the past hour");
  assert.equal(feedHeading({ shown: 3, range: "from the past 24 hours", author: "Ari" }),
    "Social feed: 3 posts by Ari from the past 24 hours");
  assert.equal(feedHeading({ shown: 0, range: "from the past 7 days", author: "Mina" }),
    "Social feed: No posts by Mina from the past 7 days");

  // A heading, not a second copy of the sentence below it, and no arrow glyphs.
  for (const shown of [0, 1, 5]) {
    const text = feedHeading({ shown, range: "from the past hour", author: "Ari" });
    assert.doesNotMatch(text, /^Showing|\.$/, "the heading reads as a sentence");
    assert.doesNotMatch(text, /[→↗·—]/, "the heading carries a glyph");
  }
});

// The heading is the accessible name of the whole feed panel, so a stale one is
// also what a screen reader announces on entering the region. Its count and the
// cards below it are counted together here, so a heading that drifts from the
// list fails.
test("the feed heading tracks the filters and the cards actually rendered", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000).toISOString();
  const posts = [
    { id: "ari-recent", author: "Ari", body: "just shipped", createdAt: minutesAgo(5) },
    { id: "ari-older", author: "Ari", body: "earlier today", createdAt: minutesAgo(60 * 5) },
    { id: "mina-older", author: "Mina", body: "last week", createdAt: minutesAgo(60 * 24 * 3) },
  ];
  mountSocialFeed(page.document, { posts, state: "ready" });

  const heading = page.document.querySelector("#feed-title");
  const nameFilter = page.document.querySelector("#post-name-filter");
  const timeFilter = page.document.querySelector("#post-time-filter");
  const shown = () => page.document.querySelectorAll(".post-card").length;
  // The harness's select accepts any value; a real one refuses an unlisted
  // option, so every value driven here is checked against what is rendered.
  const choose = (control, value) => {
    const offered = control.options.map((option) => option.getAttribute("value"));
    assert.ok(offered.includes(value), `${value} must be offered; the menu holds ${offered.join(", ")}`);
    control.value = value;
    control.dispatchEvent({ type: "change", bubbles: true });
  };

  assert.equal(textOf(heading), "Social feed: 3 posts");
  assert.equal(shown(), 3);

  choose(nameFilter, "Ari");
  assert.equal(textOf(heading), "Social feed: 2 posts by Ari");
  assert.equal(shown(), 2, "the heading's count is the number of cards rendered");

  choose(nameFilter, "all");
  choose(timeFilter, "hour");
  assert.equal(textOf(heading), "Social feed: 1 post from the past hour");
  assert.equal(shown(), 1);

  choose(nameFilter, "Ari");
  assert.equal(textOf(heading), "Social feed: 1 post by Ari from the past hour",
    "both filters are named, and the pair carries one count");
  assert.equal(shown(), 1);

  choose(nameFilter, "Mina");
  assert.equal(textOf(heading), "Social feed: No posts by Mina from the past hour");
  assert.equal(shown(), 0);
  assert.doesNotMatch(textOf(heading), /No posts on Social yet/,
    "the heading takes over the never-posted empty state's words");

  page.document.querySelector("#post-filter-clear").click();
  assert.equal(textOf(heading), "Social feed: 3 posts", "Clear filters restores the unfiltered heading and count");
  assert.equal(shown(), 3);

  // Still the panel's accessible name, and still out in the open: a heading
  // folded away or renamed would take the region's name with it.
  const panel = page.document.querySelector(".list-panel");
  assert.equal(panel.getAttribute("aria-labelledby"), "feed-title");
  assert.equal(heading.hasAttribute("hidden"), false);
  // The summary below the filters is the one announced region here; a second
  // live region on the heading, or on the count beside it, would read the same
  // news twice.
  assert.equal(heading.getAttribute("aria-live"), null);
  assert.equal(page.document.querySelector("#post-count").getAttribute("aria-live"), null);
  assert.equal(page.document.querySelector("#feed-summary").getAttribute("aria-live"), "polite");
});

test("the feed heading makes no claim about the feed before a fetch has answered", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const heading = page.document.querySelector("#feed-title");
  const feed = mountSocialFeed(page.document, { posts: [], state: "loading" });

  assert.equal(textOf(heading), "Social feed", "an open fetch is not a count of zero");
  feed.setState("error");
  assert.equal(textOf(heading), "Social feed", "a failed fetch is not a count of zero");

  feed.seed([]);
  assert.equal(textOf(heading), "Social feed: No posts", "an answered fetch with nothing in it is a real zero");
  assert.match(textOf(page.document.querySelector(".empty-state")), /No posts on Social yet\./);
});

// The sentence directly above the cards answers "what am I looking at" without
// a tour. Its count comes from the same array the cards are rendered from, so
// the two cannot disagree; this test pins that by counting both.
test("the summary sentence stays true as the filters change", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000).toISOString();
  const posts = [
    { id: "ari-recent", author: "Ari", body: "just shipped", createdAt: minutesAgo(5) },
    { id: "ari-older", author: "Ari", body: "earlier today", createdAt: minutesAgo(60 * 5) },
    { id: "mina-older", author: "Mina", body: "last week", createdAt: minutesAgo(60 * 24 * 3) },
  ];
  mountSocialFeed(page.document, { posts, state: "ready" });

  const summary = page.document.querySelector("#feed-summary");
  const nameFilter = page.document.querySelector("#post-name-filter");
  const timeFilter = page.document.querySelector("#post-time-filter");
  const shown = () => page.document.querySelectorAll(".post-card").length;
  // The harness's select accepts any value; a real one refuses an unlisted
  // option, so every value driven here is checked against what is rendered.
  const choose = (control, value) => {
    const offered = control.options.map((option) => option.getAttribute("value"));
    assert.ok(offered.includes(value), `${value} must be offered; the menu holds ${offered.join(", ")}`);
    control.value = value;
    control.dispatchEvent({ type: "change", bubbles: true });
  };

  // Every post in this fixture is seeded sample content — none carries the
  // `shiplog-web` source a visitor's post gets — so the sentence names all three
  // as examples alongside the count and the order (#2597).
  assert.equal(textOf(summary), "Showing 3 posts, all example posts, newest first.");
  assert.equal(shown(), 3);
  // The sentence is the announced region, and it is in normal flow rather than
  // folded away or hidden — a live region a reader cannot see is one they are
  // told about but cannot check.
  assert.equal(summary.getAttribute("aria-live"), "polite");
  assert.equal(summary.hasAttribute("hidden"), false);
  assert.equal(summary.getAttribute("role"), null, "a role=status on the same text announces it twice");
  assert.equal(summary.querySelectorAll("[aria-live]").length, 0, "a nested live region announces twice");

  choose(nameFilter, "Ari");
  assert.equal(textOf(summary), "Showing 2 of 3 posts by Ari, all example posts, newest first.");
  assert.equal(shown(), 2, "the stated count is the number of cards rendered");

  choose(timeFilter, "hour");
  assert.equal(textOf(summary), "Showing 1 of 3 posts by Ari from the past hour, an example post, newest first.");
  assert.equal(shown(), 1);

  choose(nameFilter, "all");
  assert.equal(textOf(summary), "Showing 1 of 3 posts from the past hour, an example post, newest first.",
    "an unset filter contributes no clause");

  choose(nameFilter, "Mina");
  assert.equal(shown(), 0);
  // Nothing matched, so this sentence stops: the dead end is the panel's news,
  // and the panel is the live region that carries the way out of it. Saying it
  // here as well printed the same two sentences twice, a few pixels apart, and
  // announced them from two polite regions at once.
  assert.equal(textOf(summary), "", "the dead end is stated by the panel that recovers from it, once");
  const deadEnd = page.document.querySelector(".empty-state-filtered");
  assert.match(textOf(deadEnd), /No posts by Mina from the past hour\./);
  assert.match(textOf(deadEnd), /Select Clear filters to see all 3 posts\./);
  // Once on the whole page, not once per region.
  const body = textOf(page.document.body);
  assert.equal((body.match(/Select Clear filters to see all 3 posts\./g) ?? []).length, 1);
  assert.equal(textOf(page.document.querySelector("#post-filter-clear")), "Clear filters",
    "the sentence points at a label the button does not render");
  // Distinct from the never-posted empty state, which this change leaves alone.
  assert.doesNotMatch(textOf(deadEnd), /No posts on Social yet/);

  page.document.querySelector("#post-filter-clear").click();
  assert.equal(textOf(summary), "Showing 3 posts, all example posts, newest first.");
  assert.equal(shown(), 3);
});

// A filter combination that matches nothing is not an empty feed: the posts are
// still there, two menus are hiding them, and the reader can undo that from
// where they are standing. This pins the words, the control, and where focus
// goes when the control removes itself.
test("a filter combination matching nothing reads as a dead end with its own recovery", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000).toISOString();
  const posts = [
    { id: "ari-recent", author: "Ari", body: "just shipped", createdAt: minutesAgo(5) },
    { id: "ari-older", author: "Ari", body: "earlier today", createdAt: minutesAgo(60 * 5) },
    { id: "mina-older", author: "Mina", body: "last week", createdAt: minutesAgo(60 * 24 * 3) },
  ];
  mountSocialFeed(page.document, { posts, state: "ready" });

  const feed = page.document.querySelector("#post-feed");
  const nameFilter = page.document.querySelector("#post-name-filter");
  const timeFilter = page.document.querySelector("#post-time-filter");
  const shown = () => page.document.querySelectorAll(".post-card").length;
  // The harness's select accepts any value; a real one refuses an unlisted
  // option, so every value driven here is checked against what is rendered.
  const choose = (control, value) => {
    const offered = control.options.map((option) => option.getAttribute("value"));
    assert.ok(offered.includes(value), `${value} must be offered; the menu holds ${offered.join(", ")}`);
    control.value = value;
    control.dispatchEvent({ type: "change", bubbles: true });
  };
  // The harness models no layout, so "still on the page" is asked of the parent
  // chain rather than of anything visual.
  const inDocument = (node) => {
    for (let cursor = node; cursor; cursor = cursor.parentNode) if (cursor === page.document) return true;
    return false;
  };

  choose(nameFilter, "Mina");
  choose(timeFilter, "hour");
  assert.equal(shown(), 0);

  const panel = page.document.querySelector(".empty-state");
  assert.match(textOf(panel), /No posts by Mina from the past hour\./);
  assert.match(textOf(panel), /Select Clear filters to see all 3 posts\./);
  // Not the never-posted screen, in either of its halves.
  assert.doesNotMatch(textOf(panel), /No posts on Social yet/);
  assert.doesNotMatch(textOf(panel), /create an image in Paint/);

  // And nothing else on the page offers a second reason for the empty feed. The
  // connection promise is the one that reads as one — "New posts will appear
  // here on their own." tells a reader to wait for posts that are already here,
  // behind their own two menus — so it leaves the document in this state, the
  // way it already leaves it while the first fetch is open.
  assert.doesNotMatch(textOf(page.document.body), /New posts will appear here on their own/);
  assert.equal(page.document.querySelectorAll(".feed-connection").length, 0);
  assert.equal(textOf(page.document.querySelector("#feed-summary")), "",
    "the summary repeats the panel's two sentences a second time");

  // A real button, after the message in DOM order, and in the tab sequence.
  const stateRegion = page.document.querySelector("#feed-state");
  const buttons = stateRegion.querySelectorAll("button");
  assert.equal(buttons.length, 1, "the dead end adds exactly one control");
  const clear = buttons[0];
  assert.equal(clear.tagName, "BUTTON");
  // type=button, so a control that happens to sit inside a form some day cannot
  // submit it.
  assert.equal(clear.type, "button");
  assert.equal(textOf(clear), "Clear filters");
  const order = stateRegion.querySelectorAll("p,button").map((node) => node.tagName);
  assert.equal(order.at(-1), "BUTTON", "the control follows the message it recovers from");
  const sequence = tabSequence(page.document);
  assert.equal(sequence.includes(clear), true, "the in-region control is reachable by Tab");

  clear.click();
  assert.equal(shown(), 3, "recovery restores every post");
  assert.equal(nameFilter.value, "all");
  assert.equal(timeFilter.value, "all");
  assert.equal(textOf(page.document.querySelector("#feed-summary")), "Showing 3 posts, all example posts, newest first.");
  // The connection line comes back with the posts, in its authored slot.
  assert.equal(page.document.querySelectorAll(".feed-connection").length, 1);
  assert.equal(page.document.querySelectorAll(".empty-state").length, 0);
  assert.equal(stateRegion.hidden, true, "matching posts hide the no-match status");
  assert.equal(textOf(stateRegion), "", "no-match copy cannot survive beside matching posts");

  // The button that was pressed is gone with the panel, so focus must have been
  // moved somewhere that still exists — never left on a removed node, never
  // dropped to the body.
  const landed = page.document.activeElement;
  assert.notEqual(landed, null, "focus is moved explicitly, not dropped");
  assert.equal(inDocument(landed), true, "focus lands on a node still in the document");
  // These three posts carry no image, so their display names are prose and the
  // first restored card's own control — its way into the post — is the native
  // link focus lands on. A span would have dropped the reader to the body.
  assert.equal(landed.tagName, "A", "focus lands on the first restored native link");
  assert.equal(landed.classList.contains("release-detail-link"), true);
  assert.equal(landed.closest(".post-card").dataset.postId, "ari-recent");
  // Only the dead end's own control was ever added to the tab sequence. Each
  // restored card's Report post button (#2343) belongs to its card, not to it.
  assert.equal(feed.querySelectorAll("button").filter((node) => !node.classList.contains("post-report-button")).length, 0);
  assert.equal(feed.querySelectorAll(".post-report-button").length, 3);
});

// #2708. Every card prints the same two words on its way into the post and the
// same two on its way to reporting it, so a reader moving by control alone used
// to hear one pair of choices repeated once per card. The name says which post
// after the printed label — in a hidden span for the link, whose name is its text,
// and in aria-label for the button, whose name is the attribute.
//
// The accessible name of a control is its aria-label when it has one and its text
// otherwise, which is what this reads. The hidden half is in the text here
// because the harness models no layout — visual hiding is .visually-hidden's job
// and is asserted as a class, not as a measurement.
const controlName = (node) => node.getAttribute("aria-label") ?? textOf(node);

test("every control in the feed is named for its own post", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  mountSocialFeed(page.document, { posts: sample, state: "ready" });
  const feed = page.document.querySelector("#post-feed");

  const controls = [...feed.querySelectorAll(".release-detail-link"), ...feed.querySelectorAll("button")];
  assert.equal(controls.length, 6, "three cards, each offering Open post and Report post");
  const names = controls.map(controlName);
  assert.equal(new Set(names).size, names.length, `two controls in the feed share one name: ${names.join(" / ")}`);
  for (const name of names) {
    assert.match(name, /^(Open|Report) post /, "a name starts with the words printed on the control");
    assert.doesNotMatch(name, /null|undefined|,\s*$|,\s*,/);
  }

  // Byte-exact against the card the control belongs to: the display name and the
  // timestamp are read out of the rendered card, so a name built from a second
  // formatting of the same instant would fail here rather than drift in silence.
  const card = feed.querySelectorAll(".post-card")[0];
  const author = textOf(card.querySelector(".post-name"));
  const when = textOf(card.querySelector(".post-date"));
  assert.equal(controlName(card.querySelector(".release-detail-link")), `Open post by ${author}, ${when}`);
  assert.equal(controlName(card.querySelector(".post-report-button")), `Report post by ${author}, ${when}`);

  // The words on screen are still the two the hero sentence tells a reader to
  // look for; the rest of the name is the hidden span, in the shared utility
  // class, inside the control rather than beside it.
  const open = card.querySelector(".release-detail-link");
  const hidden = open.querySelectorAll("span");
  assert.equal(hidden.length, 1, "one hidden half, no other element inside the link");
  assert.equal(hidden[0].className, "visually-hidden");
  assert.equal(hidden[0].hasAttribute("aria-hidden"), false, "a hidden-from-everyone span would say nothing");
  assert.equal(open.getAttribute("aria-label"), null, "the link is named by its own text");
  // These sample posts are all example posts, and an example post is named by the
  // same rule: the badge beside the time stays out of the name.
  assert.doesNotMatch(controlName(open), /Example post/);
});

test("the loading feed offers no control that claims to open or report a post", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  mountSocialFeed(page.document, { posts: [], state: "loading" });
  const feed = page.document.querySelector("#post-feed");

  // Placeholders wear .post-card too, so this asks what the controls are named
  // rather than how many cards there are.
  const controls = [...feed.querySelectorAll(".release-detail-link"), ...feed.querySelectorAll("button")];
  const claimed = controls.map(controlName).filter((name) => /^(Open|Report) post/.test(name));
  assert.deepEqual(claimed, [], "a placeholder named a post the page has not fetched");
  assert.equal(feed.querySelectorAll(".post-card-skeleton").length > 0, true, "the placeholders are the point");
});

// An active filter always has a way back to the unfiltered view.
test("an empty response with active filters offers filter recovery", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const feed = mountSocialFeed(page.document, { posts: [], state: "ready" });
  const timeFilter = page.document.querySelector("#post-time-filter");

  timeFilter.value = "hour";
  timeFilter.dispatchEvent({ type: "change", bubbles: true });
  const panel = page.document.querySelector(".empty-state");
  assert.match(textOf(panel), /No posts from the past hour\./);
  assert.doesNotMatch(textOf(panel), /No posts on Social yet/);
  const clear = panel.querySelector("button");
  assert.equal(clear.textContent, "Clear filters");
  clear.click();
  assert.equal(timeFilter.value, "all");
  assert.match(textOf(page.document.querySelector(".empty-state")), /No posts on Social yet\./);
  assert.equal(page.document.querySelector("#post-feed").querySelectorAll("button").length, 0);
  assert.equal(feed.getPosts().length, 0);
});

test("the summary makes no claim about the feed before a fetch has answered", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const summary = page.document.querySelector("#feed-summary");
  const feed = mountSocialFeed(page.document, { posts: [], state: "loading" });

  // Empty rather than hidden: the element is the live region and has to persist
  // across updates, so the first render before any data arrives writes no text
  // at all — not "Showing 0 posts", not "Showing 0 of 0 posts".
  assert.equal(textOf(summary), "", "an open fetch is not a count of zero");
  assert.equal(summary.hasAttribute("hidden"), false);
  assert.doesNotMatch(textOf(summary), /Showing|0/);

  feed.setState("error");
  assert.equal(textOf(summary), "", "a failed fetch is not a count of zero");

  // An answered but genuinely empty feed is the never-posted state; the empty
  // panel says it, and the sentence stays out of its way.
  feed.seed([]);
  assert.equal(textOf(summary), "");
  assert.match(textOf(page.document.querySelector(".empty-state")), /No posts on Social yet\./);
});

// The reported defect: a settled feed told a visitor how it was sorted in an
// eyebrow, how many posts there were in a chip, and what set was on screen in a
// heading — three fragments, no sentence. One sentence carries all of it now,
// and the fragments that restated the order are gone with it.
test("a settled feed says how many posts it holds and how they are ordered, once", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());

  const posts = [0, 1, 2, 3].map((i) => ({
    id: `p${i}`, author: "Ari", body: `body ${i}`, createdAt: `2026-07-0${i + 1}T00:00:00.000Z`,
  }));
  const feed = mountSocialFeed(page.document, { posts, state: "ready" });

  const panel = page.document.querySelector(".list-panel");
  const summary = page.document.querySelector("#feed-summary");
  assert.equal(textOf(summary), "Showing 4 posts, all example posts, newest first.");
  assert.equal(page.document.querySelectorAll(".post-card").length, 4,
    "the stated count is the number of cards rendered");

  // Exactly one statement of the order in the whole feed panel. The eyebrow that
  // used to say "Post order: newest first" above the heading is what this
  // replaced, so a second match here means the fragment came back.
  assert.equal((textOf(panel).match(/newest first/gi) ?? []).length, 1);
  assert.doesNotMatch(textOf(panel), /Post order/);
  // And no heading claiming to hold every post beside a sentence that counts.
  assert.doesNotMatch(textOf(panel), /All posts/);

  // Singular is a real sentence, not "1 posts" — and not "all example posts"
  // over a screen holding one.
  feed.seed([posts[0]]);
  assert.equal(textOf(summary), "Showing 1 post, an example post, newest first.");
});

// The shipped markup only pins the count a visitor sees before the feed mounts.
// Every state after that is written by the feed itself, so the question "is this
// feed empty or still working?" is answered here, on a booted page: a count that
// says "0 posts" is a claim, and the page may only make it once it has looked.
test("the post count never claims zero posts before the feed has any answer", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const count = page.document.querySelector("#post-count");
  const feed = mountSocialFeed(page.document, { posts: [], state: "loading" });

  // One wait, one sentence. The count and the connection line are waiting on the
  // same fetch as the status region, so while it is open they are not on the
  // page at all — absent, not hidden, because a hidden line is still text a
  // screen reader can be walked through.
  assert.equal(page.document.querySelectorAll("#post-count").length, 0,
    "the first fetch is open, so there is no count line to read");
  assert.equal(page.document.querySelectorAll(".feed-connection").length, 0,
    "a promise about posts nobody has seen is a second description of the wait");
  assert.doesNotMatch(textOf(page.document.body), /Counting posts/);
  assert.doesNotMatch(textOf(page.document.body), /New posts will appear here on their own/);
  assert.equal(page.document.querySelectorAll(".empty-state").length, 0, "loading copy never shares the page with empty-state guidance");
  const status = page.document.querySelector("#feed-state");
  assert.equal(status.querySelectorAll(".state-title").length, 1);
  assert.equal(textOf(status.querySelector(".state-title")), "Posts are loading.");

  feed.setState("error");
  assert.equal(textOf(count), "Unavailable", "a failed fetch is not a count of zero");
  assert.match(textOf(page.document.querySelector(".empty-state-error")), /Social posts could not be loaded\./);

  feed.seed([]);
  assert.equal(textOf(count), "0 posts", "an answered fetch with nothing in it is a real zero");
  const empty = page.document.querySelector(".empty-state");
  assert.match(textOf(empty), /No posts on Social yet\./);
  assert.match(textOf(empty), /Publish the first post and it appears here for anyone who visits\./);

  feed.seed([{ id: "now-populated", author: "Mina", body: "Ready.", createdAt: new Date().toISOString() }]);
  assert.equal(status.hidden, true, "a populated feed hides the reused status region");
  assert.equal(textOf(status), "", "empty/error copy cannot survive a populated render");
  assert.doesNotMatch(textOf(empty), /Loading|Connecting/);
});

test("demo seed contains only valid, demo-only posts", async () => {
  const raw = await readFile(new URL("../src/social-demo-data.json", import.meta.url), "utf8");
  const data = JSON.parse(raw);
  assert.ok(Array.isArray(data.posts) && data.posts.length > 0);
  // The seed is the offline fallback rendered directly by the feed, so every
  // entry must carry the render shape the feed expects.
  for (const post of data.posts) {
    assert.equal(typeof post.id === "string" && post.id.trim() !== "", true);
    assert.equal(typeof post.author === "string" && post.author.trim() !== "" && post.author.length <= MAX_AUTHOR_LENGTH, true);
    assert.equal(typeof post.body === "string" && post.body.trim() !== "" && post.body.length <= MAX_POST_LENGTH, true);
    assert.equal(typeof post.createdAt === "string" && !Number.isNaN(Date.parse(post.createdAt)), true);
  }
});

test("seeded images pass validation, ship as assets, and describe themselves", async () => {
  const data = JSON.parse(await readFile(new URL("../src/social-demo-data.json", import.meta.url), "utf8"));
  const imagePosts = data.posts.filter((post) => post.image);
  // The seed is the only path that exercises the image layout while the durable
  // API is text-only, so it must actually contain image posts.
  assert.ok(imagePosts.length > 0, "expected the demo seed to include image posts");

  for (const post of imagePosts) {
    const image = normalizeImage(post.image);
    assert.ok(image, `seed image ${post.image.src} must survive normalizeImage`);
    // Alt text is required of the seed even though the renderer tolerates its
    // absence: hand-authored content has no excuse.
    assert.ok(image.alt.length > 0 && image.alt.length <= MAX_IMAGE_ALT_LENGTH);
    assert.ok(image.width > 0 && image.height > 0, "seed images reserve layout space");
    // The referenced asset must exist in src/, or the card renders its error state.
    const file = await readFile(new URL(`../src${image.src}`, import.meta.url), "utf8");
    assert.match(file, /^<svg[^>]*viewBox=/, `${image.src} must be an SVG that scales to its tile`);
    assert.equal(unbalancedTag(file), null, `${image.src} must be well-formed`);
    // Assets are static art: no scripting, no off-origin fetches.
    assert.doesNotMatch(file, /<script|xlink:href|https?:\/\/(?!www\.w3\.org)/i);
  }
});

// The feed used to be "Social Profile" in the nav, which sat next to "Profile"
// and read as the same destination twice. It is "Social" everywhere now; the
// full ordered link set is pinned in tests/site-nav.test.js.
test("every global social destination link uses the Social label", async () => {
  const pages = [
    "index.html",
    "decision.html",
    "evolution.html",
    "releases.html",
    "release.html",
    "post.html",
    "profile.html",
    "social.html",
  ];

  for (const page of pages) {
    const html = await readFile(new URL(`../src/${page}`, import.meta.url), "utf8");
    assert.match(
      html,
      /<a class="nav-social"(?: aria-current="page")? href="\/social\.html">Social<\/a>/,
      `${page} must use the Social navigation label`,
    );
  }
});

// ---------------------------------------------------------------------------
// The composer as a disclosure (#1514).
//
// A first-time visitor used to land on Social and meet a caption box, a file
// picker, a name field and a Publish button before a single post — the page
// asked them to write before it let them read. The feed comes first now and the
// composer is one keystroke away behind the hero's Write a post control.
//
// Every assertion below reads the disclosure's own state alongside the text,
// because this harness models no layout: textOf reads straight through a
// collapsed panel, so "the caution is present" passes on a page where nobody
// can see it. `hidden` on the panel and `aria-expanded` on the trigger are what
// actually fail when the reveal breaks.
// ---------------------------------------------------------------------------

/** The shipped page with the composer wired, and nothing else mounted. */
async function socialDisclosure(t) {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const composer = mountComposerDisclosure(page.document);
  const id = (name) => page.document.querySelector(`#${name}`);
  return { page, document: page.document, composer, id };
}

/** Ancestry by walk: the harness throws on a descendant selector. */
const foldedAway = (node) => {
  for (let cursor = node; cursor; cursor = cursor.parentNode) {
    if (cursor.tagName === "DETAILS" && !cursor.hasAttribute?.("open")) return true;
    if (cursor.getAttribute?.("hidden") !== null && cursor.getAttribute) return true;
  }
  return false;
};

// #2278: the composer called itself "this form", "here" and "this panel", and
// promised twice that the draft is kept. One noun, one sentence, both exits.
// #2976: "this tab" left a reader drawing in Paint unsure which tab, and did
// not say the draft ends with the tab.
// #3257: "hides", "closed" and "closing" named one act three ways, and the
// keep/discard split was buried mid-sentence. Two keeps, then the one discard.
const COMPOSER_KEPT_HINT = "Closing the composer with Close composer (or Escape) keeps your draft in this Social tab. "
  + "Using Paint in another tab keeps it too. "
  + "Leaving the Social page or closing this tab discards it.";

const assertDraftRetentionFacts = (text, state) => {
  const sentences = text.split(/(?<=\.)\s+/);
  assert.equal(sentences.length, 3, `${state}: the note is not three sentences: ${text}`);
  assert.match(sentences[0], /^Closing the composer with Close composer \(or Escape\) keeps your draft/, state);
  assert.match(sentences[1], /Paint in another tab keeps it/, state);
  assert.match(sentences[2], /^Leaving the Social page or closing this tab discards it\.$/, state);
  assert.equal(text.split("Escape").length - 1, 1, `${state}: Escape is named more than once`);
  assert.doesNotMatch(text, /hides?|window|Close Escape|Escape or Close/i,
    `${state}: the retired wording is back: ${text}`);
};

// Read with the composer open because that is the state in which both the flow
// opener and the final submit action are on screen at once — and the state in
// which #2173 bit: two controls, one name, and the reader guessing which press
// was the public and permanent one.
test("with the composer open, only the submit says Publish and the opener says Write a post", async (t) => {
  const { document, id } = await socialDisclosure(t);
  id("post-compose-open").click();

  const panel = id("post-compose-panel");
  assert.equal(panel.hidden, false, "the composer did not open, so this proves nothing");
  assert.equal(id("post-compose-open").getAttribute("aria-expanded"), "true");

  // Every control that says "Publish" anything, in document order. Exactly one,
  // and it is the one that makes a post public — the opener used to be in this
  // list under "Publish a post", so the word named a control that publishes
  // nothing (#2389). The opener is checked separately below, on the verb it
  // uses instead. The verb only: the time filter's label is "Published" (#2993),
  // the participle every card's date uses, and names a fact, not a press.
  const publishing = document.querySelectorAll("a,button,summary,label")
    .filter((node) => /\bPublish\b/.test(textOf(node)));
  assert.equal(document.querySelectorAll("label").filter((node) => textOf(node) === "Published").length, 1);
  assert.deepEqual(publishing.map((node) => textOf(node)), ["Publish post"],
    "a control on Social says Publish without being the one that publishes");
  assert.deepEqual(publishing.map((node) => node.getAttribute("id")), ["post-submit"]);
  assert.equal(textOf(id("post-compose-open")), "Write a post",
    "the control that opens the composer stopped inviting the writing it opens");
  // And the retired name is gone from the whole rendered page, not just from
  // the controls: the states, the waits and the guidance all cited it.
  assert.doesNotMatch(textOf(document.body), /Publish a post/,
    "a rendered string on Social still names the retired opener");

  // #2294: the Paint steps used to end on "Publish post", a press listed ahead
  // of the fields it follows. The button is now the only thing in the open
  // composer that names it.
  const saying = id("post-image-steps").querySelectorAll("li").filter((item) => /Publish/.test(textOf(item)));
  assert.equal(saying.length, 0, "the Paint steps name the publish press ahead of the fields again");
  assert.doesNotMatch(textOf(id("post-compose-panel")), /Publish this post/,
    "the composer carries a second name for the one press that publishes");

  // And the three outcomes stay apart in the open composer: publishing, closing
  // without publishing, and what closing does to the draft. The rename touches
  // the first of them and may not blur the other two into it.
  assert.equal(textOf(id("post-compose-cancel")), "Close composer");
  assert.equal(textOf(id("post-keyboard-hint")), COMPOSER_KEPT_HINT);

  // The heading the opener reveals says the opener's words back. It is a
  // heading and not a control, so a reader never presses it and the count
  // above stays a count of controls.
  assert.equal(textOf(id("post-form-title")), "Write a post");
  assert.equal(id("post-form-title").tagName, "H2");
  // Focusable by script only (#2370: open() lands on it), never a tab stop, so
  // the page still offers the name on two stops.
  assert.equal(id("post-form-title").getAttribute("tabindex"), "-1");
  assert.equal(tabSequence(document).filter((node) => node.id === "post-form-title").length, 0,
    "the composer heading became a tab stop, so the page now offers its name on three stops");

  // The consequence is untouched and still stands between the last field and the
  // button, named by the button that costs it. Order by walk, because the
  // harness rejects a descendant selector.
  const siblings = documentOrder(document.querySelector("#post-form")).map((node) => node.getAttribute?.("id"));
  assert.ok(siblings.indexOf("post-consequence") >= 0 && siblings.indexOf("post-submit") >= 0,
    `the composer no longer contains both the consequence and the button: ${siblings}`);
  assert.ok(siblings.indexOf("post-consequence") < siblings.indexOf("post-submit"),
    "the consequence moved below the button that costs it");
  // Section headings can intervene, but no action may precede these warnings.
  const between = documentOrder(document.querySelector("#post-form"));
  assert.equal(between.slice(between.indexOf(id("post-consequence")) + 1,
    between.indexOf(id("post-submit"))).some(node =>
      ["BUTTON", "INPUT", "TEXTAREA", "A", "SUMMARY"].includes(node.tagName)), false);
  assert.equal(id("post-publish-blocker").hidden, true);
  assert.equal(id("post-publish-reason").hidden, true);
  assert.equal(textOf(id("post-consequence")), PUBLISH_CONSEQUENCE,
    "the consequence beside the renamed button was rewritten");
  assert.match(textOf(id("post-consequence")), /^A published post is public/);
  assert.match(textOf(id("post-consequence")), /cannot be edited or deleted/);
  assert.ok(id("post-submit").getAttribute("aria-describedby").split(/\s+/).includes("post-consequence"));
});

test("the feed is what a first-time visitor reads first, and the composer follows it", async (t) => {
  const { document } = await socialDisclosure(t);

  // Rendered order, in the source of truth for the markup: the feed panel and
  // the composer panel are siblings, and the feed is first. A CSS reordering
  // would satisfy neither this nor the tab order below.
  const panels = document.querySelector(".workspace").childElements
    .filter((node) => node.getAttribute("class")?.includes("-panel"));
  assert.deepEqual(panels.map((node) => node.getAttribute("class")),
    ["list-panel", "form-panel"],
    "the composer is authored ahead of the feed again");

  // And the fields are no longer the first interactive controls after the page
  // heading. Counted inside <main>, which is where the skip link lands: the
  // site nav above it is not what this change is about.
  const main = document.querySelector("#main-content");
  const stops = tabSequence(document).filter((node) => {
    for (let cursor = node; cursor; cursor = cursor.parentNode) if (cursor === main) return true;
    return false;
  });
  const composerFields = ["post-body", "post-image", "post-author", "post-submit"];
  assert.equal(composerFields.includes(stops[0]?.id), false,
    `the first control inside <main> is a composer field: ${stops[0]?.id}`);
  for (const field of composerFields) {
    assert.equal(stops.filter((node) => node.id === field).length, 0,
      `${field} is still a tab stop while the composer is collapsed`);
  }

  // The concrete sequence, not just a count, so a regression names itself: the
  // skip link's destination, then the trigger, then the feed's own controls.
  assert.equal(document.querySelector(".skip-link").getAttribute("href"), "#main-content");
  assert.equal(main.getAttribute("tabindex"), "-1");
  assert.deepEqual(stops.slice(0, 4).map((node) => node.id),
    ["post-compose-open", "post-name-filter", "post-time-filter", "post-filter-clear"],
    "the first controls after the page heading are not the trigger and then the feed");
  // "No more than three tab stops from the skip link to the first feed control":
  // the display-name filter is stop 3, after the follow-up link.
  assert.ok(stops.findIndex((node) => node.id === "post-name-filter") + 1 <= 3);
});

test("the first-visit publish action is primary and precedes feed guidance and filters", async (t) => {
  const { document, id } = await socialDisclosure(t);
  const hero = document.querySelector(".hero-social");
  const action = id("post-compose-open");
  const intro = document.querySelector(".social-feed-intro");
  const filter = id("post-name-filter");

  assert.equal(action.getAttribute("class"), "button-link",
    "the first-visit publishing route no longer uses the primary action pattern");
  assert.equal(textOf(action), "Write a post");
  assert.equal(action.closest(".hero-social"), hero);
  assert.equal(intro.closest(".hero-social"), null, "supporting guidance must follow the hero");

  const mainStops = tabSequence(document).filter((node) => node.id);
  assert.ok(mainStops.indexOf(action) < mainStops.indexOf(filter),
    "filters are reached before the primary publishing action");
  assert.equal(action.getAttribute("aria-controls"), "post-compose-panel");
  assert.equal(action.getAttribute("aria-expanded"), "false");
});

// #2726. Two paragraphs below the composer the footer says "There is no
// self-serve signup and no published price". That sentence is about buying
// Shiplog for a team and it stays exactly as it is — but on the page inviting a
// visitor to publish, it is the only thing on screen that sounds like a gate,
// and nothing above it says publishing is open to anyone. The hero answers that
// beside the control that starts the act.
const PUBLISH_ACCESS = "Anyone can publish here — no account, no sign-in — and you choose the display name on each post.";
// Byte for byte what the footer still says, counted so the fix cannot become an
// edit to the sentence it is about.
const PRICING_SENTENCE = "There is no self-serve signup and no published price.";

test("the hero says publishing needs no account, once, beside the control that starts it", async (t) => {
  const { document, id } = await socialDisclosure(t);
  const access = id("publish-access");
  const trigger = id("post-compose-open");

  assert.equal(textOf(access), PUBLISH_ACCESS, "the hero's publishing-access sentence was rewritten");
  // The harness reads straight through a collapsed region, so the text alone
  // would pass for a sentence folded away from a real visitor.
  assert.equal(foldedAway(access), false, "the sentence renders inside something hidden or collapsed");
  assert.equal(access.parentNode === trigger.parentNode, true,
    "the sentence left the row the Write a post control stands in");
  assert.ok(access.closest(".hero-social"), "the sentence left the hero");

  // Above the composer, in the order a reader travels: after the page promise,
  // and before the panel the trigger reveals.
  const order = documentOrder(document);
  assert.ok(order.indexOf(id("page-tagline")) < order.indexOf(access),
    "the sentence is read before the page's own promise");
  assert.ok(order.indexOf(access) < order.indexOf(id("post-compose-panel")),
    "the sentence is read after the composer it is about");

  // Once on the page, and in the hero rather than repeated at the composer.
  const main = textOf(document.querySelector("#main-content"));
  assert.equal(main.split(PUBLISH_ACCESS).length - 1, 1,
    "Social does not state who can publish exactly once");
  assert.equal(textOf(id("post-compose-panel")).includes(PUBLISH_ACCESS), false,
    "the composer repeats the hero's sentence a reader has already passed");

  // The sentence it exists to answer is untouched and still said once, in the
  // footer and nowhere in the page body.
  assert.equal(textOf(document.querySelector("body")).split(PRICING_SENTENCE).length - 1, 1,
    "Social no longer carries the pricing sentence exactly once");
  assert.equal(main.includes(PRICING_SENTENCE), false,
    "the pricing sentence moved into the page body, above the composer it reads as a gate on");

  // A requirement, never a cost: what publishing costs is the composer's
  // sentence at the button that costs it, and each of those facts is on this
  // page once already.
  assert.doesNotMatch(textOf(access), /cannot be edited or deleted|no customer or production data|Report post|stores this post/,
    "the hero states what publishing costs, which the composer already says once");
  // And it does not restate the display name's own help, which belongs at the
  // field: this names the choice and stops.
  assert.equal(textOf(access).includes(AUTHOR_HINT), false);
  assert.doesNotMatch(textOf(access), /defaults to|Guest/,
    "the hero restates the display-name hint rather than deferring to it");
  assert.equal(main.split(AUTHOR_HINT).length - 1, 1,
    "the composer's display-name hint is no longer on the page exactly once");

  // Prose, not a control. The page's stops above the filters are counted
  // elsewhere, and this sentence may not add one.
  assert.equal(access.querySelectorAll("a,button,input,select,textarea,summary").length, 0,
    "the sentence grew something focusable");
  assert.equal(access.getAttribute("tabindex"), null);
  const stops = tabSequence(document).filter((node) => node.closest("#main-content"));
  assert.deepEqual(stops.slice(0, stops.indexOf(id("post-name-filter"))).map((node) => node.id),
    ["post-compose-open"], "the hero gained a tab stop above the feed's filters");
});

test("the publishing-access sentence is Social's and no other page's", async () => {
  const files = (await readdir(new URL("../src/", import.meta.url), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => entry.name);
  assert.ok(files.includes("social.html"), "the page list stopped finding Social");

  for (const file of files) {
    const html = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
    const rendered = html.replace(/<!--[\s\S]*?-->/g, "");
    const times = rendered.split(PUBLISH_ACCESS).length - 1;
    assert.equal(times, file === "social.html" ? 1 : 0,
      `${file} renders the publishing-access sentence ${times} times`);
  }
});

test("the trigger reveals the composer and puts focus on its heading", async (t) => {
  const { document, id } = await socialDisclosure(t);
  const trigger = id("post-compose-open");
  const panel = id("post-compose-panel");

  assert.equal(panel.hidden, true, "the composer ships open");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(foldedAway(id("post-body")), true, "the post field is reachable before it is revealed");

  trigger.click();

  assert.equal(panel.hidden, false, "activating the trigger did not reveal the composer");
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(document.activeElement?.id, "post-form-title",
    "focus did not land on the heading of the composer the trigger revealed");
  // And the fields a keyboard reader now walks are the composer's, in order.
  const revealed = tabSequence(document).map((node) => node.id);
  assert.ok(revealed.indexOf("post-body") > revealed.indexOf("post-compose-open"));
  assert.ok(revealed.indexOf("post-body") < revealed.indexOf("post-image"));
});

test("closing the composer returns focus to the trigger, never to the top of the document", async (t) => {
  const { document, id } = await socialDisclosure(t);
  const trigger = id("post-compose-open");
  const panel = id("post-compose-panel");

  // Every way it closes today. The Close control first.
  trigger.click();
  id("post-compose-cancel").click();
  assert.equal(panel.hidden, true, "Close left the composer open");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement?.id, "post-compose-open",
    "Close dropped focus somewhere other than the control that opened the panel");

  // Escape from inside the panel, which is what the footer's disclosure honours.
  trigger.click();
  id("post-body").focus();
  pressKey(document, "Escape");
  assert.equal(panel.hidden, true, "Escape left the composer open");
  assert.equal(document.activeElement?.id, "post-compose-open",
    "Escape dropped focus somewhere other than the trigger");

  // And the trigger itself, pressed a second time.
  trigger.click();
  trigger.click();
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement?.id, "post-compose-open");
});

test("the character counter still announces in the composer the trigger revealed", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const document = page.document;
  const feed = mountSocialFeed(document, { posts: [], state: "ready", storage: page.storage });
  const counter = document.querySelector("#post-counter");

  // The live region ships with the panel and is never re-created, so the reveal
  // cannot drop an announcement: same node, same live attributes, afterwards.
  document.querySelector("#post-compose-open").click();
  assert.equal(document.querySelector("#post-counter"), counter, "the reveal re-created the live region");
  assert.equal(counter.getAttribute("aria-live"), "polite");
  assert.equal(counter.getAttribute("aria-atomic"), "true");
  assert.equal(foldedAway(counter), false, "the live region is announcing from inside something hidden");
  assert.equal(textOf(counter), "280");

  // Typed into after the reveal, the way a reader reaches it — not into a
  // composer that was never hidden.
  assert.equal(document.activeElement?.id, "post-form-title");
  document.querySelector("#post-body").focus();
  typeText(document, "Shipped the reorder.");
  assert.equal(textOf(counter), String(MAX_POST_LENGTH - "Shipped the reorder.".length));
  assert.equal(feed.getPosts().length, 0);
});

test("the composer's three cautions still read word for word once it is open", async (t) => {
  const { document, id } = await socialDisclosure(t);
  id("post-compose-open").click();
  // The alt-text requirement lives with the image it describes, so it is on
  // screen exactly when an image is attached — the composer's own rule, which
  // this change moved and did not touch. This is the state src/social-page.js
  // puts the panel in when a file is chosen.
  id("compose-media").hidden = false;

  const cautions = {
    "post-image-alt-hint": "Describe what matters in the image. It is published as text with your post, so people who cannot see the image still know what it shows. Up to 200 characters.",
    "post-author-hint": AUTHOR_HINT,
    // The fourth entry here was #post-author-identity, "People groups image
    // posts under this display name." It is deleted, not reworded: the image
    // field already says where a post with an image lands (#2405).
    "post-consequence": PUBLISH_CONSEQUENCE,
  };
  for (const [id_, wording] of Object.entries(cautions)) {
    const node = document.querySelector(`#${id_}`);
    assert.equal(textOf(node), wording, `${id_} was rewritten rather than moved`);
    // The text alone would pass behind a collapsed panel, so state the state.
    assert.equal(foldedAway(node), false, `${id_} is rendered inside something hidden`);
  }
  // The requirement marker beside the image description, in its own words.
  assert.equal(textOf(id("post-image-alt-required")), "(required with an image)");
  assert.equal(id("post-compose-panel").hidden, false);
});

// The hint is authored markup, so a text wait would pass before any script ran.
// This reads it after the page's own module has loaded and painted a real post,
// with the composer opened the way a publisher opens it (#2270).
test("once Social has loaded, the display name hint fixes the name on this post, not on an account", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {
    routes: {
      "/social-demo-data.json": { posts: [] },
      // `source` or the row is dropped and the feed lands in its empty state.
      "/api/social-posts?limit=100": {
        posts: [{
          id: "hint-2270", author: "Mina", content: "Shipped the reorder.",
          timestamp: "2026-08-17T09:00:00.000Z", source: "human",
        }],
      },
    },
  });
  // The feed polls on a timer; a live interval would outlast the test.
  const timers = [];
  const realSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const handle = realSetInterval(...args);
    timers.push(handle);
    return handle;
  };
  t.after(() => {
    globalThis.setInterval = realSetInterval;
    for (const handle of timers) clearInterval(handle);
    page.restore();
  });
  const { document } = page;
  await importPageModule("/social-page.js");
  await waitFor(() => document.documentElement.dataset.shiplogSocial === "ready",
    "the social page finished its first load");
  // Skeletons carry the card class too, so count only the painted post.
  const painted = () => [...document.querySelectorAll(".post-card")]
    .filter((card) => !card.classList.contains("post-card-skeleton")).length;
  await waitFor(() => painted() === 1, "the seeded post painted");

  document.querySelector("#post-compose-open").click();
  const hint = document.querySelector("#post-author-hint");
  assert.equal(foldedAway(hint), false, "the hint is inside something hidden once the composer is open");
  const text = textOf(hint);
  assert.equal(text, AUTHOR_HINT);
  // All three facts, each in its own words.
  assert.match(text, /Leave it blank and this post is published under “Guest”;/, "the hint dropped the Guest default");
  assert.match(text, /People shows every blank-name image post together under “Guest”\./, "the hint no longer explains that People groups every blank-name image post under “Guest”");
  // #3108: both mentions close the quote before any punctuation.
  assert.doesNotMatch(text, /“Guest[,.]”/, "a Guest mention puts punctuation inside the quote");
  assert.match(text, /appears with this post/, "the hint no longer says where the name appears");
  assert.match(text, /cannot change yours on this post after you publish/,
    "the hint no longer ties permanence to this post");
  // #3171/#3323: before publishing, the reader learns the name proves nothing and
  // is not theirs alone, in the feed note's own words.
  assert.equal(text.split("Display names are not verified and anyone can publish under any name;").length - 1, 1,
    "the hint no longer says, once, that names are unverified and shared");
  // Nothing a publisher could read as owning or keeping the name.
  assert.doesNotMatch(text, /profile|account|username|claim|reserve|permanent|(?<!not )verif/i);
  assert.doesNotMatch(text, /this browser|this device/);

  const main = textOf(document.querySelector("#main-content"));
  assert.equal(main.split(AUTHOR_HINT).length - 1, 1, "the hint is said more than once on the page");
  assert.equal(main.includes("cannot be changed after publishing"), false,
    "the account-sounding wording survives somewhere on the page");
});

// ---------------------------------------------------------------------------
// The draft the composer is holding (#1832).
//
// The composer's own first step sends a visitor to Paint in a second tab, and
// the Close control and Escape both take the panel away. What a half-written
// post survives was never pinned by a test: the disclosure keeps it because it
// reveals and hides one panel and never rebuilds it, which is a property of
// the implementation that nothing was holding in place. These are the
// assertions that make it a promise — and the same assertions are what the
// sentence beside the Paint steps now says out loud.
//
// Every one of them reads a field's value and its counter together: a counter
// left at its empty-form maximum over a field that still holds text is the
// visible half of the same bug, and it is what a reader would see first.
// ---------------------------------------------------------------------------

const DRAFT = "Shipped the retention pass, and drew the diagram next door.";
const ALT_TEXT = "A whiteboard diagram of the composer keeping its draft.";

/** The shipped markup with the feed wired, the way a reader meets the page. */
async function draftComposer(t, { create } = {}) {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const document = page.document;
  const feed = mountSocialFeed(document, {
    posts: [], state: "ready", storage: page.storage, create,
  });
  const id = (name) => document.querySelector(`#${name}`);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  // Typed the way a visitor types it — focused control, one keystroke at a
  // time — because the counters this file asserts on only move on `input`.
  const typeInto = (field, text) => {
    id(field).focus();
    typeText(document, text);
  };
  return { page, document, feed, id, settle, typeInto };
}

test("the composer keeps the post and the display name across a close and a reopen", async (t) => {
  const { page, document, id, typeInto } = await draftComposer(t);
  const trigger = id("post-compose-open");
  const panel = id("post-compose-panel");

  trigger.click();
  assert.equal(document.activeElement?.id, "post-form-title");
  typeInto("post-body", DRAFT);
  typeInto("post-author", "Mina");

  // (a) Closed with the Close control, which is the "by mistake" exit.
  id("post-compose-cancel").click();
  assert.equal(panel.hidden, true, "Close left the composer open");
  assert.equal(document.activeElement?.id, "post-compose-open",
    "Close dropped focus somewhere other than the control that opened the panel");

  trigger.click();
  assert.equal(id("post-body").value, DRAFT, "the post a visitor had written was thrown away by a close");
  assert.equal(id("post-author").value, "Mina", "the display name was thrown away by a close");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH - DRAFT.length),
    "the counter went back to its empty-form maximum over a field that still holds a post");
  assert.equal(document.activeElement?.id, "post-form-title",
    "reopening did not put focus on the composer heading");

  // (b) Closed with Escape from inside the panel, which is the keyboard exit —
  // and the one a visitor is most likely to hit by accident.
  id("post-body").focus();
  pressKey(document, "Escape");
  assert.equal(panel.hidden, true, "Escape left the composer open");
  assert.equal(document.activeElement?.id, "post-compose-open",
    "Escape dropped focus somewhere other than the trigger");

  trigger.click();
  assert.equal(id("post-body").value, DRAFT, "the post was thrown away by Escape");
  assert.equal(id("post-author").value, "Mina", "the display name was thrown away by Escape");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH - DRAFT.length));
  assert.equal(document.activeElement?.id, "post-form-title");

  // Nothing left this tab to hold it. The draft is kept by the panel that is
  // still standing, not by anything written down: browser storage is untouched
  // by the whole round trip, so the site's storage promises have nothing new to
  // answer for and a reload starts a fresh post.
  assert.equal(page.storage.length, 0,
    "the composer started writing the draft to browser storage");
});

test("a publish that fails keeps the draft, and closing the composer afterwards does not cost it either", async (t) => {
  const { document, id, settle, typeInto } = await draftComposer(t, {
    create: async () => { throw new Error("The posts service is unreachable."); },
  });
  const trigger = id("post-compose-open");

  trigger.click();
  typeInto("post-body", DRAFT);
  typeInto("post-author", "Mina");
  id("post-submit").click();
  await settle();

  // The composer said so, and it still holds every field: the reset below is
  // the success path's, and only the success path's.
  assert.equal(id("social-notice").hidden, false, "a failed publish said nothing at all");
  assert.equal(id("post-body").value, DRAFT, "a failed publish emptied the post field");
  assert.equal(id("post-author").value, "Mina");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH - DRAFT.length));

  id("post-compose-cancel").click();
  trigger.click();
  assert.equal(id("post-body").value, DRAFT,
    "the post survived the failure and was then lost to the close");
  assert.equal(id("post-author").value, "Mina");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH - DRAFT.length));
});

test("a publish that lands empties the draft, and reopening the composer shows an empty form", async (t) => {
  const { document, id, settle, typeInto } = await draftComposer(t, {
    create: async (post) => ({ ...post, id: "saved-1832", createdAt: "2026-08-17T09:00:00.000Z" }),
  });
  const trigger = id("post-compose-open");

  trigger.click();
  typeInto("post-body", DRAFT);
  typeInto("post-author", "Mina");
  id("post-submit").click();
  await settle();

  assert.equal(id("social-notice").classList.contains("is-success"), true,
    `the publish did not land: ${textOf(id("social-notice"))}`);
  assert.equal(id("post-body").value, "", "the published post was left in the field");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH));

  id("post-compose-cancel").click();
  trigger.click();
  assert.equal(id("post-body").value, "", "a published post came back on the next open");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH),
    "the counter reopened counting down from a post that was already published");
  assert.equal(textOf(id("post-image-alt-counter")), String(MAX_IMAGE_ALT_LENGTH));
  // The display name is deliberately not one of the emptied fields: it is who
  // this browser is (src/social.js remembers it on a landed publish), so it is
  // there for the next post rather than asked for again.
  assert.equal(id("post-author").value, "Mina",
    "the byline was cleared with the post, so the next post asks who you are again");
});

// The image half of the same round trip, on the page as it is served: the whole
// wiring, the real media composer, and a drawing arriving from Paint the way the
// second tab hands one over. Nothing here fakes the preview state — a test that
// sets `#compose-media` visible itself can only prove that a hidden panel stays
// hidden.
const PAINT_DRAWING = { preview: "data:image/png;base64,iVBORw0KGgo=" };

async function socialPageFromPaint(t) {
  // The drawing Paint left in storage, arriving on the address Paint opens.
  const session = await bootSocial(t, {
    search: "?from=paint&image=prepared",
    hash: "#post-form",
    storage: { [PAINT_HANDOFF_KEY]: handoffRecord(Buffer.from("iVBORw0KGgo=", "base64")) },
    routes: {
      // `source` or the row is dropped as invalid and the publish is reported as
      // a failure that never happened.
      "/api/social-posts": {
        post: {
          id: "saved-1832", author: "Mina", content: DRAFT,
          timestamp: "2026-08-17T09:00:00.000Z", source: "human",
        },
      },
    },
  });
  await waitFor(() => !session.id("compose-media").hidden, "the drawing from Paint reached the composer");
  return session;
}

test("the image, its description, and both counters survive a close and a reopen", async (t) => {
  const { document, id } = await socialPageFromPaint(t);
  const trigger = id("post-compose-open");

  // Arriving from Paint opens the composer with the drawing already in it.
  assert.equal(id("post-compose-panel").hidden, false, "the arrival from Paint left the composer shut");
  assert.equal(id("compose-media").hidden, false, "the drawing from Paint never reached the composer");
  // The property, not the attribute: this harness reflects neither onto the
  // other, and `src` is set as a property by the page.
  assert.equal(id("compose-preview-image").src, PAINT_DRAWING.preview);

  id("post-body").focus();
  typeText(document, DRAFT);
  id("post-image-alt").focus();
  typeText(document, ALT_TEXT);

  // Escape, from inside the panel — the composer's keyboard exit.
  pressKey(document, "Escape");
  assert.equal(id("post-compose-panel").hidden, true, "Escape left the composer open");
  assert.equal(document.activeElement?.id, "post-compose-open",
    "Escape dropped focus somewhere other than the control that opened the panel");

  trigger.click();
  assert.equal(document.activeElement?.id, "post-form-title", "reopening did not land on the composer heading");
  assert.equal(id("post-body").value, DRAFT);
  assert.equal(id("post-image-alt").value, ALT_TEXT, "the image description was thrown away by the close");
  // The preview still renders, and the control that takes the image back out is
  // still offered — both of them actually on screen, not merely present in a
  // panel nobody can see.
  assert.equal(id("compose-media").hidden, false, "the preview was gone on reopen");
  assert.equal(id("compose-preview-image").src, PAINT_DRAWING.preview);
  assert.equal(textOf(id("remove-image")), "Remove image");
  assert.equal(foldedAway(id("remove-image")), false, "Remove image is no longer offered");
  // And both counters describe the text that is there, not an empty form.
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH - DRAFT.length));
  assert.equal(textOf(id("post-image-alt-counter")), String(MAX_IMAGE_ALT_LENGTH - ALT_TEXT.length));
});

test("publishing the drawing empties the composer, and reopening it offers no leftover image", async (t) => {
  const { document, id } = await socialPageFromPaint(t);
  const trigger = id("post-compose-open");

  id("post-body").focus();
  typeText(document, DRAFT);
  id("post-image-alt").focus();
  typeText(document, ALT_TEXT);
  id("post-submit").click();
  // Waiting on the settled state, not merely on a visible region: the region is
  // visible from the moment the request leaves, carrying the in-progress state
  // (#2577), so `!hidden` would return here mid-publish and assert against it.
  await waitFor(() => id("social-notice").classList.contains("is-success"),
    "the composer confirmed the publish");

  id("post-compose-cancel").click();
  trigger.click();
  assert.equal(id("post-body").value, "", "the published post came back on the next open");
  assert.equal(id("post-image-alt").value, "", "the published image description came back on the next open");
  assert.equal(textOf(id("post-counter")), String(MAX_POST_LENGTH));
  assert.equal(textOf(id("post-image-alt-counter")), String(MAX_IMAGE_ALT_LENGTH));
  // No preview and nothing to remove: the media panel is away and the file
  // input is empty. Asserted on the panel rather than on the image's `src`,
  // because this harness keeps a property the page removed as an attribute.
  assert.equal(id("compose-media").hidden, true, "the published image was still on offer");
  assert.equal(foldedAway(id("remove-image")), true, "Remove image is offered with no image attached");
  assert.equal(id("post-image").value, "");
});

test("the composer says once, in its own name and beside Close, that the draft is kept", async (t) => {
  const { document, id } = await socialDisclosure(t);
  id("post-compose-open").click();
  const note = id("post-keyboard-hint");

  assert.equal(textOf(note), COMPOSER_KEPT_HINT);
  assert.equal(document.querySelectorAll("#post-draft-note").length, 0,
    "the second draft note came back beside the Paint steps");
  // The shipped help style, not a new one, which is what keeps this off
  // styles.css.
  assert.equal(note.getAttribute("class"), "hint");
  assert.equal(note.tagName, "P");
  assert.equal(foldedAway(note), false, "the sentence only renders inside something collapsed");

  // Inside the composer, after the fields and described by Close.
  for (let cursor = note; ; cursor = cursor.parentNode) {
    assert.ok(cursor, "the sentence is not inside the composer");
    if (cursor.getAttribute?.("id") === "post-compose-panel") break;
  }
  assert.deepEqual(id("post-form").getAttribute("aria-describedby").split(" "),
    ["post-form-hint"]);
  const order = documentOrder(document);
  assert.ok(order.indexOf(id("post-form-title")) < order.indexOf(note),
    "the sentence is read before the composer's heading");
  assert.ok(order.indexOf(id("post-author")) < order.indexOf(note),
    "close guidance must follow the fields");
  assert.ok(order.indexOf(note) < order.indexOf(id("post-submit")),
    "draft guidance is reachable in the body before the persistent actions");
  assert.deepEqual(id("post-compose-actions").childElements.map(node => node.id),
    ["post-submit", "post-compose-cancel"]);
  assert.equal(id("post-compose-cancel").getAttribute("aria-describedby"), "post-keyboard-hint");
  const opening = textOf(id("post-compose-panel")).split("Your post (required)")[0]
    .replace("Write a post", "").replace("Post content", "").trim();
  assert.equal(opening, textOf(id("post-form-hint")));
  assert.equal(opening.match(/[.!?](?:\s|$)/g).length, 2);
  assert.doesNotMatch(opening, /Escape|Close|tabs?|draft|wait/i);
  for (const format of ["PNG", "JPEG", "GIF", "WebP"]) {
    assert.equal(textOf(id("post-compose-panel")).split(format).length - 1, 1);
  }

  // Said once on the page, and the composer makes the draft promise in exactly
  // one sentence, under exactly one name.
  const page = textOf(document.body);
  assert.equal(page.split(COMPOSER_KEPT_HINT).length - 1, 1,
    "the draft sentence renders somewhere other than the composer");
  const composer = textOf(id("post-compose-panel"));
  assert.equal(composer.split(/keeps your draft/i).length - 1, 1,
    "the composer promises its draft is kept more than once");
  assert.doesNotMatch(composer, /hides this form|kept here|\bpanel\b/i,
    `the composer calls itself by a second name: ${composer}`);

  assert.equal(note.querySelectorAll("a,button,input").length, 0,
    "the sentence grew a focusable element");
  // And it promises no more than the composer does: nothing is written to
  // storage, so it must not tell a reader their post is saved.
  assert.doesNotMatch(textOf(note), /\bsaved?\b|\bstored?\b|\bdraft is safe\b/i,
    "the sentence promises storage the composer does not have");
  // It names the tab the draft lives in, and says closing that tab ends it
  // rather than implying the draft outlives it (#2976).
  assert.equal(textOf(note).split("this Social tab").length - 1, 1);
  assert.match(textOf(note), /closing this tab discards it\.$/);
  assert.doesNotMatch(textOf(note), /after (?:you )?clos|reopen|come back|next visit/i,
    "the sentence claims the draft survives the tab");
  assertDraftRetentionFacts(textOf(note), "open composer");
});

// #3257: the note is read before the composer is ever opened too (Close's
// description, and the rendered page); it must say the same three things then.
test("the draft-retention note says what keeps and what discards the draft, composer closed and open", async (t) => {
  const { document, id } = await socialDisclosure(t);
  assert.equal(id("post-compose-panel").hidden, true, "the composer started open, so this proves nothing");
  assertDraftRetentionFacts(textOf(id("post-keyboard-hint")), "closed composer");
  assert.doesNotMatch(textOf(document.body), /Close Escape or Close|Escape or Close hides/);

  id("post-compose-open").click();
  assert.equal(id("post-compose-panel").hidden, false, "the composer did not open");
  assertDraftRetentionFacts(textOf(id("post-keyboard-hint")), "opened composer");

  id("post-compose-cancel").click();
  assert.equal(id("post-compose-panel").hidden, true, "Close did not close the composer");
  assertDraftRetentionFacts(textOf(id("post-keyboard-hint")), "reclosed composer");
  assert.equal(textOf(document.body).split(COMPOSER_KEPT_HINT).length - 1, 1);
});

// #3057: a first-time publisher met a blank box and a character limit, and
// nothing said what a Social post is for. One plain sentence under the label
// says it, and the textarea names it first.
const POST_BODY_GUIDE = "Share something you shipped: what changed, why, and what happened next.";

test("the composer tells a publisher what to write, at the post field", async (t) => {
  const { document, id } = await socialDisclosure(t);
  id("post-compose-open").click();
  const guide = id("post-body-guide");

  assert.equal(document.querySelectorAll("#post-body-guide").length, 1);
  assert.equal(textOf(guide), POST_BODY_GUIDE);
  assert.equal(guide.getAttribute("class"), "hint", "the guide drew a new style instead of the shipped hint");
  for (let cursor = guide; ; cursor = cursor.parentNode) {
    assert.ok(cursor, "the guide is not inside the composer");
    if (cursor.getAttribute?.("id") === "post-compose-panel") break;
  }
  // Read on narrow and wide screens alike: nothing folds or hides it, and no
  // viewport query in either stylesheet touches the hint style. Theme queries
  // may change contrast, but never typography, spacing, or visibility.
  assert.equal(foldedAway(guide), false, "the guide renders only inside something collapsed");
  for (const sheet of ["styles.css", "social-composer.css"]) {
    const css = await readFile(new URL(`../src/${sheet}`, import.meta.url), "utf8");
    for (const rule of css.match(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g) ?? []) {
      if (rule.includes("prefers-color-scheme")) {
        assert.doesNotMatch(rule, /(?:display|visibility|font-size|line-height|padding|margin)\s*:/);
        continue;
      }
      assert.doesNotMatch(rule, /\.hint\b|post-body-guide/, `${sheet} restyles the hint at a breakpoint: ${rule}`);
    }
  }
  // Text only: Social's composer tab order is pinned stop by stop.
  assert.equal(guide.querySelectorAll("a,button,input").length, 0);
  assert.equal(guide.getAttribute("tabindex"), null);

  // Named by the field, ahead of the limit and counter it sits above.
  assert.deepEqual(id("post-body").getAttribute("aria-describedby").split(" "),
    ["post-body-guide", "post-body-hint", "post-counter-label", "post-counter"]);
  const siblings = id("post-body").parentNode.childElements;
  assert.equal(siblings.indexOf(guide) + 1, siblings.indexOf(id("post-body")),
    "the guide no longer sits directly above the post field");

  // The limit, the required marker and the submit are exactly as they were.
  assert.equal(id("post-body").getAttribute("maxlength"), "280");
  assert.equal(textOf(document.querySelector('label[for="post-body"]')), "Your post (required)");
  assert.equal(textOf(id("post-body-hint")), "Up to 280 characters.");
  assert.equal(textOf(id("post-counter")), "280");
  assert.equal(textOf(id("post-submit")), "Publish post");

  // Posts are public and permanent, so the guide must not suggest otherwise.
  assert.doesNotMatch(textOf(guide), /private|only you|in this browser|edit|published as|sign(?:ed)? in|verified/i);
  assert.equal(textOf(document.body).split(POST_BODY_GUIDE).length - 1, 1);
});


test("empty Social offers a keyboard-reachable Write a post action that opens and focuses the composer", async (t) => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url), {});
  t.after(() => page.restore());
  const feed = mountSocialFeed(page.document, { posts: [], state: "loading" });
  const region = page.document.querySelector("#feed-state");
  assert.equal(region.querySelectorAll("button").length, 0);
  feed.setState("error");
  assert.doesNotMatch(textOf(region), /No posts on Social yet/);
  feed.seed([]);
  const action = region.querySelector("button");
  assert.equal(textOf(action), "Write a post");
  assert.equal(action.type, "button");
  assert.ok(tabSequence(page.document).includes(action));
  assert.ok(region.querySelector("h3"));
  assert.doesNotMatch(textOf(region), /filters|could not be loaded|loading/i);
  assert.equal(region.querySelectorAll("h3,button").at(-1), action);
  action.focus();
  action.click();
  assert.equal(page.document.querySelector("#post-compose-panel").hidden, false);
  assert.equal(page.document.activeElement?.id, "post-form-title");
});

test("People empty recovery links follow its message in keyboard order on the shipped page", async (t) => {
  const page = await loadPage(new URL("../src/profile.html", import.meta.url), {});
  t.after(() => page.restore());
  const { mountProfile } = await import("../src/profile.js");
  const author = '<Mina> & friends';
  mountProfile(page.document, { posts: [], author, state: "ready" });
  const region = page.document.querySelector("#profile-feed-status");
  const links = region.querySelectorAll("a");
  // One on-page recovery, then one direct link to Social's composer (#3002) —
  // not the Paint-to-Social steps told a second time (#2497). With no posts at
  // all another name is no way out, so the recovery goes to the sequence under
  // the grid instead of the picker (#2804).
  assert.equal(links.length, 2);
  assert.deepEqual(links.map(link => link.href), ["#profile-create-steps", "/social.html#post-form"]);
  assert.equal(textOf(region.querySelector("h3")), "No one has published an image post on Social yet.");
  assert.equal(region.querySelectorAll("img").length, 0);
  assert.deepEqual(tabSequence(page.document).filter(node => links.includes(node)), links);
  const steps = page.document.querySelector("#profile-create-steps");
  assert.equal(steps.getAttribute("tabindex"), "-1");
  assert.equal(tabSequence(page.document).filter(node => node === steps).length, 0,
    "the fragment target adds no tab stop");
  steps.focus();
  assert.equal(page.document.activeElement, steps);
});

// The filter count and the filtered dead end, over the wire (#2427).
//
// Both are shipped and covered — but every existing test of them mounts
// mountSocialFeed() with an already-normalised array, so the figure they pin has
// never been the figure the API actually yields. That matters because the total
// is `posts.length` of the set the feed is holding, and on the real boot path
// that set is whatever survived normalizeSocialApiPosts: a row missing `source`,
// or carrying an unparseable timestamp, is dropped silently on the way in. So a
// payload of six rows can paint four cards, and "see all N posts" has to say
// four. Hand-built fixtures can never catch that number drifting to the row
// count, because they are already the normalised set.
//
// One test, the whole path: boot the page, let it fetch, and drive the two menus
// to a subset, to zero, and back — reading every expected figure off the cards
// actually painted rather than writing it as a literal that matches a fixture.
test("the stated count and the dead end's total are what the wire actually yielded", async (t) => {
  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000).toISOString();
  const row = (id, author, minutes, extra = {}) => ({
    id, author, content: `${id} from ${author}`, timestamp: minutesAgo(minutes),
    source: "shiplog-web", ...extra,
  });
  // Four rows that survive and two that cannot. Both casualties are authored
  // "Ghost", so the display-name menu is the first place a leak would show.
  const { document } = await bootSocial(t, {
    routes: {
      "/api/social-posts?limit=100": {
        posts: [
          row("ari-recent", "Ari", 5),
          row("ari-older", "Ari", 60 * 5),
          row("bea-older", "Bea", 60 * 24 * 3),
          row("zed-older", "Zed", 60 * 24 * 3),
          { ...row("ghost-nosource", "Ghost", 5), source: undefined },
          { ...row("ghost-badtime", "Ghost", 5), timestamp: "not a date" },
        ],
      },
    },
  });

  // Skeletons wear .post-card too, so "loaded" is a count of the cards that are
  // not placeholders — a text wait would return against the authored markup on
  // turn zero.
  const loaded = () => document.querySelectorAll(".post-card")
    .filter((card) => !card.classList.contains("post-card-skeleton")).length;
  await waitFor(() => loaded() === 4, "the four surviving posts painted");
  assert.equal(document.querySelectorAll(".post-card-skeleton").length, 0,
    "counted cards while the feed was still drawing placeholders");

  const summary = document.querySelector("#feed-summary");
  const nameFilter = document.querySelector("#post-name-filter");
  const timeFilter = document.querySelector("#post-time-filter");
  // The harness's select takes any value; a real one refuses an unlisted option,
  // so every value driven here is checked against what the menu renders.
  const choose = (control, value) => {
    const offered = control.options.map((option) => option.getAttribute("value"));
    assert.ok(offered.includes(value), `${value} must be offered; the menu holds ${offered.join(", ")}`);
    control.value = value;
    control.dispatchEvent({ type: "change", bubbles: true });
  };
  // The summary is one sentence in one element inside the list panel, on every
  // path below. Walked by hand: descendant selectors throw in this double, and
  // an identity assertion on a harness element walks the whole parsed page.
  const summariesInPanel = () => document.querySelectorAll("#feed-summary").filter((node) => {
    for (let cursor = node.parentNode; cursor; cursor = cursor.parentNode) {
      if ((cursor.getAttribute?.("class") ?? "").split(" ").includes("list-panel")) return true;
    }
    return false;
  }).length;

  // The dropped rows reached neither the cards nor the menu that names them.
  assert.deepEqual(nameFilter.options.map((option) => option.getAttribute("value")),
    ["all", "Ari", "Bea", "Zed"], "a row the normaliser dropped still named a filter option");

  // Unfiltered: the one total, and it is four rather than the six rows sent.
  assert.equal(textOf(summary), `Showing ${loaded()} posts, newest first.`);
  assert.equal(textOf(summary), "Showing 4 posts, newest first.");
  assert.equal(summariesInPanel(), 1);

  // A filter with matches: shown and total in the same single sentence, keeping
  // the ordering wording.
  choose(nameFilter, "Ari");
  assert.equal(loaded(), 2);
  assert.equal(textOf(summary), `Showing ${loaded()} of 4 posts by Ari, newest first.`);
  assert.equal(summariesInPanel(), 1);

  // Narrowed to zero by the two menus together. Each clause is the option text
  // the control beside it is showing.
  choose(nameFilter, "Bea");
  choose(timeFilter, "hour");
  assert.equal(loaded(), 0);
  assert.equal(summariesInPanel(), 1, "the dead end is not a second summary element");

  const panel = document.querySelector(".empty-state-filtered");
  assert.match(textOf(panel), /No posts by Bea from the past hour\./);
  // The total behind the filters is the surviving set, not the payload's rows.
  assert.match(textOf(panel), /Select Clear filters to see all 4 posts\./);
  assert.doesNotMatch(textOf(panel), /see all 6 posts/,
    "the dead end offered a total that counts rows the feed dropped");
  // Its own words: neither the never-posted sentence nor the connection promise,
  // which is not an empty state and would tell a reader to wait for posts that
  // are already here.
  assert.doesNotMatch(textOf(panel), /No posts on Social yet/);
  assert.doesNotMatch(textOf(document.body), /No posts on Social yet/);
  assert.doesNotMatch(textOf(document.body), /New posts will appear here on their own/);

  // Announced through the region the feed already owns, not a second one added
  // beside it.
  const stateRegion = document.querySelector("#feed-state");
  assert.equal(stateRegion.getAttribute("role"), "status");
  assert.equal(stateRegion.querySelectorAll("[aria-live]").length, 0,
    "a nested live region announces the dead end twice");

  // The way out: a real button, in the tab sequence, that restores the feed and
  // returns the summary to the plain total.
  const clear = stateRegion.querySelectorAll("button")[0];
  assert.equal(clear.tagName, "BUTTON");
  assert.equal(clear.type, "button");
  assert.equal(textOf(clear), CLEAR_FILTERS_LABEL);
  assert.equal(tabSequence(document).includes(clear), true, "the dead end's control is not reachable by Tab");

  clear.click();
  assert.equal(loaded(), 4, "clearing did not restore every post that survived the wire");
  assert.equal(nameFilter.value, "all");
  assert.equal(timeFilter.value, "all");
  assert.equal(textOf(summary), "Showing 4 posts, newest first.");
  assert.doesNotMatch(textOf(summary), / of /, "the denominator outlived the filter it counted against");
  assert.equal(summariesInPanel(), 1);
  assert.equal(document.querySelectorAll(".empty-state").length, 0);
});

/* ------- where a published post is stored, said in the composer (#2701) ------ */

// THE DEFECT. The composer stated the terms of publishing — public, permanent,
// reportable — and said nothing about where the post goes. Every other record on
// this site stays in the reader's own browser and says so, so a first-time
// publisher could satisfy all three of those terms and still assume a post sits
// in this tab like a decision or a release does. It does not: it is sent to the
// team that operates Shiplog and stored there.
//
// THE LAYER. The composer's caveats are authored markup in src/social.html.
// src/social.js writes the refusal slots, the missing-step slot and the submit
// label while a publish is in flight, and nothing else in this stack — so these
// assertions read the block off the page after src/social-page.js has booted and
// painted. Authored copy that a view module overwrites on load would pass a
// file-level check and never reach a reader; this is what tells the two apart.
//
// HARNESS NOTES: no element is ever an operand of an assertion (a failed node
// comparison serialises the whole page and outlives --test-timeout); order comes
// from a pre-order walk, because descendant selectors throw here, comma groups
// silently match nothing and querySelectorAll("*") throws at parse time.
//
// ONE SENTENCE, NOT FOUR (#2717). The block said the same thing three ways: the
// post is sent to the team and stored, it is "not kept only in this browser",
// and "the decisions and releases you record stay in this browser; a post you
// publish does not". Two of those were restatements, and a reader counting four
// sentences before a button they cannot undo skips the block. Where the bytes go
// is one clause now, the reach it buys is the other, and the terms of publishing
// below are still their own sentence.
//
// ONE WORDING FOR THE REACH (#2734). The second clause became its own sentence,
// PUBLISHED_POST_REACH, which is the byte-exact wording People and the shared
// post page also render. It used to read "anyone who opens Social can read it,
// on any device or browser" — true, and Social's own phrasing of a fact the
// other two pages each phrased their own way. The subject is the published post
// rather than Social, because the same sentence has to hold on a permalink.
//
// THE OPERATOR, NOT THE PRODUCT (#2874). The clause said "the Wawalu team that
// operates Shiplog", on a page whose identity line says Social is not part of
// Shiplog. It names the team alone now; only the Shiplog follow-up form keeps
// the longer name, because that form is about Shiplog.
const STORAGE_SCOPE = "Publishing stores this post on the Wawalu team’s server."
  + ` ${PUBLISHED_POST_REACH}`;
// The wordings this replaced, which may not come back beside it.
const RETIRED_SCOPE = [
  "It is not kept only in this browser.",
  "The decisions and releases you record stay in this browser; a post you publish does not.",
  "anyone who opens Social can read it, on any device or browser",
  // A post is never kept in a browser, so naming one at all (#3330) invited
  // the per-browser reading this sentence exists to rule out.
  "not in this browser",
];

test("the composer says where a published post is stored before anything is typed", async (t) => {
  const { document, id } = await bootSocial(t);
  id("post-compose-open").click();

  // Nothing filled in: the state a reader is in while they are still deciding,
  // which is the only state in which this fact is any use to them.
  assert.equal(id("post-body").value ?? "", "");
  assert.equal(id("post-author").value ?? "", "");
  assert.equal(id("post-compose-panel").hidden, false);

  const scope = id("post-storage-scope");
  assert.equal(textOf(scope), STORAGE_SCOPE, "the storage block was rewritten");
  assert.equal(foldedAway(scope), false, "the storage block only renders inside something collapsed");
  assert.equal(textOf(id("post-compose-panel")).split(STORAGE_SCOPE).length - 1, 1,
    "the open composer does not render the storage block exactly once");

  // The two facts it exists to state, each on the page once. Counted on the
  // rendered text, so a second copy pasted beside the feed fails here too.
  const main = textOf(document.querySelector("#main-content"));
  for (const fact of [
    "stores this post on the Wawalu team’s server.",
    PUBLISHED_POST_REACH,
  ]) {
    assert.equal(main.split(fact).length - 1, 1, `Social does not state this exactly once: ${fact}`);
  }
  // Social is not part of Shiplog, so where its posts go is not Shiplog either;
  // the follow-up form below the page still names the team by the product.
  assert.equal(textOf(scope).includes("Shiplog"), false, "the storage block ties Social posts to Shiplog");
  assert.match(textOf(id("site-footer-note")), /the Wawalu team that operates Shiplog/,
    "the Shiplog follow-up form lost its name for the team");
  // And neither fact is said a second way. The block cost four sentences to
  // leave two facts; a later change that re-adds one of these is the defect.
  for (const retired of RETIRED_SCOPE) {
    assert.equal(main.includes(retired), false,
      `Social states where a post goes a second way: ${retired}`);
  }
  // Six sentences between the display name field and the control that
  // publishes — where the bytes go, who can read it, the terms, the removal
  // route, the reporting
  // route, and the one instruction — and no sentence longer than a reader will
  // read at a button they cannot undo. It was three until #2734, which split
  // two of them in half so that the reach and the terms could each be a whole
  // sentence the other two pages render in the same bytes. No word was added:
  // the clause boundaries became full stops. #3115 added the sixth: how a
  // publisher asks for their own post to be removed, after the terms.
  const sentences = `${STORAGE_SCOPE} ${PUBLISH_CONSEQUENCE}`.split(". ").filter(Boolean);
  assert.equal(sentences.length, 6, "the composer's consequences grew a seventh sentence");
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    assert.ok(words < 25, `${words} words is too long to read at the button: ${sentence}`);
  }

  // Prose, and nothing a reader has to press. A fact behind a disclosure is a
  // fact met afterwards, and this harness reads text through a collapsed
  // details element, so the shape is asserted rather than trusted.
  assert.equal(scope.tagName, "P");
  for (const tag of ["a", "button", "details", "summary", "input"]) {
    assert.equal(scope.querySelectorAll(tag).length, 0, `the storage block grew a ${tag}`);
  }
  assert.equal(tabSequence(document).filter((node) => node.id === "post-storage-scope").length, 0,
    "the storage block became a tab stop");

  // Read before the press it is about, after the fields, and above the terms of
  // publishing — which must stay the last words before the button they cost.
  const order = documentOrder(document).map((node) => node.getAttribute?.("id") || "");
  const at = (name) => order.indexOf(name);
  assert.ok(at("post-storage-scope") >= 0,
    `the composer no longer renders the storage block: ${order.filter(Boolean).join(" ")}`);
  assert.ok(at("post-storage-scope") < at("post-submit"),
    "the storage block is read after the control that publishes");
  assert.ok(at("post-author") < at("post-storage-scope"),
    "the storage block moved above the fields whose post it is about");
  assert.ok(at("post-storage-scope") < at("post-consequence"),
    "the storage block parted the terms of publishing from the button they are about");

  // And the sentence this change may not touch still renders, in its own bytes,
  // exactly once on the whole page.
  assert.equal(textOf(id("post-consequence")), PUBLISH_CONSEQUENCE,
    "the terms of publishing were reworded by a change that may only add beside them");
  assert.equal(textOf(document.querySelector("body")).split(PUBLISH_TERMS).length - 1, 1,
    "“public and cannot be edited or deleted” is not on the rendered page exactly once");
  assert.equal(document.querySelectorAll(".publish-consequence").length, 1);
});
