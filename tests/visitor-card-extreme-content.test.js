// Every card a visitor writes into stays whole with extreme content (#3314):
// a 60-character unbroken display name, a 280-character post with no spaces
// and a 200-character image description with no spaces, painted by the shipped
// Social, People and post pages.
//
// The wrap rule already shipped (#2486, src/social-states.css, loaded by all
// three pages). Nothing here adds CSS: it pins both halves of that rule on the
// painted pages — the element carrying the visitor's text has class X, and a
// sheet the page loads gives X `overflow-wrap:anywhere` and `min-width:0` —
// and walks Tab through the extreme card to show its actions are all reached,
// in their existing order. The harness models no layout, so these assert CSS
// and DOM, not pixels at 390px.
//
// HARNESS NOTES. Skeletons carry the card classes, so drawn cards and tiles are
// filtered. No equal(node, null), no `*`, no descendant or comma selectors:
// containment is a parentNode walk. Pages are closed newest first.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, pressTab, textOf } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { connectionStatusLine } from "../src/social.js";

const NAME = "N".repeat(60);
const BODY = `https://example.com/${"u".repeat(260)}`;
const DESCRIPTION = "D".repeat(200);
assert.equal(BODY.length, 280);

const UUID = "3f6c2a18-7d4e-4b9a-8c51-0e2d4f6a8b19";
// The API's wire shape: content/timestamp/source and flat image_* fields.
const WIRE = {
  id: UUID,
  author: NAME,
  content: BODY,
  timestamp: "2026-07-14T09:00:00.000Z",
  like_count: 0,
  comment_count: 0,
  source: "shiplog-web",
  image_url: "/media/focus-ring.svg",
  image_alt: DESCRIPTION,
  image_width: 1200,
  image_height: 900,
};
// The seed shape People reads; the id tail is a real day of the month.
const SEED = {
  id: "p-14",
  author: NAME,
  body: BODY,
  createdAt: "2026-07-14T09:00:00.000Z",
  likes: 0,
  comments: 0,
  image: { src: "/media/focus-ring.svg", alt: DESCRIPTION, width: 1200, height: 900 },
};

const src = (file) => readFile(new URL(`../src/${file}`, import.meta.url), "utf8");

// Rule bodies, from every sheet the page links, keyed by single selector.
async function sheetFor(page) {
  const html = await src(page);
  const hrefs = [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+)"/g)].map(([, href]) => href);
  const css = (await Promise.all(hrefs.map(src))).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules.push({ selectors: selectors.split(",").map((s) => s.trim()), body });
  }
  return (selector) => rules.filter((rule) => rule.selectors.includes(selector)).map((rule) => rule.body).join(";");
}

/** Both halves: the node carries `className`, and the page's CSS wraps it. */
function assertWraps(page, sheet, node, className, field) {
  assert.ok(node.classList.contains(className), `${page} ${field}: the painted element lacks .${className}`);
  const body = sheet(`.${className}`);
  assert.match(body, /overflow-wrap:\s*anywhere/, `${page} ${field}: .${className} does not wrap`);
  assert.match(body, /min-width:\s*0/, `${page} ${field}: .${className} can widen its flex or grid parent`);
  assert.doesNotMatch(body, /text-overflow|line-clamp|white-space:\s*nowrap/, `${page} ${field}: .${className} truncates`);
}

function within(node, ancestor) {
  for (let walk = node; walk; walk = walk.parentNode) if (walk === ancestor) return true;
  return false;
}

/** Focus `first`, then Tab until focus leaves `region`; the labels reached. */
function tabThrough(document, region, first) {
  first.focus();
  const labels = [textOf(first)];
  for (let step = 0; step < 20; step += 1) {
    const next = pressTab(document);
    if (!next || !within(next, region)) break;
    labels.push(textOf(next));
  }
  return labels;
}

/** Each label appears (by prefix), and in the order given. */
function assertReachedInOrder(page, labels, expected) {
  const positions = expected.map((label) => labels.findIndex((reached) => reached.startsWith(label)));
  expected.forEach((label, i) => assert.ok(positions[i] >= 0, `${page}: Tab never reached "${label}" (reached: ${labels.join(" | ")})`));
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i] > positions[i - 1], `${page}: "${expected[i]}" came before "${expected[i - 1]}"`);
  }
}

