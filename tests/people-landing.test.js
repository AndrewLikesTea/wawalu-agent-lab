// People, driven as a page: the order a reader meets the controls in, the view
// they land on when they followed Social's "Open People" pointer and asked for
// nobody in particular, and what changing the picker does.
//
// tests/profile.test.js covers the pure core and the render layer. This boots
// the shipped markup with the shipped wiring, because the defect this page had
// was not in either half on its own: the picker rendered correctly, below a
// conclusion about a name nobody had chosen.
//
// The feed is built here rather than committed as a fixture, so a change to the
// bundled demo posts can never quietly decide what these tests assert.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, textOf, tabSequence, pressKey, pressTab } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { bootSocial } from "./support/social-paint-arrival.js";

const PAGE_URL = new URL("../src/profile.html", import.meta.url);
const SEED_ROUTE = "/social-demo-data.json";
const LIVE_ROUTE = "/api/social-posts?limit=100";

const image = (name) => ({ src: `/media/${name}.svg`, alt: `A drawing signed ${name}`, width: 1200, height: 900 });

const seedPost = (id, author, { withImage = true } = {}) => ({
  id,
  author,
  body: `${id} from ${author}`,
  caption: null,
  createdAt: `2026-07-${id.slice(-2)}T09:00:00.000Z`,
  likes: 0,
  comments: 0,
  ...(withImage ? { image: image(author) } : {}),
});

// Zed leads on image posts; Bea has one; Ari has posted, but never a picture.
// Alphabetical order and image-post order therefore disagree, which is the only
// way to tell a landing rule that counts images from one that sorts names.
const SEED_FEED = {
  posts: [
    seedPost("p-11", "Ari", { withImage: false }),
    seedPost("p-12", "Zed"),
    seedPost("p-13", "Bea"),
    seedPost("p-14", "Zed"),
  ],
};

// Document order, the same pre-order walk a browser reads the page in.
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

async function people({ search = "", storage = {}, live = { posts: [] }, seed = SEED_FEED } = {}) {
  const page = await loadPage(PAGE_URL, {
    storage,
    location: { search },
    routes: { [SEED_ROUTE]: seed, [LIVE_ROUTE]: live },
  });
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0; // The page's 30-second refresh must not outlive the test.
  const replaced = [];
  globalThis.window.history = { pushState: (...args) => replaced.push(args) };
  await importPageModule("/profile-page.js");
  const { document } = page;
  await waitFor(() => document.documentElement.dataset.shiplogProfile === "ready", "the first load settles");
  return {
    document,
    replaced,
    storage: page.storage,
    navigations: page.navigations,
    picker: document.querySelector("#profile-author"),
    restore() { globalThis.setInterval = savedInterval; page.restore(); },
  };
}

// The picker's own chips, in the order a reader tabs through them. The harness
// rejects descendant selectors, so this reads the container's children rather
// than querying "#profile-author button".
const chips = (page) => page.picker.children.filter((node) => node.tagName === "BUTTON");
const chipTexts = (page) => chips(page).map((chip) => textOf(chip));
const selectedChip = (page) => chips(page).find((chip) => chip.getAttribute("aria-pressed") === "true") ?? null;
const chipFor = (page, name) => chips(page).find((chip) => chip.dataset.author === name);

// The results panel's heading, which is also that section's accessible name.
const resultsHeading = (document) => textOf(document.querySelector("#grid-title"));
// What the heading says the name is not, in its own visible words (#3207).
const Q = "(unverified display name, not a profile or account)";

// The tiles the grid actually drew. Counted, never assumed: the whole point of
// the heading's number is that it agrees with this.
const tileCount = (document) => document.querySelectorAll(".profile-tile").length;

// The regions that speak to the reader on the page. The two polite live regions
// inside the panel are left out on purpose: an announcement has no page around
// it to borrow context from, so it may restate what the page already shows.
const spokenRegions = (document) => [
  textOf(document.querySelector(".profile-identity")),
  textOf(document.querySelector(".section-heading")),
  textOf(document.querySelector("#profile-grid")),
];

// #2883. Rendered text, after real tiles: the authored markup pre-renders
// copy, so a check made before the grid draws describes a page nobody reads.
test("the Shiplog asks are read after the filter, the image posts and the publishing paths", async () => {
  const page = await people();
  try {
    const { document } = page;
    await waitFor(() => drawnTiles(document).length > 0, "the grid drew real tiles");
    // #3367: the site header's demonstration action is global chrome above every
    // reviewed page; this pins the page's own asks, so the header is left out.
    const text = textOf(document).replace(textOf(document.querySelector(".site-header")), "");
    // The heading's words follow the selection, so it is read off the heading.
    const heading = textOf(document.querySelector("#grid-title")).trim();
    assert.match(heading, /image posts/i);
    const toolEnd = text.indexOf("Write a post on Social");
    for (const tool of ["Filter image posts by display name", heading, "Write a post on Social"])
      assert.ok(text.indexOf(tool) >= 0, `${tool} is not on the page`);
    for (const ask of ["A person on the Wawalu team replies by email","Request a Shiplog demonstration", "Discuss a Shiplog pilot"]) {
      const at = text.indexOf(ask);
      assert.ok(at > text.indexOf("Filter image posts by display name"), `${ask} is read before the filter`);
      assert.ok(at > text.indexOf(heading), `${ask} is read before the Image posts heading`);
      assert.ok(at > toolEnd, `${ask} is read before the publishing paths`);
    }
    // #3231: the footer names its form once; the asks land on it directly.
    assert.equal(text.indexOf("Shiplog follow-up request"), -1);
    assert.equal(document.querySelector("#ask-about-shiplog-demo").getAttribute("href"), "#site-footer-intent-demo");
    assert.equal(document.querySelectorAll("#site-footer-panel").length, 1);
  } finally {
    page.restore();
  }
});

test("the picker is read and reached before the name, the count, and the results", async () => {
  const page = await people();
  try {
    const { document } = page;
    const order = documentOrder(document);
    const at = (selector) => order.indexOf(document.querySelector(selector));

    // Real markup order, not a repositioning: the control that chooses whose
    // posts these are comes before every element that reports the answer.
    for (const selector of ["#profile-author-label", "#profile-author", "#profile-author-hint"]) {
      assert.ok(at(selector) < at(".profile-identity"), `${selector} still renders after the persona header`);
      assert.ok(at(selector) < at(".list-panel"), `${selector} still renders after the results`);
    }
    assert.ok(at("#profile-author") < at("#profile-name"));
    assert.ok(at("#profile-author") < at("#profile-summary"));
    assert.ok(at("#profile-author") < at("#profile-grid"));

    // The introduction and creation links lead into the display-name filters. Before
    // them, the lab identity line's route to Shiplog is read with the
    // introduction (#2864). The Shiplog asks (#2807) close the page instead
    // (#2883): they begin the footer, after every tool control.
    const inMain = tabSequence(document).filter((element) => element.closest("#main-content"));
    assert.equal(inMain[0].parentNode.getAttribute("id"), "lab-identity");
    assert.deepEqual(inMain.slice(1, 3).map((element) => element.id), ["profile-create-social", "profile-create-paint"]);
    assert.deepEqual(inMain.slice(3, 6).map((element) => element.dataset.author), ["Ari", "Bea", "Zed"]);
    assert.deepEqual(tabSequence(document).filter((element) => element.closest("footer")).slice(0, 2).map((element) => element.id),
      ["ask-about-shiplog-demo", "ask-about-shiplog-pilot"]);
    for (const chip of chips(page))
      assert.equal(chip.getAttribute("tabindex"), null, "the order is markup order, not a tabindex trick");
  } finally {
    page.restore();
  }
});

// What the grid holds, then what a display name is (#3144): a label on a post,
// not a profile or account. A page called People reads as a directory of
// profiles, so this is said beside the filter label. That nobody verifies a
// name is said once, in the feed note, in Social's words (#3278).
const NOT_A_PROFILE = "A display name is a label on a post, not a profile or account.";
const NOT_VERIFIED = "Display names are not verified, and more than one publisher can use the same one.";
const SOCIAL_CAVEAT = "Nobody owns or verifies a display name, and anyone can publish under any name.";
const PICKER_HINT = "The list below shows only the image posts published under the selected display name. " +
  NOT_A_PROFILE;

// Read off the hydrated page, after real tiles: the authored markup pre-renders
// the hint, so a text wait would return before anything drew.
test("a first-time visitor learns a display name is not a profile before any post or result", async () => {
  const page = await people();
  try {
    const { document } = page;
    await waitFor(() => drawnTiles(document).length > 0, "the grid drew real tiles");
    const text = textOf(document);
    const firstTile = textOf(drawnTiles(document)[0]);
    // One caveat, worded like Social's feed note; the filter help's old variant
    // is gone.
    assert.equal(text.split(SOCIAL_CAVEAT).length - 1, 1, "People does not say Social's display-name caveat exactly once");
    assert.equal(text.split(NOT_VERIFIED).length - 1, 0, "People still carries a second, differently worded caveat");
    for (const claim of [NOT_A_PROFILE]) {
      assert.equal(text.split(claim).length - 1, 1, `the page does not say once: ${claim}`);
      const at = text.indexOf(claim);
      assert.ok(at > text.indexOf("Filter image posts by display name"), `${claim} is read before the filter it explains`);
      assert.ok(at < text.indexOf(textOf(document.querySelector("#profile-name"))), `${claim} is read after the result line`);
      assert.ok(at < text.indexOf(firstTile), `${claim} is read after the first post`);
    }
    // In markup order too: the hint sits inside the filter group, ahead of the
    // results, and it is the group's first description.
    const order = documentOrder(document);
    const at = (selector) => order.indexOf(document.querySelector(selector));
    assert.ok(at("#profile-author-hint") < at("#profile-grid"));
    assert.ok(at("#profile-author-hint") < at("#profile-author"));
    assert.equal(document.querySelector("#profile-name-picker").getAttribute("aria-describedby").split(" ")[0],
      "profile-author-hint");
    // The hint is read, not reached: no tab stop of its own, and no new word for
    // the concept.
    assert.equal(document.querySelector("#profile-author-hint").getAttribute("tabindex"), null);
    assert.doesNotMatch(textOf(document.querySelector("#profile-author-hint")), /username|handle|\bauthor\b|published as/i);
  } finally {
    page.restore();
  }
});

// The reported defect, both halves of it: the sentence attached to the picker
// defined "display name" instead of saying what pressing an entry does, and the
// line over the grid reported the page's own state — "People is filtered to
// Ari." — instead of what a visitor could see, which is a number of pictures
// under a name they chose.
test("the picker says what choosing a name does, and the line over the grid says what it did", async () => {
  const page = await people();
  try {
    const { document } = page;
    // Read after hydration, not off the served markup: this page pre-renders
    // filter copy, so the sentence has to survive the render that fills the
    // picker beside it.
    // One sentence (#2657): the imperative restatement that followed it said
    // the same fact a second time, beside a control whose own label had already
    // said it.
    assert.equal(textOf(document.querySelector("#profile-author-hint")), PICKER_HINT);

    // Zed is the landing name and has two pictures. The number is the tiles on
    // screen, not the size of the feed behind them: four posts are loaded here.
    assert.equal(document.querySelectorAll(".profile-tile").length, 2);
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 2 image posts published as Zed, all example posts.");

    // One image post, said in the singular, on the path a visitor actually
    // takes: the chooser, not a first paint.
    chipFor(page, "Bea").click();
    assert.equal(document.querySelectorAll(".profile-tile").length, 1);
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 1 image post published as Bea, an example post.");

    // And a name with nothing under it says so in the same voice, above the
    // empty state that still carries what to do about it.
    chipFor(page, "Ari").click();
    assert.equal(document.querySelectorAll(".profile-tile").length, 0);
    assert.equal(textOf(document.querySelector("#profile-name")), "Ari has no image posts yet.");
    assert.match(textOf(document.querySelector("#profile-feed-status")),
      /The display name “Ari” has no image posts yet\.Choose another display name/);

    // The retired sentence is gone from every render path, not just the first
    // one, and no page state brings it back.
    for (const name of ["Zed", "Bea", "Ari"]) {
      chipFor(page, name).click();
      const main = textOf(document.getElementById("main-content"));
      assert.equal(main.includes("People is filtered to"), false,
        `the retired filter sentence is still rendered under ${name}`);
      assert.equal(main.includes("is the current filter"), false,
        `the picker defines the filter as itself under ${name}`);
      // And the sentence that says what the grid holds stays put while the
      // selection moves: it explains the control, not one name's results. One
      // sentence in every state, too — no render path writes the imperative
      // restatement back (#2657). The empty state's own "Choose another display
      // name" link is a different thing: it is an action, at the point where a
      // reader has nothing to read.
      assert.equal(textOf(document.querySelector("#profile-author-hint")), PICKER_HINT,
        `the picker hint lost its explanation under ${name}`);
      assert.doesNotMatch(main, /Choose another display name to update the image-(post|page) list/,
        `the picker hint restates itself under ${name}`);
    }
    // The ordering label is untouched by all of it, in its own words and its own
    // place above the list.
    assert.equal(textOf(document.querySelector("#profile-order")), "Newest first");
  } finally {
    page.restore();
  }
});