const opened = [];
function track(t, page) {
  if (opened.length === 0) t.after(() => { while (opened.length) opened.pop().restore(); });
  opened.push(page);
  return page;
}

test("Social: the extreme image card wraps every field, keeps one People link, and Tab reaches Open post then Report post", async (t) => {
  const realSetInterval = globalThis.setInterval;
  const timers = [];
  globalThis.setInterval = (...args) => { const handle = realSetInterval(...args); timers.push(handle); return handle; };
  t.after(() => { for (const handle of timers) clearInterval(handle); globalThis.setInterval = realSetInterval; });
  const page = track(t, await loadPage(new URL("../src/social.html", import.meta.url), {
    storage: {},
    routes: { "/social-demo-data.json": { posts: [] }, "/api/social-posts?limit=100": { posts: [WIRE] } },
  }));
  await importPageModule("/social-page.js");
  const { document } = page;
  await waitFor(() => document.documentElement.dataset.shiplogSocial === "ready", "Social finished its first load");
  await waitFor(() => textOf(document.querySelector("#feed-status")) === connectionStatusLine("live"), "the live feed answered");
  await waitFor(() => textOf(document.querySelector("#feed-summary")).startsWith("Showing"), "the feed settled on a count");
  globalThis.setInterval = realSetInterval;

  const cards = document.querySelectorAll(".post-card").filter((card) => !card.classList.contains("post-card-skeleton"));
  assert.equal(cards.length, 1, "the extreme post was dropped or doubled");
  const card = cards[0];
  const sheet = await sheetFor("social.html");

  const authors = document.querySelectorAll(".post-author").filter((node) => within(node, card));
  assert.equal(authors.length, 1);
  const author = authors[0];
  // One <a> to People, named by its whole text and nothing else.
  assert.equal(author.tagName, "A");
  assert.equal(author.textContent, NAME);
  assert.equal(author.href, `/profile.html?author=${NAME}`);
  const label = author.getAttribute("aria-label");
  assert.ok(label === null || label === NAME, "the author link carries a differing aria-label");
  assert.equal(author.children.filter((child) => child.getAttribute).length, 0, "the name is split across element nodes");
  assertWraps("social.html", sheet, author, "post-author", "display name");

  const caption = document.querySelectorAll(".post-caption").filter((node) => within(node, card));
  assert.equal(caption.length, 1);
  assert.equal(caption[0].textContent, BODY);
  assertWraps("social.html", sheet, caption[0], "post-caption", "post text");

  const description = document.querySelectorAll(".post-image-description").filter((node) => within(node, card));
  assert.equal(description.length, 1);
  assert.ok(description[0].textContent.includes(DESCRIPTION));
  assertWraps("social.html", sheet, description[0], "post-image-description", "image description");

  const labels = tabThrough(document, card.parentNode, author);
  assertReachedInOrder("social.html", labels, ["Open post", "Report post"]);
});

test("People: the extreme tile wraps every field and Tab reaches the tile's Open post then Report post", async (t) => {
  const realSetInterval = globalThis.setInterval;
  const timers = [];
  globalThis.setInterval = (...args) => { const handle = realSetInterval(...args); timers.push(handle); return handle; };
  t.after(() => { for (const handle of timers) clearInterval(handle); globalThis.setInterval = realSetInterval; });
  const page = track(t, await loadPage(new URL("../src/profile.html", import.meta.url), {
    storage: {},
    location: { search: `?author=${encodeURIComponent(NAME)}` },
    routes: { "/social-demo-data.json": { posts: [SEED] }, "/api/social-posts?limit=100": { posts: [] } },
  }));
  await importPageModule("/profile-page.js");
  const { document } = page;
  const drawn = () => document.querySelectorAll(".profile-tile").filter((tile) => !tile.classList.contains("profile-tile-skeleton"));
  await waitFor(() => document.documentElement.dataset.shiplogProfile === "ready", "People finished its first load");
  await waitFor(() => drawn().length === 1, "the extreme tile was drawn");
  await waitFor(() => textOf(document.querySelector("#profile-announcer")).length > 0, "People announced its view");
  globalThis.setInterval = realSetInterval;

  const tile = drawn()[0];
  const cell = tile.parentNode.parentNode;
  const sheet = await sheetFor("profile.html");

  const authors = document.querySelectorAll(".profile-tile-author").filter((node) => within(node, cell));
  assert.equal(authors.length, 1);
  assert.equal(authors[0].textContent, NAME);
  assertWraps("profile.html", sheet, authors[0], "profile-tile-author", "display name");

  const caption = document.querySelectorAll(".profile-tile-caption").filter((node) => within(node, cell));
  assert.equal(caption.length, 1);
  assert.equal(caption[0].textContent, BODY);
  assertWraps("profile.html", sheet, caption[0], "profile-tile-caption", "post text");

  const description = document.querySelectorAll(".profile-tile-description").filter((node) => within(node, cell));
  assert.equal(description.length, 1);
  assert.ok(description[0].textContent.includes(DESCRIPTION));
  assertWraps("profile.html", sheet, description[0], "profile-tile-description", "image description");

  const open = document.querySelectorAll(".profile-tile-link-label").filter((node) => within(node, cell));
  assert.equal(open.length, 1);
  assert.equal(textOf(open[0]), "Open post");
  const labels = tabThrough(document, cell, authors[0]);
  assertReachedInOrder("profile.html", labels, ["Open post", "Report post"]);
});

test("post page: the extreme live post wraps every field and Tab reaches Copy link to this post then Report post", async (t) => {
  const page = track(t, await loadPage(new URL("../src/post.html", import.meta.url), {
    location: { search: `?id=${UUID}` },
    routes: { [`/api/social-posts/${UUID}`]: { post: WIRE } },
  }));
  await importPageModule("/post-page.js");
  const { document } = page;
  const panel = document.querySelector("#post-detail");
  await waitFor(() => document.documentElement.dataset.shiplogPostDetail === "ready", "the post arrived");
  await waitFor(() => panel.querySelectorAll(".detail-post").filter((node) => !node.classList.contains("detail-skeleton")).length === 1,
    "the post replaced its skeleton");
  assert.equal(panel.dataset.postState, "loaded");
  const sheet = await sheetFor("post.html");

  const author = panel.querySelectorAll(".detail-author-link");
  assert.equal(author.length, 1);
  assert.equal(author[0].textContent, NAME);
  assertWraps("post.html", sheet, author[0], "detail-author-link", "display name (identity line)");

  const body = [...panel.querySelectorAll(".detail-caption"), ...panel.querySelectorAll(".detail-body")]
    .filter((node) => node.textContent === BODY);
  assert.equal(body.length, 1, "the post text is not painted whole, once");
  assertWraps("post.html", sheet, body[0], body[0].classList.contains("detail-caption") ? "detail-caption" : "detail-body", "post text");

  const description = panel.querySelectorAll(".detail-image-description");
  assert.equal(description.length, 1);
  assert.ok(description[0].textContent.includes(DESCRIPTION));
  assertWraps("post.html", sheet, description[0], "detail-image-description", "image description");

  // A loaded post's h1 carries the display name at hero size, so it has to wrap
  // too (the one field #2486 missed). Both halves: the h1 is #page-title and
  // holds the whole name; the page's CSS wraps #page-title.
  const heading = document.querySelector("#page-title");
  assert.equal(heading.tagName, "H1");
  assert.equal(textOf(heading), `Post published as ${NAME}`);
  assert.match(sheet("#page-title"), /overflow-wrap:\s*anywhere/, "post.html heading: #page-title does not wrap");
  assert.match(sheet("#page-title"), /min-width:\s*0/, "post.html heading: #page-title can widen the hero");
  assert.doesNotMatch(sheet("#page-title"), /text-overflow|line-clamp|white-space:\s*nowrap/);

  const labels = tabThrough(document, panel, author[0]);
  assertReachedInOrder("post.html", labels, ["Copy link to this post", "Report post"]);
});