test("a first-time visitor lands on a display name that has image posts", async () => {
  const page = await people();
  try {
    const { document } = page;
    // Zed has the most image posts; Ari sorts first and has none. Landing on Ari
    // is the reported defect — a verdict about an empty name nobody chose.
    assert.equal(selectedChip(page)?.dataset.author, "Zed");
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 2 image posts published as Zed, all example posts.",
      "the header names someone other than the picker's own value");
    assert.match(textOf(document.querySelector(".profile-role")),
      /^On any other post,[\s\S]*anyone can publish under any name\.$/,
      "the display-name caveat is not the general one");
    assert.equal(textOf(document.querySelector(".profile-role")).includes("Zed"), false,
      "the caveat spends a third visible copy of the display name");
    // The scope is the tagline's to state, once, and the intro under it carries
    // the link. This paragraph and the eyebrow over the grid both used to
    // restate the rule in their own words.
    assert.equal(textOf(document.querySelector("#page-tagline")),
      "See the image posts from Social: every Social post that carries an image, shown one display name at a time.");
    assert.match(textOf(document.querySelectorAll(".profile-lede")[1]),
      /^Open Social when you want the Social feed, including posts with no image\./);
    // And it names the control that does it, in the words printed on the tile,
    // rather than telling a reader to "select a post" and leaving them to guess
    // what part of one is selectable.
    assert.match(textOf(document.querySelectorAll(".profile-lede")[1]),
      /Select Open post to see a post on its own page, then select Copy link to this post to share it\./);
    // One sharing instruction on the page, naming the post page's own control
    // in the words Social and the post page use (#3374).
    const mainText = textOf(document.querySelector("#main-content"));
    assert.equal(mainText.split("Copy link to this post").length - 1, 1,
      "People gives more or fewer than one sharing instruction");
    assert.equal(mainText.includes("a link you can share"), false, "People's retired sharing promise is back");
    // What a reader who scrolled straight to the grid meets: the heading counts
    // image posts, the eyebrow above it orders them. Neither repeats the other.
    const panelHeading = document.querySelector(".list-heading");
    assert.equal(textOf(panelHeading.querySelectorAll(".eyebrow")[0]), "Newest first");
    assert.match(textOf(document.querySelector("#profile-summary")), /^2 image posts/);
    assert.equal(document.querySelectorAll(".profile-tile").length, 2);
    assert.equal(document.querySelectorAll(".empty-state").length, 0);
    // A default is not a choice: nothing was written on the reader's behalf.
    assert.equal(page.storage.getItem("shiplog.social.author"), null);
    assert.equal(page.replaced.length, 0);
  } finally {
    page.restore();
  }
});

// The waiting copy is People's own — the image posts under the selected display
// name — and it is copy for a wait, so it must not outlive one. It used to be
// Social's old whole-feed loading message, which announced the whole feed on the
// page that tells a reader to open Social when they want it, and was the first
// thing a screen reader read here.
test("no placeholder is still announcing a load once the posts are on screen", async () => {
  const page = await people();
  try {
    const { document } = page;
    assert.equal(tileCount(document), 2, "the settled page has no posts, so nothing replaced the placeholders");
    const settled = [...spokenRegions(document), textOf(document.querySelector(".feed-connection"))];
    for (const text of settled) {
      assert.doesNotMatch(text, /Loading/, "a loading placeholder outlived the posts it stood in for");
    }
    // Replaced by what the reader was waiting for, not merely emptied.
    assert.match(textOf(document.querySelector("#profile-summary")), /^2 image posts/);
    assert.equal(textOf(document.querySelector("#profile-status")), "New image posts appear here without reloading the page.");

    // And a name switch re-renders those regions rather than dropping back to a
    // placeholder — the state the old copy was wrong in twice over.
    chipFor(page, "Bea").click();
    for (const text of spokenRegions(document)) assert.doesNotMatch(text, /Loading/);
    assert.match(textOf(document.querySelector("#profile-summary")), /^1 image post /);
  } finally {
    page.restore();
  }
});

// The reported defect: in about a hundred words, People told a reader what it
// shows and where the rest of the posts are three times — the intro, the
// paragraph beside the picker, and the eyebrow over the grid — and offered the
// same route into Paint twice. A first-time visitor has the rule after the
// first sentence; every telling after that is a page repeating itself.
test("People states the images-only rule once and keeps the shortcut separate from guidance", async () => {
  const page = await people();
  try {
    const main = page.document.getElementById("main-content");
    const anchors = main.querySelectorAll("a");
    const rendered = textOf(main);

    // Counted over the rendered page, hydrated, not over the source: what a
    // reader hears is what the module wrote, not what the markup shipped.
    assert.equal(rendered.split("including posts with no image").length - 1, 1,
      "the intro's rule is stated more than once in the main content");
    assert.doesNotMatch(rendered, /This view shows image posts only/);
    assert.doesNotMatch(rendered, /posts without images are on Social/);
    // The ordering label orders, and stops there: it used to carry the rule as
    // a tail on the end of it.
    assert.equal(textOf(main.querySelector(".list-heading").querySelectorAll(".eyebrow")[0]), "Newest first");

    // Three routes to Social, and they go to different places for different
    // reasons: the intro's states the rule and opens the whole feed, the
    // picker's opens that feed already filtered to the display name being read
    // (#2193), and the helper beside the grid opens the composer, because
    // publishing is the one thing People cannot do. The helper states the
    // conditions of publishing rather than linking to them (#2484). None is a
    // spare copy of another, so each is pinned to its own sentence, its own
    // destination and its own words.
    const toSocial = anchors.filter((anchor) => (anchor.getAttribute("href") ?? "").startsWith("/social.html"));
    assert.equal(toSocial.length, 4, "the main content changed how many times it routes to Social");
    assert.equal(toSocial.shift().id, "profile-create-social");
    assert.equal(toSocial[1].getAttribute("href"), "/social.html");
    assert.equal(toSocial[1].parentNode?.classList?.contains("profile-lede"), true,
      "the link to the whole feed is not in the sentence that states the rule");
    // The filtered route names the display name it carries and nothing else: the
    // rule it depends on is the intro's, counted once above.
    assert.equal(toSocial[0].getAttribute("href"), "/social.html?author=Zed");
    assert.equal(textOf(toSocial[0]), "View all posts by Zed");
    assert.equal(toSocial[0].parentNode?.getAttribute("id"), "profile-social-route",
      "the filtered route to Social is not the link the picker draws");
    assert.equal(toSocial[2].getAttribute("href"), "/social.html#post-form");
    assert.equal(textOf(toSocial[2]), "Write a post on Social");
    assert.equal(toSocial[2].parentNode?.classList?.contains("feed-create"), true,
      "the route to the composer is not in the helper beside the grid");

    // One route into Paint in the guidance, beside the pictures that prompt it,
    // plus the hero's compact shortcut. Since #3380 both carry the one name the
    // page uses for that control, so they are told apart by id, not by words.
    const toPaint = anchors.filter((anchor) => textOf(anchor).startsWith("Create or open an image in Paint"));
    assert.deepEqual(toPaint.map((anchor) => anchor.getAttribute("id")),
      ["profile-create-paint", "profile-paint-route"],
      "the main content offers Paint other than as the hero shortcut and the guidance route");
    for (const link of toPaint) {
      assert.equal(textOf(link), "Create or open an image in Paint (opens in a new tab)");
      assert.equal(link.getAttribute("target"), "_blank");
      assert.equal(link.getAttribute("rel"), "noopener");
    }
  } finally {
    page.restore();
  }
});

test("an address-supplied name wins even when it has no image posts", async () => {
  for (const [how, options] of [
    ["a shared link", { search: "?author=Ari" }],
  ]) {
    const page = await people(options);
    try {
      const { document } = page;
      assert.equal(selectedChip(page)?.dataset.author, "Ari", `${how} did not survive the landing default`);
      assert.equal(textOf(document.querySelector("#profile-name")), "Ari has no image posts yet.");
      assert.equal(document.querySelectorAll(".profile-tile").length, 0);
      assert.equal(document.querySelectorAll(".empty-state").length, 1);
      const status = document.querySelector("#profile-feed-status");
      assert.equal(status.hidden, false);
      assert.equal(document.querySelectorAll("#profile-feed-status").length, 1);

      chipFor(page, "Zed").click();
      assert.equal(document.querySelectorAll(".profile-tile").length, 2);
      assert.equal(status.hidden, true, "switching from an empty author hides the stale status");
      assert.equal(textOf(status), "", "empty guidance cannot survive beside another author's posts");
    } finally {
      page.restore();
    }
  }
});

test("People uses one status node for loading, error, and recovery to live posts", async (t) => {
  const routes = { [SEED_ROUTE]: { posts: [] } };
  const page = await loadPage(PAGE_URL, { routes });
  const savedInterval = globalThis.setInterval;
  let refresh;
  globalThis.setInterval = (callback) => { refresh = callback; return 0; };
  t.after(() => { globalThis.setInterval = savedInterval; page.restore(); });

  const status = page.document.querySelector("#profile-feed-status");
  assert.equal(textOf(status), "Image posts are loading. Each one was published on Social.");
  assert.equal(page.document.querySelectorAll("#profile-feed-status").length, 1);

  await importPageModule("/profile-page.js");
  await waitFor(() => page.document.documentElement.dataset.shiplogProfile === "ready", "the failed first load settles");
  assert.equal(status.querySelectorAll(".empty-state-error").length, 1);
  assert.match(textOf(status), /Image posts could not be loaded/);
  // The retry control says what it retries. "Try again" is announced as two
  // words with no object, on a page that carries a second control acting on the
  // same grid.
  assert.match(textOf(status), /Retry loading image posts/);
  const retry = status.querySelector(".feed-status-action");
  assert.equal(retry.tagName, "BUTTON");
  assert.equal(textOf(retry), "Retry loading image posts");
  assert.equal(retry.disabled, false, "the one control that can act here is out of the tab order");

  routes[LIVE_ROUTE] = { posts: [{
    id: "live-image", author: "Mina", content: "Recovered.", timestamp: "2026-07-18T12:00:00.000Z",
    image_url: "/media/Mina.svg", image_alt: "A drawing signed Mina", image_width: 1200, image_height: 900,
  }] };
  await refresh();
  assert.equal(page.document.querySelectorAll(".profile-tile").length, 1);
  assert.equal(status.querySelector(".profile-load-message").hidden, true);
  assert.equal(textOf(status), "Reload image posts");
});

test("every entry says how many image posts that display name has, and which one is showing", async () => {
  const page = await people();
  try {
    // The count is the button's own text, so it is the accessible name too — a
    // reader picking by keyboard hears it, and nothing here is decoration.
    // Singular for exactly one; a bare zero only for a name the feed answered
    // zero for. Zed is selected, and says so in words rather than in colour.
    assert.deepEqual(chipTexts(page), [
      "Display name: Ari · 0 image posts",
      "Display name: Bea · 1 image post",
      "✓ Current filter — Display name: Zed · 2 image posts",
    ]);
    // The value stays the bare display name: the label is for the reader, the
    // data attribute is what the page filters and links by.
    assert.deepEqual(chips(page).map((chip) => chip.dataset.author), ["Ari", "Bea", "Zed"]);
    // Present on every entry, not only the pressed one.
    assert.deepEqual(chips(page).map((chip) => chip.getAttribute("aria-pressed")), ["false", "false", "true"]);
    // The mark is a character and a word, so the distinction survives greyscale.
    assert.equal(chipTexts(page).filter((text) => text.includes("✓ Current filter —")).length, 1);
    // A name with nothing to show is still selectable — its count is the thing
    // that tells the reader it is empty.
    assert.equal(chips(page)[0].hasAttribute("disabled"), false);
  } finally {
    page.restore();
  }
});

test("the counts on the picker are the rows the grid draws, name by name", async () => {
  // The two halves cannot disagree because they are the same derivation: walk
  // every entry, select it, and check the grid against the number the chip
  // claimed before anything was clicked.
  const page = await people();
  try {
    const { document } = page;
    const claimed = new Map(chipTexts(page).map((text) => {
      const [, name, count] = text.match(/(?:✓ Current filter — )?Display name: (.+) · (\d+) image posts?$/);
      return [name, Number(count)];
    }));
    assert.deepEqual([...claimed], [["Ari", 0], ["Bea", 1], ["Zed", 2]]);

    for (const [name, count] of claimed) {
      chipFor(page, name).click();
      assert.equal(document.querySelectorAll(".profile-tile").length, count,
        `the picker promised ${count} image posts for ${name} and the grid drew something else`);
      // And the identity line states that same number in words, name by name,
      // so a chip, the tiles and the sentence over them cannot disagree.
      assert.equal(textOf(document.querySelector("#profile-name")),
        count === 0
          ? `${name} has no image posts yet.`
          // Every post in this fixture is seeded sample content, so the whole
          // grid is invented and the line says so after the count (#2597).
          : `Showing ${count} image post${count === 1 ? "" : "s"} published as ${name}`
            + `${count === 1 ? ", an example post" : ", all example posts"}.`);
    }
  } finally {
    page.restore();
  }
});

test("the results heading names the display name and counts the tiles under it", async () => {
  // Walk every display name the picker offers, including the one with nothing to
  // show, and read the heading's own number back against the tiles the grid drew
  // in the same render. Nothing here is a literal that happens to match the
  // fixture: the expected count is counted off the page.
  const page = await people();
  try {
    const { document } = page;
    for (const name of ["Ari", "Bea", "Zed"]) {
      chipFor(page, name).click();
      const heading = resultsHeading(document);
      const stated = heading.match(/^(.+) · (\d+) (image posts?) \((.+)\)$/);
      assert.ok(stated, `the heading states no name and no count: ${heading}`);
      assert.equal(stated[1], name, `the heading names someone other than the display name showing: ${heading}`);
      // #3207: after every filter change the heading still says, in visible
      // text, that the name is unverified and not a profile or account.
      assert.equal(`(${stated[4]})`, Q, heading);
      // The primary result message names the same display name, empty or not
      // (Ari has none, Bea and Zed have some), from the one existing node.
      assert.match(textOf(document.querySelector("#profile-name")), new RegExp(`\\b${name}\\b`));
      assert.equal(document.querySelectorAll("#profile-name").length, 1);
      const order = documentOrder(document);
      assert.ok(order.indexOf(document.querySelector("#grid-title")) < order.indexOf(document.querySelector("#profile-grid")),
        "the heading follows the collection it names");
      assert.equal(document.querySelector("#grid-title").tagName.toLowerCase(), "h2");
      const drawn = tileCount(document);
      assert.equal(Number(stated[2]), drawn, `the heading claimed ${stated[2]} and the grid drew ${drawn}`);
      // Social's own pluralisation: the singular only for exactly one.
      assert.equal(stated[3], drawn === 1 ? "image post" : "image posts", heading);
    }
    // Zed's two, spelled out, so the phrasing itself is pinned and not only the
    // arithmetic — and the ordering stays the eyebrow's to state, once.
    chipFor(page, "Zed").click();
    assert.equal(resultsHeading(document), `Zed · 2 image posts ${Q}`);
    assert.equal(tileCount(document), 2);
    const ordering = textOf(document.querySelector(".section-heading")).match(/newest first/gi) ?? [];
    assert.equal(ordering.length, 1, "the results panel states the ordering more than once");
  } finally {
    page.restore();
  }
});

test("a name whose posts are all gone is offered the publishing flow", async () => {
  // Bea's one image post is removed from the live feed and shadowed out of the
  // seed by an id-matching text post, so this is a real, answered zero rather
  // than a name the store has never heard of.
  const page = await people({
    live: { posts: [{ id: "p-13", author: "Bea", content: "p-13 from Bea", timestamp: "2026-07-13T09:00:00.000Z" }] },
  });
  try {
    const { document } = page;
    assert.equal(chipTexts(page).includes("Display name: Bea · 0 image posts"), true, chipTexts(page).join(" / "));
    chipFor(page, "Bea").click();
    assert.equal(document.querySelectorAll(".profile-tile").length, 0);
    // One region, and it is the filtered one: other display names in this feed
    // do have image posts, so the reader has narrowed a full feed to nothing
    // rather than arrived at a site with nothing on it. Different news, so
    // different words and a different recovery — the reset, not Paint.
    assert.equal(document.querySelectorAll(".empty-state").length, 1);
    const panel = document.querySelector(".empty-state");
    assert.equal(document.querySelectorAll(".empty-state-filtered").length, 0);
    assert.equal(textOf(panel), "The display name “Bea” has no image posts yet.Choose another display nameClear selection and show all display namesWrite a post on Social");
    assert.equal(panel.querySelectorAll("a")[0].getAttribute("href"), "#profile-name-picker");
  } finally {
    page.restore();
  }
});

test("an empty display name is named in prose once and counted once", async () => {
  // A name the feed has never carried: total posts and image posts are both
  // zero. Each region says its own thing about that once — the identity line in
  // prose, the results heading as the count of the panel it names — and no
  // region repeats another's wording.
  const page = await people({ search: "?author=Nova" });
  try {
    const { document } = page;
    assert.equal(selectedChip(page)?.dataset.author, "Nova");
    const spoken = spokenRegions(document);
    const statements = spoken.flatMap((text) => text.match(/No image posts under this display name yet|\d+ image posts?/g) ?? []);
    assert.deepEqual(statements, ["0 image posts", "No image posts under this display name yet"],
      `the page states the same thing twice: ${statements.join(" / ")}`);
    // The named wording survives in the polite announcement only, which has no
    // page around it to borrow a subject from.
    assert.equal(spoken.filter((text) => text.includes("hasn’t posted an image yet")).length, 0);
    assert.equal(textOf(document.querySelector("#profile-announcer")), "The display name “Nova” has no image posts yet.");
    // An answered zero, in the same words a populated name gets, and it is the
    // heading that carries it: a reader entering the results region is told
    // whose posts are missing rather than that some feature is empty.
    assert.equal(resultsHeading(document), `Nova · 0 image posts ${Q}`);
    assert.equal(tileCount(document), 0);
    // Deleted, not hidden: no count chip survives anywhere in the panel.
    assert.equal(document.querySelectorAll("#profile-count").length, 0);
    assert.equal(document.querySelectorAll(".count").length, 0);
    // One region explaining the empty grid, and it is the filtered one: this
    // feed holds image posts under other display names, so it is the filter that
    // emptied the view. Guidance rather than a second telling of the count.
    assert.equal(document.querySelectorAll(".empty-state").length, 1);
    assert.equal(textOf(document.querySelector(".empty-state")), "The display name “Nova” has no image posts yet.Choose another display nameClear selection and show all display namesWrite a post on Social");
  } finally {
    page.restore();
  }
});

// A display name is publisher-supplied text — "anyone can publish under any
// name" is the sentence this page prints beside it — so this page renders
// hostile input by design, in prose, in a heading, and inside a URL.
//
// The name chosen here is a decoy route: 35 characters, so the API's own
// 60-character author limit (MAX_SOCIAL_AUTHOR_LENGTH, src/social-posts-api.js)
// would accept it, and shaped to impersonate the page's one link to Social. If
// any of these landed as markup instead of text, the page would
// offer a reader a second "Social" link pointing somewhere else, in the exact
// spot the copy tells them to go for the posts this view leaves out.
//
// This is the value half of that defence — the name arrives whole, and encoded
// where it lands in a URL. The render half, that every one of these is written
// through textContent and never innerHTML, is pinned at the source in
// tests/profile.test.js, because the page harness parses no markup and so could
// not tell a text node from a parsed one.
const DECOY_NAME = '<a href="//evil.example">Social</a>';

test("a display name that is markup is rendered as text and forges no second route", async () => {
  const page = await people({ search: `?author=${encodeURIComponent(DECOY_NAME)}` });
  try {
    const { document } = page;
    // Whole and literal in the results heading and in the active-filter chip —
    // the two visible elements this region spends on the display name, and both
    // of the places the name still lands as text. Parsed markup would have left
    // only the anchor's own text behind.
    assert.equal(resultsHeading(document), `${DECOY_NAME} · 0 image posts ${Q}`);
    assert.equal(textOf(document.querySelector("#profile-name")), `${DECOY_NAME} has no image posts yet.`);
    // The header block the name is written into holds no link at all, so a
    // forged one would be the only anchor in it. The page's one route to Social
    // is the intro's, above it, and the name never reaches that sentence.
    assert.equal(document.querySelector(".profile-identity").querySelectorAll("a").length, 0);
    assert.equal(document.querySelector(".profile-role").querySelectorAll("a").length, 0);
    const routes = document.querySelectorAll(".profile-lede")[1].querySelectorAll("a");
    assert.equal(routes.length, 1);
    assert.equal(routes[0].getAttribute("href"), "/social.html");
    assert.equal(textOf(routes[0]), "Social");
    // The one place the name is written into an attribute rather than a text
    // node. Percent-encoded by URLSearchParams, so the quotes in it cannot end
    // the attribute, and the route is still this site's Paint editor.
    const paint = document.querySelector("#profile-paint-route").getAttribute("href");
    assert.doesNotMatch(paint, /["'<>]/, "the display name reached the href unencoded");
    assert.equal(new URL(paint, "https://shiplog.test").pathname, "/paint/");
    assert.equal(new URL(paint, "https://shiplog.test").searchParams.get("author"), DECOY_NAME);
  } finally {
    page.restore();
  }
});

test("choosing another name updates the page in place and writes the URL without changing publishing identity", async () => {
  for (const key of [" ", "Enter"]) {
    const page = await people();
    try {
      const { document } = page;
      // Keyboard alone: no click, no pointer, and no keydown handler of our own
      // — a real button is what makes Space and Enter both press it.
      chipFor(page, "Bea").focus();
      assert.equal(document.activeElement?.dataset.author, "Bea");
      pressKey(document, key);

      assert.equal(selectedChip(page)?.dataset.author, "Bea", `${key} did not select`);
      // Focus stays on the display name that was just chosen, even though the
      // chips were rebuilt around it.
      assert.equal(document.activeElement?.dataset.author, "Bea");
      assert.equal(textOf(document.querySelector("#profile-name")), "Showing 1 image post published as Bea, an example post.");
      assert.equal(textOf(document.querySelector(".profile-role")).includes("Bea"), false);
      assert.match(textOf(document.querySelector("#profile-summary")), /^1 image post /);
      assert.equal(document.querySelectorAll(".profile-tile").length, 1);
      assert.equal(page.navigations.length, 0);
      assert.equal(page.storage.getItem("shiplog.social.author"), null, "filtering must not change the remembered publishing name");
      assert.deepEqual(page.replaced.at(-1)?.[2], "/profile.html?author=Bea");
      assert.equal(document.querySelector("#profile-paint-route").href, "/paint/?from=profile&author=Bea");
    } finally {
      page.restore();
    }
  }
});

test("selecting with the pointer moves the heading, list, and URL together", async () => {
  const page = await people();
  try {
    const { document } = page;
    chipFor(page, "Bea").click();

    assert.equal(selectedChip(page)?.dataset.author, "Bea");
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 1 image post published as Bea, an example post.");
    assert.match(textOf(document.querySelector("#profile-summary")), /^1 image post /);
    assert.equal(document.querySelectorAll(".profile-tile").length, 1);
    // In place: the selection is carried in the URL without changing the
    // browser's remembered publishing name.
    assert.equal(page.navigations.length, 0);
    assert.equal(page.storage.getItem("shiplog.social.author"), null, "filtering must not change the remembered publishing name");
    assert.deepEqual(page.replaced.at(-1)?.[2], "/profile.html?author=Bea");
    // The route into Paint follows the selection, so its back link returns here.
    assert.equal(document.querySelector("#profile-paint-route").href, "/paint/?from=profile&author=Bea");
  } finally {
    page.restore();
  }
});

// #3058: a tab or heading that said only "People" read as a directory of
// accounts. Both now say what the page holds, and keep saying it once the page
// has hydrated: profile-page.js rewrites the tab title on boot.
test("the tab and the heading say People shows public image posts from Social", async () => {
  const TITLE = "People · public image posts from Social · Wawalu Lab";
  const HEADING = "People: public image posts from Social";
  const html = await readFile(PAGE_URL, "utf8");
  assert.ok(html.includes(`<title>${TITLE}</title>`), "the shipped markup carries the new title");

  const page = await people();
  try {
    const { document } = page;
    assert.equal(document.title, TITLE);
    const headings = document.querySelectorAll("h1");
    assert.equal(headings.length, 1);
    assert.equal(textOf(headings[0]), HEADING);
    // The heading names the content, not an action: People is not where you publish.
    assert.doesNotMatch(HEADING, /publish/i);
  } finally {
    page.restore();
  }

  // No width hides or cuts the heading: every rule that can reach it, inside a
  // media query or not, only sizes and wraps it.
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  for (const [, selector, body] of css.matchAll(/([^{}]*)\{([^}]*)\}/g)) {
    if (!/(^|[\s,>])h1\b|#page-title|\.hero-profile/.test(selector)) continue;
    assert.doesNotMatch(body, /display:\s*none|visibility:\s*hidden|text-overflow|line-clamp|white-space:\s*nowrap|overflow:\s*hidden/,
      `"${selector.trim()}" hides or truncates the People heading`);
  }
});

test("a page whose posts have not landed exposes no options and one availability helper", async () => {
  // The frame the page really has: the seed has named the display names, the
  // live feed has not answered, and no count is settled. The old defect this
  // guards is the honest-looking one — printing "0 image posts" for a name the
  // store simply has not been asked about yet.
  const page = await loadPage(PAGE_URL, { routes: { [SEED_ROUTE]: SEED_FEED, [LIVE_ROUTE]: { posts: [] } } });
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  globalThis.window.history = { replaceState() {} };
  const routed = globalThis.fetch;
  globalThis.fetch = (url, init) => (url === LIVE_ROUTE ? new Promise(() => {}) : routed(url, init));
  try {
    const { document } = page;
    await importPageModule("/profile-page.js");
    await waitFor(() => textOf(document.querySelector("#profile-filter-hint")), "the loading helper renders");
    const picker = document.querySelector("#profile-author");
    assert.equal(picker.children.length, 0);
    assert.equal(textOf(document.querySelector("#profile-filter-hint")),
      "This filter becomes available once the image posts finish loading.");
    assert.equal(textOf(document.querySelector("#profile-picker-note")), "");
    // Seeds stay in memory until the request settles; no results are claimed.
    const heading = resultsHeading(document);
    assert.equal(heading, "Image posts");
    assert.doesNotMatch(heading, /\d/, `the heading numbered an uncounted feed: ${heading}`);
  } finally {
    globalThis.setInterval = savedInterval;
    page.restore();
  }
});

test("a feed with no image posts at all still lands on the empty state", async () => {
  const page = await loadPage(PAGE_URL, {
    routes: {
      [SEED_ROUTE]: { posts: [seedPost("p-21", "Ari", { withImage: false })] },
      [LIVE_ROUTE]: { posts: [] },
    },
  });
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  try {
    await importPageModule("/profile-page.js");
    const { document } = page;
    await waitFor(() => document.documentElement.dataset.shiplogProfile === "ready", "the first load settles");
    // Nothing to prefer, so the old fallback stands and the page says so once.
    // One display name means no choice to make, so the picker says which name
    // the feed holds instead of drawing a single chip that reads as a choice
    // nobody made — and the name is still text on the page either way.
    const picker = document.querySelector("#profile-author");
    assert.equal(picker.children.filter((node) => node.tagName === "BUTTON").length, 0,
      "a one-name feed still drew a lone chip");
    assert.equal(textOf(picker), "Only one display name is in this feed: Ari.");
    assert.equal(document.querySelectorAll(".empty-state").length, 1);
    assert.match(textOf(document.querySelector("#profile-summary")), /^0 image posts · 1 post in total · last posted /);
  } finally {
    globalThis.setInterval = savedInterval;
    page.restore();
  }
});

/* --------------------------- one profile header --------------------------- */

// The reported defect, in DOM order: picker, initials blob, active-filter line,
// counts line, display-name paragraph, ordering label, and only then the heading
// that names what any of it is. The name arrived four times and the heading last,
// after the label that orders the list it heads.

// An element's own text, not its descendants'. textOf() reads a whole subtree, so
// counting "elements that carry the name" with it would count every ancestor of
// the one that actually prints it.
const ownText = (node) => node.children.filter((child) => child.nodeType === 3).map((child) => child.data).join("");

// Is this element, or anything above it, offscreen-only? The polite announcer is
// allowed to restate the name; it is not a visible copy of it.
function hidden(node) {
  for (let walk = node; walk; walk = walk.parentNode) {
    if (walk.classList?.contains("visually-hidden")) return true;
    if (walk.getAttribute?.("aria-hidden") === "true") return true;
  }
  return false;
}

// Every visible element in the results region that prints the display name in
// its own text. The grid is skipped: a tile's caption is the post's words, and
// in this feed a post's body legitimately contains the name that published it —
// that is content, not the page telling a reader the same thing again.
function nameCarriers(document, name) {
  const grid = document.querySelector("#profile-grid");
  const found = [];
  const visit = (node) => {
    for (const child of node.children) {
      if (child.nodeType !== 1 || child === grid) continue;
      if (!hidden(child) && ownText(child).includes(name)) found.push(child);
      visit(child);
    }
  };
  visit(document.querySelector(".list-panel"));
  return found;
}

const headingsIn = (node) => {
  const found = [];
  const visit = (current) => {
    for (const child of current.children) {
      if (child.nodeType !== 1) continue;
      if (/^H[1-6]$/.test(child.tagName)) found.push(child);
      visit(child);
    }
  };
  visit(node);
  return found;
};

test("one profile header opens the results, above the line that orders them", async () => {
  const page = await people();
  try {
    const { document } = page;
    const order = documentOrder(document);
    const at = (selector) => order.indexOf(document.querySelector(selector));

    // Reading order, top to bottom: intro, picker, profile header, ordering
    // label, posts, and the display-name caveat under all of them. The heading
    // used to be the last of those and the caveat the fourth.
    assert.ok(at(".profile-lede") < at("#profile-author"), "the intro no longer opens the page");
    assert.ok(at("#profile-author") < at("#grid-title"), "the heading is read before the picker that fills it");
    assert.ok(at("#grid-title") < at("#profile-order"), "the ordering label still precedes the heading it orders under");
    assert.ok(at("#profile-order") < order.indexOf(document.querySelectorAll(".profile-tile")[0]),
      "the ordering label is read after the posts it orders");

    // One block, not four fragments: the initials and the heading are children
    // of the same container, and that container opens the panel.
    const header = document.querySelector(".profile-identity");
    const panel = document.querySelector(".list-panel");
    assert.equal(panel.childElements[0], header, "something else opens the results region");
    assert.equal(document.querySelector("#profile-avatar").parentNode, header);
    assert.equal(document.querySelector("#grid-title").parentNode.parentNode, header);
    // The caveat is no longer one of them (issue #1789). It closes the panel
    // instead, under the grid it explains, so a first-time visitor reaches the
    // pictures without scrolling a screen of provenance first. It is still one
    // paragraph in this panel, and still not in the hero.
    assert.ok(at(".profile-role") > at("#profile-grid"),
      "the display-name caveat is still read before the posts");
    // The caveat opens that closing paragraph, straight after the "Example post"
    // sentence it qualifies; the publishing steps follow it (#2819).
    assert.equal(panel.childElements.at(-1).childElements[0].className, "profile-role hint",
      "something other than the caveat opens the paragraph that closes the results region");
    // And the hero it came from keeps no piece of it behind.
    const hero = document.querySelector(".hero-profile");
    assert.equal(hero.querySelectorAll(".profile-identity").length, 0);
    assert.equal(hero.querySelectorAll(".profile-role").length, 0);

    // The initials are decoration: announced, "AR" is a word, and the name is
    // already the heading's. This survives a picker change, because the module
    // rewrites the element on every render.
    const initials = document.querySelector("#profile-avatar");
    assert.equal(initials.getAttribute("aria-hidden"), "true");
    assert.equal(textOf(initials), "ZE");
    chipFor(page, "Bea").click();
    assert.equal(textOf(initials), "BE");
    assert.equal(initials.getAttribute("aria-hidden"), "true", "a re-render dropped the avatar's aria-hidden");
  } finally {
    page.restore();
  }
});

test("one section-level heading opens the results region, and it names the display name", async () => {
  const page = await people();
  try {
    const { document } = page;
    const headings = headingsIn(document.querySelector(".list-panel"));
    assert.deepEqual(headings.map((heading) => heading.getAttribute("id")), ["grid-title"],
      `the results region opens with ${headings.length} headings`);
    assert.equal(headings[0].tagName, "H2");
    // It is the section's accessible name too, so the region a reader enters is
    // named by the same words the header shows them.
    assert.equal(document.querySelector(".workspace").getAttribute("aria-labelledby"), "grid-title");
    assert.equal(resultsHeading(document), `Zed · 2 image posts ${Q}`);
    // The ordering label is a label, not a second heading over the same list.
    assert.equal(document.querySelector("#profile-order").tagName, "P");
  } finally {
    page.restore();
  }
});

test("the display name is visible twice in the results region, and no more", async () => {
  const page = await people();
  try {
    const { document } = page;
    for (const name of ["Zed", "Bea", "Ari"]) {
      chipFor(page, name).click();
      const carriers = nameCarriers(document, name).map((node) => node.getAttribute("id") ?? node.className);
      assert.deepEqual(carriers, name === "Ari"
        ? ["grid-title", "profile-name", "empty-title"]
        : ["grid-title", "profile-name"],
        `${name} is printed by ${carriers.length} visible elements: ${carriers.join(" / ")}`);
    }
    // The two that are left say different things about the same name: what the
    // results are, and what the reader is looking at, in a sentence.
    assert.equal(resultsHeading(document), `Ari · 0 image posts ${Q}`);
    assert.equal(textOf(document.querySelector("#profile-name")), "Ari has no image posts yet.");
    // The lines that gave up their copy still say their own thing: Ari has
    // posted, just never a picture, and the counts carry that without a name.
    assert.match(textOf(document.querySelector("#profile-summary")), /^0 image posts · 1 post in total · last posted /);
    assert.match(textOf(document.querySelector(".profile-role")), /^On any other post, whoever published it chose the name\./);
    // The announcement keeps the name, because it is heard away from the page.
    assert.match(textOf(document.querySelector("#profile-announcer")), /Ari/);
  } finally {
    page.restore();
  }
});

test("the line that orders the posts is tied to the list it orders", async () => {
  const page = await people();
  try {
    const { document } = page;
    const grid = document.querySelector("#profile-grid");
    const label = document.querySelector("#profile-order");
    // The ordering is a static statement rather than a control, so the reference
    // runs from the list to the label: a reader entering the list is told how it
    // is sorted, and the page grows no tab stop to carry the fact.
    assert.equal(grid.getAttribute("aria-describedby"), "profile-order");
    assert.equal(document.querySelectorAll("#profile-order").length, 1, "the description resolves to no element or to two");
    assert.equal(textOf(label), "Newest first");
    assert.equal(tabSequence(document).includes(label), false, "the ordering label became a tab stop");
  } finally {
    page.restore();
  }
});

test("tabbing from the top reaches the picker, then the posts under the header", async () => {
  const page = await people();
  try {
    const { document } = page;
    // Walked, not read off the markup: every stop is a real focus move made by
    // the page harness that boots the shipped markup with the shipped module.
    // The introduction's one link, the lab identity line's route to Shiplog
    // (#2864), then both creation shortcuts, then the picker.
    document.querySelectorAll("a").find((node) => node.parentNode?.getAttribute("id") === "lab-identity").focus();
    assert.equal(pressTab(document).id, "profile-create-social");
    assert.equal(pressTab(document).id, "profile-create-paint");
    const tiles = drawnTiles(document);
    const walked = [];
    // Three stops per post: publisher, Open post, then Report post. Three
    // more after the publishing paths: the Shiplog asks that close the page.
    for (let step = 0; step < 4 + tiles.length * 3 + 5; step += 1) walked.push(pressTab(document));
    assert.deepEqual(walked.slice(0, 3).map((node) => node.dataset?.author), ["Ari", "Bea", "Zed"],
      "the display-name picker must follow the introduction");
    // Then the way out of the filter the reader has just set: the selected
    // display name's whole feed on Social (#2193). It is the last stop in the
    // filter region and comes before the heading that names the results, so a
    // keyboard reader meets "here is the rest of this name" where the name is
    // chosen rather than after the pictures.
    assert.equal(walked[3].parentNode?.getAttribute("id"), "profile-social-route",
      "the route to the whole feed is not the stop after the picker");
    // Then the posts the picker just filtered — every drawn tile, in the order
    // the grid drew them — and only after them the panel's own two-step helper,
    // make the image and publish it, in the order the steps happen (#2142). The
    // helper used to take the two stops between the picker and the first post,
    // so a keyboard reader crossed an invitation to make a picture before
    // reaching a single one of the pictures they came for. The ordering label
    // sits between the picker and the posts and takes no stop of its own:
    // nothing focusable was added above the results to carry it.
    // Identity, one stop at a time: a deep comparison against a harness element
    // walks the whole parsed page.
    assert.ok(tiles.length > 0, "the grid drew no posts to tab through");
    for (const [index, tile] of tiles.entries()) {
      assert.equal(walked[5 + index * 3] === tile.querySelector(".profile-tile-link-label"), true);
      assert.equal(walked[4 + index * 3] === tile.querySelector(".profile-tile-author"), true,
        `stop ${5 + index * 3} is not post ${index + 1}, in the order the grid drew them`);
      assert.equal(walked[6 + index * 3].dataset?.postId, tile.dataset.postId,
        `the stop after post ${index + 1} is not that post's Report post button`);
    }
    assert.equal(walked[4 + tiles.length * 3].getAttribute("href"), "/social.html");
    assert.equal(walked[5 + tiles.length * 3].getAttribute("id"), "profile-paint-route");
    assert.equal(walked[6 + tiles.length * 3].getAttribute("id"), "profile-publish-route");
    // #2883: the Shiplog asks come only after the tool's own content ends.
    // #3231: the footer has no route to its own form, so the asks begin it.
    assert.deepEqual(walked.slice(7 + tiles.length * 3).map((node) => node.getAttribute("id")),
      ["ask-about-shiplog-demo", "ask-about-shiplog-pilot"]);

    // And the visual order the tab order is supposed to match: every one of
    // those stops comes after the heading, the posts come after the label, and
    // the helper comes after the posts.
    const order = documentOrder(document);
    const at = (node) => order.indexOf(node);
    assert.ok(at(document.querySelector("#profile-author")) < at(document.querySelector("#grid-title")));
    assert.ok(at(document.querySelector("#grid-title")) < at(document.querySelector("#profile-order")));
    assert.ok(at(document.querySelector("#profile-social-route")) < at(document.querySelector("#grid-title")));
    assert.ok(at(document.querySelector("#profile-order")) < at(walked[4]));
    assert.ok(at(walked[3 + tiles.length * 2]) < at(document.querySelector("#profile-paint-route")));
    // The filter precedes the results. None stands between the heading that
    // names the results and the results. Ahead of them is the lab identity
    // line's route to Shiplog (#2864); the Shiplog asks are the only stops
    // outside the panel that follow it (#2883).
    const inMain = tabSequence(document).filter((element) => element.closest("#main-content"));
    const outsidePanel = inMain.filter((element) => !element.closest(".list-panel"));
    assert.deepEqual(outsidePanel.map((element) => element.dataset?.author ?? element.getAttribute("href")),
      ["/#decisions-title", "/social.html#post-form", "/paint/?from=profile", "Ari", "Bea", "Zed", "/social.html?author=Zed"]);
  } finally {
    page.restore();
  }
});

/* ------------------------- the pictures come first ------------------------- */
// #2142: the results panel opened on the heading that names the image posts, the
// line that orders them, and then a paragraph about how to publish one — so the
// answer this page exists to give started a paragraph below the invitation to go
// and make something else. The list leads its section now and the invitation
// follows it, in the markup as served and in every frame the module paints:
// src/profile.js takes that paragraph off the page while the first fetch is open
// and has to put it back under the grid rather than at a remembered index.

// The results panel in reading order, including the inline guidance that now
// shares one paragraph. Keep the invitation and caveat as separate test anchors.
const panelBlocks = (document) =>
  document.querySelector(".list-panel").children.filter((node) => node.nodeType === 1)
    .flatMap((node) => node.querySelector(".profile-role") ? node.childElements : [node]);

// Where a block sits among them. Index, never the node: comparing harness
// elements with a deep assertion walks the whole parsed page.
const blockIndex = (document, selector) => {
  const target = document.querySelector(selector);
  return panelBlocks(document).findIndex((node) => node === target);
};

function assertListLeadsInvitation(document, when) {
  const blocks = panelBlocks(document);
  const at = (selector) => blockIndex(document, selector);
  for (const selector of [".section-heading", "#profile-feed-status", "#profile-grid", ".feed-create", ".profile-role"]) {
    assert.ok(at(selector) > -1, `${when}: the panel is missing ${selector}`);
  }
  // The list slot — the panel that stands in for the grid while it is loading,
  // failed or empty, and the grid itself — is one block of the page, in that
  // order, directly under the heading group that names and orders it.
  assert.equal(at("#profile-grid"), at("#profile-feed-status") + 1,
    `${when}: something was inserted between the list's status panel and its tiles`);
  assert.ok(at(".section-heading") < at("#profile-feed-status"),
    `${when}: the ordering label no longer comes before the list it orders`);
  // Nothing between the ordering label and the list asks the reader to go
  // somewhere else: no invitation, and no link of any kind.
  for (const block of blocks.slice(at(".section-heading") + 1, at("#profile-feed-status"))) {
    assert.equal(block.classList.contains("feed-create"), false,
      `${when}: the publishing invitation is back between the heading and the image posts`);
    assert.equal(block.querySelectorAll("a").length, 0,
      `${when}: a link stands between the heading that names the image posts and the image posts`);
  }
  // And the invitation is under the grid, straight after the display-name
  // caveat, which itself stays against the "Example post" sentence it qualifies
  // (#2819) — the slot src/profile.js restores the invitation to.
  assert.ok(at("#profile-grid") < at(".feed-create"),
    `${when}: the publishing invitation renders above the image posts`);
  assert.equal(at(".feed-create"), at(".profile-role") + 1,
    `${when}: the invitation and the display-name caveat swapped places`);
}

test("the image-post list leads its section and the way to publish one follows it", async () => {
  // The markup as served, before a line of script has run.
  const served = await loadPage(PAGE_URL, { routes: { [SEED_ROUTE]: SEED_FEED, [LIVE_ROUTE]: { posts: [] } } });
  try {
    assertListLeadsInvitation(served.document, "as served");
  } finally {
    served.restore();
  }

  // And once the module owns the page: the invitation leaves the document while
  // the first fetch is open, so this is the frame that proves it came back where
  // the author put it rather than one block late.
  const page = await people();
  try {
    const { document } = page;
    assert.equal(document.querySelectorAll(".feed-create").length, 1,
      "the invitation came back twice, or never came back");
    assertListLeadsInvitation(document, "loaded");

    // A filter change repaints the region; a display name with no image posts
    // repaints it down to the empty state. Neither may move the invitation.
    chipFor(page, "Bea").click();
    assertListLeadsInvitation(document, "after a filter change");
    chipFor(page, "Ari").click();
    assert.equal(drawnTiles(document).length, 0, "Ari drew a tile, so this is not the empty state");
    assertListLeadsInvitation(document, "on an empty display name");
  } finally {
    page.restore();
  }
});

/* ------------------- the name nobody chose, said in words ------------------ */

// The reported defect: People opened on one name, with a verdict about it, and
// nothing on the page said whether the visitor had asked for that name or the
// page had picked it for them. A roster with counts answers "what else is
// there"; this sentence answers "why this one".

const pickerNote = (document) => textOf(document.querySelector("#profile-picker-note"));

// Every write to the polite region, in order. The page has one live region and
// one code path into it, and "exactly once" is a claim about the writes rather
// than about the text that survives them — a second announcement of the same
// words leaves no trace in textContent but is heard twice.
function recordAnnouncements(document) {
  const announcer = document.querySelector("#profile-announcer");
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(announcer), "textContent");
  const writes = [];
  Object.defineProperty(announcer, "textContent", {
    configurable: true,
    get: () => descriptor.get.call(announcer),
    set: (value) => { writes.push(String(value)); descriptor.set.call(announcer, value); },
  });
  return writes;
}

test("arriving with no name asked for lists every display name with its count and says the name was preselected", async () => {
  const page = await people();
  try {
    const { document } = page;
    // The whole set on arrival, each entry carrying its count as words rather
    // than a bare figure beside a name.
    assert.deepEqual(chipTexts(page), [
      "Display name: Ari · 0 image posts",
      "Display name: Bea · 1 image post",
      "✓ Current filter — Display name: Zed · 2 image posts",
    ]);
    for (const text of chipTexts(page))
      assert.match(text, /· \d+ image posts?$/, `an entry states a number without saying what it counts: ${text}`);
    // Every display name that has an image post is on the roster, derived from
    // the same feed the grid draws from rather than from a list kept beside it.
    for (const name of ["Bea", "Zed"]) assert.ok(chipFor(page, name), `${name} has image posts and no picker entry`);

    // And the sentence that says the visitor did not pick this one. It names
    // nobody: the marked chip above it is the page's statement of which name is
    // showing, and the results region below states it again.
    assert.equal(pickerNote(document), "We picked this display name by default. You can choose another.");
    // Nothing was written on their behalf to make the preselection stick.
    assert.equal(page.storage.getItem("shiplog.social.author"), null);
    assert.equal(page.replaced.length, 0);
  } finally {
    page.restore();
  }
});

test("a name that was asked for is never claimed as a preselection", async () => {
  for (const [how, options] of [
    ["a shared link", { search: "?author=Bea" }],
    ["the remembered name", { storage: { "shiplog.social.author": "Bea" } }],
  ]) {
    const page = await people(options);
    try {
      const note = pickerNote(page.document);
      assert.equal(note, "", how);
      assert.doesNotMatch(note, /preselect/i, `${how} was reported back as the page's own choice`);
    } finally {
      page.restore();
    }
  }
});

test("choosing a name by keyboard moves the page and announces it once, from one region", async () => {
  const page = await people();
  try {
    const { document } = page;
    const writes = recordAnnouncements(document);
    chipFor(page, "Bea").focus();
    pressKey(document, "Enter");

    // The three things a reader watches, moved together by the one selection.
    assert.equal(resultsHeading(document), `Bea · 1 image post ${Q}`);
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 1 image post published as Bea, an example post.");
    assert.equal(tileCount(document), 1);
    // Once, in one voice. Two code paths writing the same news, or a second
    // live region rendering it, is what a screen reader hears twice.
    // Social's settled sentence with this page's noun in it: same verb, same
    // word order, same closing clause, so a reader of one feed can read the
    // other without learning a second sentence.
    assert.deepEqual(writes, ["Showing 1 image post by Bea, newest first."]);
    const live = document.getElementById("main-content").querySelectorAll("[aria-live]");
    assert.deepEqual(live.map((node) => node.getAttribute("id")), ["profile-announcer"],
      "the main content holds more than one live region");
    // A selection is a choice, so the preselection claim is gone with it.
    assert.equal(pickerNote(document), "");
  } finally {
    page.restore();
  }
});

// The same sentence Social settles on, in this page's noun. Social says
// "Showing 12 posts, newest first."; People says how many image posts are under
// the selected display name, in the same verb and the same word order, so the
// two feeds do not teach a visitor two ways to read the same fact.
test("a settled People feed says how many image posts it holds and how they are ordered", async () => {
  const page = await people({ seed: { posts: [seedPost("p-21", "Ari"), seedPost("p-22", "Ari"), seedPost("p-23", "Ari")] } });
  try {
    const { document } = page;
    const announced = textOf(document.querySelector("#profile-announcer"));
    assert.equal(announced, "Showing 3 image posts by Ari, newest first.");
    assert.equal(tileCount(document), 3, "the stated count is the number of tiles on screen");
    // The page's existing noun, not a second word for the same thing.
    assert.match(announced, /image posts/);
    // Social's opening verb and closing clause, word for word.
    assert.match(announced, /^Showing /);
    assert.match(announced, /, newest first\.$/);
  } finally {
    page.restore();
  }
});

test("a keyboard selection leaves focus on the name that was chosen, not at the top of the document", async () => {
  const page = await people();
  try {
    const { document } = page;
    chipFor(page, "Ari").focus();
    pressKey(document, " ");
    // The chips are rebuilt by the selection, so this is a focus move the page
    // had to make: without it the reader is dropped back to the document.
    assert.equal(document.activeElement?.dataset.author, "Ari");
    assert.equal(document.activeElement?.getAttribute("aria-pressed"), "true");
    assert.equal(document.activeElement?.parentNode?.getAttribute("id"), "profile-author");
    // And the next name is one Tab away, so a reader comparing two names does
    // not have to walk back up the page between them.
    assert.equal(pressTab(document)?.dataset?.author, "Bea");
  } finally {
    page.restore();
  }
});

test("a selected name with no image posts offers the picker and Social, and the path is stated once", async () => {
  // Nova has nothing, but this feed does: that is the filtered dead end, whose
  // recovery is the reset first. The publishing path is the .feed-create
  // sequence under the grid; the panel adds one direct link to Social's
  // composer (#3002), not the restated steps #2497 removed.
  const page = await people({ search: "?author=Nova" });
  try {
    const { document } = page;
    assert.equal(tileCount(document), 0);
    // One region, not two, and not an empty list.
    assert.equal(document.querySelectorAll(".empty-state").length, 1);
    const empty = document.querySelector(".empty-state");
    assert.equal(textOf(empty), "The display name “Nova” has no image posts yet.Choose another display nameClear selection and show all display namesWrite a post on Social");
    assert.equal(document.querySelector("#profile-grid").querySelectorAll(".profile-grid").length, 0,
      "the grid drew an empty list beside the region that explains it");
    assert.deepEqual(empty.querySelectorAll("a").map((a) => [textOf(a), a.getAttribute("href")]), [
      ["Choose another display name", "#profile-name-picker"],
      ["Write a post on Social", "/social.html#post-form"],
    ]);
    // One ordered account of the handoff on the page, and it is the sequence
    // under the grid — Paint, the control, the description, publish, People.
    const invitation = textOf(document.querySelector(".feed-create"));
    assert.match(invitation,
      /People shows image posts\. To add your image post, publish it on Social, starting from Paint or from a file\. From Paint: Create or open an image in Paint \(opens in a new tab\), then select “Use this image in a Social post”\. From a file: when you write a Social post, select Choose image from this device to add an image\. Either way, fill in the required image description\. Write a post on Social\. A published post with an image appears on People, under the display name you publish it with\./);
    assert.match(invitation, /A published post is public and cannot be edited or deleted/);
    assert.match(invitation, /Do not include customer or production data\./);
    // The panel's direct link and the sequence's step: twice, never a third time.
    const main = textOf(document.getElementById("main-content"));
    assert.equal((main.match(/Write a post on Social/g) ?? []).length, 2,
      "People prompts the trip to Social's composer a third time");
    assert.equal((main.match(/image in Paint/g) ?? []).length, 2,
      "Paint appears in the compact action group and the detailed guidance");
    // The panel the guidance lands in speaks as content: the polite region is
    // the page's one voice, so this is not announced a second time from here.
    const status = document.querySelector("#profile-feed-status");
    assert.equal(status.getAttribute("aria-live"), null);
    assert.equal(status.getAttribute("role"), null);
    assert.equal(textOf(document.querySelector("#profile-announcer")), "The display name “Nova” has no image posts yet.");
  } finally {
    page.restore();
  }
});

// #2906's acceptance table for an empty display name. The routes to publishing
// are the steps under the grid, inside the same results region, rather than a
// second copy in the panel (#2497): what is pinned is that Tab reaches both,
// after the name, with the selected display name carried into Paint.
const EMPTY_NAME_STATE = {
  name: "Nova <b>",
  title: "The display name “Nova <b>” has no image posts yet.",
  picker: "Choose another display name",
  paint: { id: "profile-paint-route", href: "/paint/?from=profile&author=Nova+%3Cb%3E" },
  social: { id: "profile-publish-route", href: "/social.html#post-form" },
};

test("an empty display name is named as text, and Tab then reaches Paint and Social's composer", async () => {
  const page = await people({ search: `?author=${encodeURIComponent(EMPTY_NAME_STATE.name)}` });
  try {
    const { document } = page;
    assert.equal(drawnTiles(document).length, 0);
    const empty = document.querySelector(".empty-state");
    assert.equal(textOf(empty.querySelectorAll("h3")[0]), EMPTY_NAME_STATE.title);
    assert.equal(empty.querySelectorAll("b").length, 0, "the display name was rendered as markup");
    assert.match(textOf(document.querySelector("#profile-name")), /Nova <b>/, "the selected name left the screen");

    const inRegion = (node) => {
      for (let at = node; at; at = at.parentNode) if (at.getAttribute?.("aria-labelledby") === "grid-title") return true;
      return false;
    };
    empty.querySelectorAll("a")[0].focus();
    assert.equal(textOf(document.activeElement), EMPTY_NAME_STATE.picker);
    const walked = [];
    for (let step = 0; step < 6; step += 1) walked.push(pressTab(document));
    const ids = walked.map((node) => node?.getAttribute?.("id"));
    const toPaint = ids.indexOf(EMPTY_NAME_STATE.paint.id);
    const toSocial = ids.indexOf(EMPTY_NAME_STATE.social.id);
    assert.ok(toPaint >= 0 && toPaint < toSocial, `Tab after the empty state reached ${ids.join(", ")}`);
    assert.equal(walked[toPaint].getAttribute("href"), EMPTY_NAME_STATE.paint.href);
    assert.equal(walked[toSocial].getAttribute("href"), EMPTY_NAME_STATE.social.href);
    assert.ok(inRegion(walked[toPaint]) && inRegion(walked[toSocial]), "a publishing route left the results region");
    const order = documentOrder(document);
    assert.ok(order.indexOf(document.querySelector("#profile-name")) < order.indexOf(empty));
  } finally {
    page.restore();
  }
});

/* ------------------ the pictures before the provenance (#1789) ----------------- */

// Tiles the grid actually drew. The loading skeleton carries .profile-tile too,
// so counting it would let an ordering assertion pass against a grid holding no
// posts at all.
const drawnTiles = (document) =>
  [...document.querySelectorAll(".profile-tile")].filter((tile) => !tile.classList.contains("profile-tile-skeleton"));

// Is anything above this node a disclosure? The harness rejects descendant
// selectors, so the ancestry is walked. A status inside a closed one is silent,
// and a sentence inside one is a sentence the reader has to ask for.
function insideDisclosure(node) {
  for (let at = node.parentNode; at; at = at.parentNode) if (at.tagName === "DETAILS") return true;
  return false;
}

// The site's one definition of a display name, in the bytes Social's feed note
// renders. The invented set is named by the marker its tiles print (#2683), so a
// reader can see which names the first sentence is about.
const CAVEAT = "On any other post, whoever published it chose the name. Nobody owns or verifies a display name, and anyone can publish under any name.";

// The reported defect (issue #1789): the display-name caveat closed the profile
// header at the top of this panel, above the ordering line, above the status
// region and above the grid, so the first screen of a page that is nothing but
// pictures was provenance. It is unchanged and still said once; it is read
// after the pictures it explains now.
//
// The invariant is asserted in the pre-order walk a browser reads the page in,
// never against a stylesheet — and in the states a reader waits longest in,
// because a load, a failure and a filter that empties the grid are exactly
// where an ordering rule rots unnoticed.
function assertPicturesBeforeProvenance(document, state, { tiles = null, status = null } = {}) {
  const order = documentOrder(document);
  const at = (node) => order.indexOf(node);
  const caveat = document.querySelector(".profile-role");
  const region = document.querySelector("#profile-feed-status");
  const grid = document.querySelector("#profile-grid");

  assert.equal(document.querySelectorAll(".profile-role").length, 1,
    `${state}: the page does not state the display-name caveat exactly once`);
  assert.equal(textOf(caveat), CAVEAT, `${state}: the caveat was rewritten`);

  assert.ok(at(region) < at(caveat), `${state}: the feed status is read after the caveat`);
  assert.ok(at(grid) < at(caveat), `${state}: the grid is read after the caveat`);
  assert.ok(at(document.querySelector("#profile-author")) < at(grid),
    `${state}: the display-name chooser no longer sits above the posts it chooses`);

  // The two regions that speak did not move and did not change contract: the
  // status panel is rendered content, the polite announcer is the page's one
  // voice, and neither is behind something a reader has to open.
  assert.equal(document.querySelectorAll("#profile-feed-status").length, 1, `${state}: the status region was replaced`);
  assert.equal(region.getAttribute("aria-live"), null, `${state}: the status panel started announcing`);
  assert.equal(region.getAttribute("role"), null, `${state}: the status panel started claiming a role`);
  assert.equal(insideDisclosure(region), false, `${state}: the status sits inside a disclosure`);
  const announcer = document.querySelector("#profile-announcer");
  assert.equal(announcer.getAttribute("aria-live"), "polite", `${state}: the announcer stopped announcing`);
  assert.equal(insideDisclosure(announcer), false, `${state}: the announcer announces from inside a disclosure`);

  // And the caveat is read without being asked for, by a keyboard and by a
  // screen reader alike: no disclosure over it, no tab stop, not hidden.
  assert.equal(insideDisclosure(caveat), false, `${state}: the caveat has to be opened before it can be read`);
  assert.equal(caveat.getAttribute("tabindex"), null, `${state}: the caveat grew a tab stop`);
  assert.equal(caveat.hasAttribute("hidden"), false, `${state}: the caveat ships hidden`);

  if (status !== null) assert.match(textOf(region), status, `${state}: the always-visible region lost its status`);
  if (tiles !== null) {
    const drawn = drawnTiles(document);
    assert.equal(drawn.length, tiles, `${state}: the grid drew ${drawn.length} tiles rather than ${tiles}`);
    if (tiles > 0) assert.ok(at(drawn[0]) < at(caveat), `${state}: the first tile is read after the caveat`);
  }
}

test("the grid and the status region are read before the demo disclaimer", async () => {
  const page = await people();
  try {
    assertPicturesBeforeProvenance(page.document, "populated", { tiles: 2 });
    // A name with no pictures empties the grid through the picker, which is the
    // state the caveat is most likely to be the only thing on screen.
    chipFor(page, "Ari").click();
    assertPicturesBeforeProvenance(page.document, "filtered-empty", {
      tiles: 0, status: /The display name “Ari” has no image posts yet\.Choose another display name/,
    });
  } finally {
    page.restore();
  }
});

// The caveat as painted once the grid holds real tiles (#2348). Authored markup
// fakes hydration on this page, so the wait is on drawn tiles, not on text.
test("once People has drawn its tiles, the display-name caveat tells both cases apart", async () => {
  const page = await people();
  try {
    const { document } = page;
    await waitFor(() => drawnTiles(document).length > 0, "the grid drew a tile");
    const caveat = textOf(document.querySelector(".profile-role"));
    assert.equal(caveat, CAVEAT);
    const guidance = textOf(document.querySelector("#main-content"));
    assert.equal(guidance.split('labeled “Example post”').length - 1, 1);
    assert.equal(guidance.split(PEOPLE_PROVENANCE).length - 1, 1);
    assert.equal(guidance.split(CAVEAT).length - 1, 1);
    assert.equal(document.querySelector(".profile-role").tagName, "SPAN");
    assert.doesNotMatch(caveat, /\bdemo\b/i, "the caveat calls the posts a demo");

    assert.match(caveat, /On any other post, whoever published it chose the name\./);
  } finally {
    page.restore();
  }
});

// "On any other post" points back at the invented Example posts (#2819). With the
// publishing steps between the two, a reader took "any other post" to mean any
// post but the one they were about to publish. Asserted on the painted text, in
// the states where the module has put the steps back.
function assertCaveatFollowsProvenance(document, state) {
  const text = textOf(document);
  const invented = "Their display names are invented.";
  const other = "On any other post, whoever published it chose the name.";
  const end = text.indexOf(invented) + invented.length;
  const start = text.indexOf(other);
  assert.ok(end >= invented.length && start > -1, `${state}: a caveat sentence is missing`);
  const gap = text.slice(end, start);
  assert.match(gap, /^\s*$/, `${state}: "${gap.slice(0, 40)}" sits between the Example post caveat and the display-name sentences`);
  assert.doesNotMatch(gap, /To add your image post|Anyone can read a published post/, `${state}: the publishing steps sit inside the caveat`);
  assert.ok(text.indexOf("To add your image post") > start, `${state}: the publishing steps no longer follow the caveat`);
  assert.equal(text.split("Nobody owns or verifies a display name, and anyone can publish under any name.").length - 1, 1,
    `${state}: the page does not say once that nobody owns a display name`);
}

test("the display-name sentences follow the Example post caveat with nothing between them", async () => {
  const page = await people();
  try {
    const { document } = page;
    await waitFor(() => drawnTiles(document).length > 0, "the grid drew a tile");
    assertCaveatFollowsProvenance(document, "loaded");
    chipFor(page, "Ari").click();
    assertCaveatFollowsProvenance(document, "filtered-empty");
  } finally {
    page.restore();
  }
});

test("the demo disclaimer stays below the grid while the posts load and when they fail", async () => {
  // A first load that never answers, in both frames a waiting reader gets: the
  // page as served, whose status panel is the authored waiting line, and the
  // hydrated page with the live fetch still open.
  const pending = await loadPage(PAGE_URL, { routes: { [SEED_ROUTE]: SEED_FEED, [LIVE_ROUTE]: { posts: [] } } });
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  globalThis.window.history = { replaceState() {} };
  const routed = globalThis.fetch;
  globalThis.fetch = (url, init) => (url === LIVE_ROUTE ? new Promise(() => {}) : routed(url, init));
  try {
    assertPicturesBeforeProvenance(pending.document, "as served", {
      tiles: 0, status: /^Image posts are loading\. Each one was published on Social\.$/,
    });
    await importPageModule("/profile-page.js");
    await waitFor(() => textOf(pending.document.querySelector("#profile-filter-hint")),
      "the loading helper renders");
    assertPicturesBeforeProvenance(pending.document, "loading");
  } finally {
    globalThis.fetch = routed;
    globalThis.setInterval = savedInterval;
    pending.restore();
  }

  // And a first load that fails outright: the live route is undeclared, so the
  // harness refuses it the way an offline browser would.
  const failed = await loadPage(PAGE_URL, { routes: { [SEED_ROUTE]: { posts: [] } } });
  globalThis.setInterval = () => 0;
  try {
    await importPageModule("/profile-page.js");
    await waitFor(() => failed.document.documentElement.dataset.shiplogProfile === "ready", "the failed first load settles");
    assertPicturesBeforeProvenance(failed.document, "error", {
      tiles: 0, status: /Image posts could not be loaded/,
    });
  } finally {
    globalThis.setInterval = savedInterval;
    failed.restore();
  }
});

test("a feed with one display name says so in words instead of drawing a lone chip", async () => {
  const page = await people({ seed: { posts: [seedPost("p-30", "Ari"), seedPost("p-31", "Ari")] } });
  try {
    const { document } = page;
    const picker = document.querySelector("#profile-author");
    assert.equal(picker.children.filter((node) => node.tagName === "BUTTON").length, 0,
      "a one-name feed drew a chip that reads as an unmade choice");
    assert.equal(textOf(picker), "Only one display name has image posts: Ari.");
    // The results are still the same results, and the line over the picker does
    // not point at a control that is not there: with nothing to switch to there
    // is no instruction to give, and the sentence in the picker carries the fact.
    assert.equal(resultsHeading(document), `Ari · 2 image posts ${Q}`);
    assert.equal(pickerNote(document), "");
    assert.equal(tileCount(document), 2);
  } finally {
    page.restore();
  }
});

// The live feed's own shape, which is a different shape from the seed's: this
// route is normalized by normalizeProfileApiPosts, so the fields are the API's.
// The id tail is the day of month the post is dated, so it has to be a real day
// — an invalid one is dropped on the way in and the page lands on the default
// name with nothing under it and no error.
const apiPost = (id, author, day) => ({
  id,
  author,
  content: `${id} from ${author}`,
  timestamp: `2026-07-${day}T09:00:00.000Z`,
  source: "shiplog-web",
  like_count: 0,
  comment_count: 0,
  image_url: `/media/${author}.svg`,
  image_alt: `A drawing signed ${author}`,
  image_width: 1200,
  image_height: 900,
});

// Everything the results region may not say before a single image post has
// arrived. The claim is the whole subject: a heading naming a display name, a
// sentence saying that name's image posts are showing, an ordering claim
// attached to either, or initials standing for the person the page guessed.
function assertClaimsNoResult(document, state) {
  const body = textOf(document.body);
  assert.doesNotMatch(body, /published as/, `${state}: the page says whose image posts it is showing`);
  assert.doesNotMatch(body, /Showing \d* ?image post/, `${state}: the page claims a result it has not loaded`);
  for (const name of ["Ari", "Bea", "Zed", "Guest"]) {
    assert.doesNotMatch(body, new RegExp(`${name} · `), `${state}: ${name} is named over an empty grid`);
  }

  // The heading is the region's plain noun, and the header block holds nothing
  // else: no sentence, and no initials in the reserved chip beside it.
  assert.equal(resultsHeading(document), "Image posts", `${state}: the largest heading names a display name`);
  assert.equal(textOf(document.querySelector(".profile-identity")), "Image posts",
    `${state}: the profile header carries more than the content type`);
  assert.equal(textOf(document.querySelector("#profile-avatar")), "", `${state}: the avatar spells out a name`);
  // As served it is authored, wordless and out of the way; hydrated it has left
  // the document. Either way it states nothing.
  for (const claim of document.querySelectorAll("#profile-name")) {
    assert.equal(textOf(claim), "", `${state}: the identity line states a result over an empty grid`);
  }

  // The two lines that must not regress with it: what the filter row is waiting
  // for, and where the image posts a reader is waiting on come from. The wait is
  // said in the row's own words rather than the legend's (#2657), and it still
  // has to say that the filter is not usable yet.
  assert.equal(textOf(document.querySelector("#profile-filter-hint")),
    "This filter becomes available once the image posts finish loading.",
    `${state}: the filter hint was reworded`);
  assert.equal(textOf(document.querySelector("#profile-author-label")), "Filter image posts by display name",
    `${state}: the filter lost its label`);
  assert.equal(textOf(document.querySelector("#profile-feed-status")),
    "Image posts are loading. Each one was published on Social.", `${state}: the waiting line lost the source of the image posts`);

  // The placeholders and the content-hierarchy preview are untouched: this
  // change takes a claim away, it does not take a shape away. And nothing in the
  // header became focusable, in either state.
  assert.equal(drawnTiles(document).length, 0, `${state}: a real tile is on screen`);
  assert.equal(document.querySelectorAll(".profile-tile-skeleton").length, 6, `${state}: the reserved tiles are gone`);
  assert.equal(document.querySelectorAll(".skeleton-media-square").length, 6, `${state}: the reserved images are gone`);
  const header = document.querySelector(".profile-identity");
  for (const tag of ["a", "button", "input", "select"])
    assert.equal(header.querySelectorAll(tag).length, 0, `${state}: the profile header grew a tab stop`);
}

// The reported defect (issue #2043). The served page pre-rendered the loaded
// state: the largest heading on it named a display name the seed had guessed and
// the sentence under it said that name's image posts were showing, newest first
// — while the filter row three lines above still said display names become
// available when image posts load and the grid below was six placeholders. Two
// frames of a waiting page are checked here, the one a visitor is served and the
// hydrated one with the first fetch still open, and then the settled page, whose
// strings must not have moved by a byte.
test("People claims no result before its first image post, and the loaded page is unchanged", async () => {
  const live = { posts: [apiPost("p-21", "Zed", "21"), apiPost("p-22", "Bea", "22"), apiPost("p-23", "Zed", "23")] };
  // An empty seed, so the mounted page has nothing to draw and nothing to be
  // true about: with seeded tiles on screen the heading is honest already.
  const page = await loadPage(PAGE_URL, { routes: { [SEED_ROUTE]: { posts: [] }, [LIVE_ROUTE]: live } });
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  globalThis.window.history = { replaceState() {} };
  const routed = globalThis.fetch;
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.fetch = async (url, init) => {
    if (url === LIVE_ROUTE) await held;
    return routed(url, init);
  };
  const { document } = page;
  try {
    // Turn zero: the markup as served, before a line of script has run.
    assertClaimsNoResult(document, "as served");

    // And hydrated, with the first fetch still open. The wait is on something
    // only the module does — this page's authored markup fakes hydration, so a
    // wait on any string under test would return before the module ran.
    await importPageModule("/profile-page.js");
    await waitFor(() => document.querySelectorAll(".profile-load-message").length === 1, "the module takes the page over");
    assertClaimsNoResult(document, "loading");
    // The module wrote this frame rather than leaving the served one standing:
    // the identity line left the document beside the count it waits with.
    assert.equal(document.querySelectorAll("#profile-name").length, 0,
      "the identity line stayed on the page over an empty grid");
    assert.equal(document.querySelectorAll("#profile-summary").length, 0);

    // Settled: the same strings the loaded page has always rendered, counted off
    // the tiles actually drawn in that paint.
    release();
    await waitFor(() => document.documentElement.dataset.shiplogProfile === "ready", "the first load settles");
    assert.equal(drawnTiles(document).length, 2);
    assert.equal(resultsHeading(document), `Zed · 2 image posts ${Q}`);
    // No example clause and no marker: this fixture answers the live API with
    // `source: "shiplog-web"`, so both posts were published by a visitor and the
    // page says nothing about invented content (#2597). The field surviving
    // normalizeProfileApiPosts is what makes that true.
    assert.equal(textOf(document.querySelector("#profile-name")), "Showing 2 image posts published as Zed.");
    assert.equal(document.querySelectorAll(".badge-example").length, 0);
    assert.equal(document.querySelector("#profile-name").hasAttribute("hidden"), false,
      "the identity line came back still hidden");
    assert.equal(textOf(document.querySelector("#profile-avatar")), "ZE");
    assert.equal(document.querySelector("#profile-avatar").getAttribute("aria-hidden"), "true");
    // The ordering label is the page's one statement of the sort, in its own
    // words and its own place, unmoved by any of this.
    assert.equal(textOf(document.querySelector("#profile-order")), "Newest first");
    assert.equal(document.querySelectorAll("#profile-order").length, 1);
    assert.equal(document.querySelector("#profile-grid").getAttribute("aria-describedby"), "profile-order");
  } finally {
    globalThis.fetch = routed;
    globalThis.setInterval = savedInterval;
    page.restore();
  }
});

// What the pictures on this page are made of, said before a reader has seen one.
//
// "Posts use no customer or production data." once stood alone here, and read as
// a promise about the whole page — the image post a visitor is about to publish
// from Social included — that nothing on Shiplog enforces. The claim now lives
// inside the sentence naming the invented posts, in Social's sentence, and the
// consequences end on the instruction Social's composer gives, in the same bytes
// (#2296). The set is named by the marker its tiles print, as it is on Social
// and the permalink and as the seeded records are on the home page and Releases
// (#2549, #2683), so "which pictures?" is answered on the tile rather than left
// to a reader who has not scrolled yet; People's own noun stays in the clause
// about the visitor's own post.
// Who reads a published post left this sentence in #2734: it closed with "; anyone
// can read an image post you publish", People's noun and People's point of view
// for a fact Social and the shared post page each stated in their own. All three
// render PUBLISHED_POST_REACH now, and People renders it in the helper below,
// beside the rest of what publishing costs. What is left here is Social's bytes
// for the provenance, word for word.
const PEOPLE_PROVENANCE = "Posts labeled “Example post” are invented to show how Social works; they use no customer or production data. Their display names are invented.";
const RETIRED_DATA_SENTENCE = "Posts use no customer or production data.";
const PUBLISH_INSTRUCTION = "Do not include customer or production data.";
// The four second-person sentences Social's composer used to stack, retired from
// both pages (#2648): public and permanent were two facts a reader had to add up,
// the reporting route was a third, and the first said who reads a display name in
// a second wording of the hint at Social's display-name field.
const RETIRED_CONTRACT = [
  "Anyone who visits Shiplog can read your post, its image, and the display name you publish it with.",
  "You cannot edit or delete your own post after you publish it",
  "Anyone can select Report post on a published post.",
  "Anyone can select Report post on it.",
];
// What both pages say instead: the same conditions, shorter, in one wording. It
// used to be "Social’s publishing terms state the rest" here, a name Social's
// notice never carries (#2484); Social's composer took People's sentence over in
// #2648, so neither page can carry a condition the other leaves out and neither
// can paraphrase it. The removal path is a clause of it, so the terms never read
// as "a published post can never come down" beside a Report post button (#2373).
// What a report leads to is still explained once, below Social's feed (#2471).
const PUBLISH_CONDITIONS = [
  "A published post is public",
  "cannot be edited or deleted by the person who published it",
  "Any visitor can select Report post on a published post to ask the Wawalu team to review it",
  PUBLISH_INSTRUCTION,
];
// Four sentences since #2734, where there were two. Who reads a published post
// moved down from the intro, and the reporting clause became a sentence of its
// own so the terms before it could be the byte-exact wording the shared post
// page renders too — that page draws a Report post button on a loaded post and
// on none of its three other states, so a clause promising one could not travel
// with them.
const COMPOSER_CONSEQUENCE = "A published post is public and cannot be edited or deleted by the person who published it. "
  + "To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”. "
  + "Any visitor can select Report post on a published post to ask the Wawalu team to review it. "
  + PUBLISH_INSTRUCTION;
// Social says who can read a published post in the storage block above its
// composer; People says it here, because this paragraph is the whole of what
// publishing costs on a page with no composer to attach it to. Same bytes either
// way — PUBLISHED_POST_REACH owns them.
const PUBLISH_REACH = "Anyone can read a published post, on any device or browser.";
const PEOPLE_CONSEQUENCE = `${PUBLISH_REACH} ${COMPOSER_CONSEQUENCE}`;

test("the intro says the image posts on this page are invented, before any of them load", async (t) => {
  // Served, not hydrated: what a reader receives from the markup, ahead of the
  // fetch. profile-page.js is never imported here on purpose.
  const served = await loadPage(PAGE_URL, {});
  t.after(() => served.restore());
  const main = textOf(served.document.querySelector("#main-content"));

  assert.equal(main.split(PEOPLE_PROVENANCE).length - 1, 1,
    "the provenance sentence is not in People's served markup exactly once");
  assert.equal(main.includes(RETIRED_DATA_SENTENCE), false,
    "People still says every post carries no customer or production data");
  assert.equal(main.split("no customer or production data").length - 1, 1,
    "People makes the demo-data claim outside the provenance sentence");

  // The intro ends on the provenance, and stops there (#2390). It used to run
  // on into four second-person warnings about publishing — an act this page
  // offers no control for — so the first screen of a directory of pictures
  // answered "what happens when you publish?" before it finished answering
  // "what am I looking at?". Those warnings moved to the helper beside the
  // grid (#2401), where the helper closes on the conditions of publishing,
  // stated rather than pointed at (#2484).
  const intro = textOf(served.document.querySelectorAll(".profile-lede")[1]);
  assert.ok(intro.endsWith(PEOPLE_PROVENANCE),
    "the intro no longer ends on what the example posts already on the page are made of");
  assert.doesNotMatch(intro, /you publish it|Report post|Do not include/,
    "People's first screen warns about publishing again");
  assert.doesNotMatch(intro, /published as|Showing \d+ image post/i);
  const helper = textOf(served.document.querySelector(".feed-create"));
  assert.ok(helper.trim().endsWith(PEOPLE_CONSEQUENCE),
    "the helper beside the grid does not close on the conditions of publishing");
  assert.doesNotMatch(main, /publishing terms/i, "People points at terms instead of stating them");
  // And nowhere on the page does it carry one of the retired long sentences.
  for (const sentence of RETIRED_CONTRACT)
    assert.equal(main.includes(sentence), false,
      `People carries a publishing sentence #2648 retired: ${sentence}`);
  assert.equal(main.split(PEOPLE_CONSEQUENCE).length - 1, 1,
    "People states the publishing conditions twice or not at all");
  const social = await loadPage(new URL("../src/social.html", import.meta.url), {});
  try {
    // The other side: every condition People states, Social's composer states —
    // in the same bytes, because the composer adopted this page's sentence
    // (#2648). The two pages author their copy separately, so the whole string is
    // compared and not only the conditions inside it.
    const composer = textOf(social.document.querySelector("#post-consequence"));
    for (const condition of PUBLISH_CONDITIONS) {
      assert.ok(helper.includes(condition), `People's helper lost a publishing condition: ${condition}`);
      assert.ok(composer.includes(condition), `Social's composer lost a condition People states: ${condition}`);
    }
    assert.equal(composer, COMPOSER_CONSEQUENCE,
      "Social's composer states the terms of publishing in words People's helper does not");
    // And who can read a published post, which both pages state in one wording
    // since #2734 — Social in the storage block above the button, People at the
    // front of this helper, because People has no button to attach it to.
    assert.equal(textOf(social.document.querySelector("#post-storage-scope")).split(PUBLISH_REACH).length - 1, 1,
      "Social's composer states who can read a published post in words People's helper does not");
    assert.ok(helper.startsWith(PUBLISH_REACH) || helper.includes(` ${PUBLISH_REACH}`),
      "People's helper states who can read a published post in another wording");
    for (const sentence of RETIRED_CONTRACT)
      assert.equal(composer.includes(sentence), false,
        `Social's composer carries a publishing sentence #2648 retired: ${sentence}`);
    assert.doesNotMatch(textOf(social.document.querySelector("#main-content")), /publishing terms/i,
      "Social names a notice it never titles");
  } finally {
    social.restore();
  }

  // Supporting provenance follows the results, including during loading.
  const order = documentOrder(served.document);
  assert.ok(order.indexOf(served.document.querySelectorAll(".profile-lede")[1])
    > order.indexOf(served.document.querySelector("#profile-grid")),
    "supporting guidance must follow the results");

  // And the loaded page still carries both: nothing the module paints may drop
  // or double either claim. The authored intro fakes hydration, so the wait is
  // on painted image posts, not on text; skeleton tiles carry the tile class.
  const page = await people();
  try {
    await waitFor(() => [...page.document.querySelectorAll(".profile-tile")]
      .filter((tile) => !tile.classList.contains("profile-tile-skeleton")).length > 0, "People painted image posts");
    const hydrated = textOf(page.document.querySelector("#main-content"));
    assert.equal(hydrated.split(PEOPLE_PROVENANCE).length - 1, 1,
      "the loaded page lost the provenance sentence or states it twice");
    assert.equal(hydrated.includes(RETIRED_DATA_SENTENCE), false,
      "the loaded page still says every post carries no customer or production data");
    assert.ok(textOf(page.document.querySelectorAll(".profile-lede")[1]).endsWith(PEOPLE_PROVENANCE),
      "the loaded People intro no longer ends on the provenance");
    // src/profile.js takes the helper out of the document while the first fetch
    // is open and puts it back, so this is the frame that proves the
    // conditions came back with it rather than only shipping in the markup.
    const loadedHelper = textOf(page.document.querySelector(".feed-create"));
    assert.ok(loadedHelper.trim().endsWith(PEOPLE_CONSEQUENCE),
      "the loaded People helper lost the publishing conditions");
    for (const condition of PUBLISH_CONDITIONS)
      assert.ok(loadedHelper.includes(condition), `the loaded People helper lost a condition: ${condition}`);
    assert.ok(loadedHelper.includes("under the display name you publish it with"),
      "the loaded People helper names the display name in words Social's composer does not use");
    assert.doesNotMatch(hydrated, /publishing terms/i, "the loaded People page points at terms again");
    for (const sentence of RETIRED_CONTRACT)
      assert.equal(hydrated.includes(sentence), false,
        `the loaded People page carries a publishing sentence #2648 retired: ${sentence}`);
  } finally {
    page.restore();
  }

  // Social's composer, loaded, still gives the instruction People repeats.
  // The two pages author their copy separately, so this is what keeps
  // the one surface that has to state it from quietly losing it.
  const loadedSocial = await bootSocial(t, {
    routes: {
      "/api/social-posts?limit=100": {
        posts: [{
          id: "visitor-2296", author: "Zed", content: "Shipped the export.",
          timestamp: "2026-09-10T09:00:00.000Z", source: "shiplog-web",
        }],
      },
    },
  });
  await waitFor(() => [...loadedSocial.document.querySelectorAll(".post-card")]
    .filter((card) => !card.classList.contains("post-card-skeleton")).length === 1, "Social painted the visitor's post");
  const composerInstructions = (textOf(loadedSocial.id("post-consequence")).match(/Do not include[^.]*\./g) ?? []);
  assert.deepEqual(composerInstructions, [PUBLISH_INSTRUCTION],
    "Social's composer does not give the instruction exactly once");
});
