// Render-layer tests for the social feed.
//
// The repo has no browser dependency, so this file stands up the smallest
// element stub that renderPosts actually uses (createElement, append,
// replaceChildren, class/dataset/attribute access, and event listeners) and
// asserts on the resulting tree. That is enough to pin the parts of the image
// grid that are easy to regress silently: the figure/caption pairing, the alt
// text, the labelled cards, and the loading/error/empty states.

import test from "node:test";
import assert from "node:assert/strict";
import { renderPosts } from "../src/social.js";

function createElement(tagName) {
  const node = {
    tagName: String(tagName).toUpperCase(),
    children: [],
    parent: null,
    attributes: {},
    dataset: {},
    listeners: {},
    className: "",
    hidden: false,
    ownText: "",
    get classes() { return node.className.split(" ").filter(Boolean); },
    classList: {
      add(...names) { node.className = [...new Set([...node.classes, ...names])].join(" "); },
      contains(name) { return node.classes.includes(name); },
    },
    get textContent() { return node.ownText || node.children.map((child) => child.textContent).join(" "); },
    set textContent(value) { node.ownText = String(value); node.children = []; },
    append(...nodes) {
      for (const child of nodes) {
        child.parent = node;
        node.children.push(child);
      }
    },
    replaceChildren(...nodes) {
      node.children = [];
      node.ownText = "";
      node.append(...nodes);
    },
    remove() {
      if (node.parent) node.parent.children = node.parent.children.filter((child) => child !== node);
      node.parent = null;
    },
    setAttribute(name, value) { node.attributes[name] = String(value); },
    getAttribute(name) { return node.attributes[name] ?? null; },
    addEventListener(type, handler) { (node.listeners[type] ??= []).push(handler); },
    dispatch(type) { for (const handler of node.listeners[type] ?? []) handler(); },
  };
  return node;
}

globalThis.document = { createElement };

function walk(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children) walk(child, predicate, found);
  return found;
}

const byClass = (node, name) => walk(node, (candidate) => candidate.classes.includes(name));
const first = (node, name) => byClass(node, name)[0] ?? null;
const tags = (node, tagName) => walk(node, (candidate) => candidate.tagName === tagName);

const imagePost = {
  id: "p-image",
  author: "Mina",
  body: "Focus rings landed everywhere.",
  createdAt: "2026-07-14T09:00:00.000Z",
  image: { src: "/media/focus-ring.svg", alt: "A card wrapped in a blue focus ring", width: 1200, height: 900 },
};

const textPost = { id: "p-text", author: "Kai", body: "No picture on this one.", createdAt: "2026-07-13T09:00:00.000Z" };

test("an image post renders as a figure with the description as its figcaption", () => {
  const container = createElement("div");
  renderPosts(container, [imagePost]);

  const card = first(container, "post-card");
  assert.ok(card.classes.includes("post-card-media"));
  assert.equal(card.tabIndex, undefined, "the article is not an invented tab stop");
  assert.equal(card.dataset.postId, "p-image");

  const figure = tags(card, "FIGURE")[0];
  assert.ok(figure, "an image post is wrapped in a <figure>");
  assert.equal(first(card, "post-caption").textContent, "Focus rings landed everywhere.");
  assert.equal(tags(figure, "FIGCAPTION")[0].className, "post-image-description");

  const img = tags(figure, "IMG")[0];
  assert.equal(img.src, "/media/focus-ring.svg");
  assert.equal(img.alt, "A card wrapped in a blue focus ring");
  assert.equal(img.loading, "lazy");
  assert.equal(img.decoding, "async");
  // Intrinsic dimensions reserve the tile, so the caption cannot be shoved down.
  assert.equal(img.width, 1200);
  assert.equal(img.height, 900);

  // The byline itself is a link to the exact People profile.
  const author = first(card, "post-author");
  assert.equal(author.tagName, "A");
  assert.equal(author.href, "/profile.html?author=Mina");
  assert.equal(author.textContent, "Mina");
  const people = first(card, "post-people");
  assert.equal(people.tagName, "A");
  assert.equal(people.href, "/profile.html?author=Mina");
  assert.equal(people.textContent, "See image posts by Mina on People");
  // Labelled in words, and the description itself is a node of its own holding
  // the identical string the alt above it holds — the label is a sibling span,
  // never a prefix in the same text node, so the two can be compared with ===.
  assert.equal(first(card, "post-image-description-label").textContent.trim(), "Image description:");
  assert.equal(first(card, "post-image-description-text").textContent, "A card wrapped in a blue focus ring");
  assert.equal(first(card, "post-image-description-text").textContent, img.alt);
  // Announced once, through alt: the visible caption is aria-hidden.
  assert.equal(img.getAttribute("aria-describedby"), null);
  assert.equal(first(card, "post-image-description").getAttribute("aria-hidden"), "true");
});

test("a post without an image keeps the plain body paragraph", () => {
  const container = createElement("div");
  renderPosts(container, [textPost]);

  const card = first(container, "post-card");
  assert.equal(card.classes.includes("post-card-media"), false);
  assert.equal(tags(card, "FIGURE").length, 0);
  assert.equal(first(card, "post-body").textContent, "No picture on this one.");
});

test("an off-origin image is unavailable at render time, and its description survives", () => {
  const container = createElement("div");
  renderPosts(container, [{ ...imagePost, image: { src: "https://cdn.example.com/tracker.gif", alt: "tracker" } }]);

  const card = first(container, "post-card");
  assert.equal(tags(card, "IMG").length, 0, "no off-origin request is ever issued");
  assert.equal(first(card, "post-caption").textContent, "Focus rings landed everywhere.");
});

test("a broken image degrades the tile instead of the card", () => {
  const container = createElement("div");
  renderPosts(container, [imagePost]);

  const media = first(container, "post-media");
  assert.equal(media.dataset.state, "loading");
  assert.equal(first(media, "post-media-fallback").hidden, true);

  tags(media, "IMG")[0].dispatch("error");
  assert.equal(media.dataset.state, "error");
  assert.equal(tags(media, "IMG").length, 0, "the broken image element is removed");
  const fallback = first(media, "post-media-fallback");
  assert.equal(fallback.hidden, false);
  // The description outlives the element it described, under a label chip and
  // above a plain sentence that both say what happened in words.
  assert.equal(
    fallback.textContent,
    "Image unavailable A card wrapped in a blue focus ring This image could not be displayed.",
  );
  // The caption — the actual content — is untouched.
  assert.equal(first(container, "post-caption").textContent, "Focus rings landed everywhere.");
});

test("a loaded image settles the tile into its ready state", () => {
  const container = createElement("div");
  renderPosts(container, [imagePost]);
  const media = first(container, "post-media");
  tags(media, "IMG")[0].dispatch("load");
  assert.equal(media.dataset.state, "ready");
  assert.equal(first(media, "post-media-fallback").hidden, true);
});

test("the grid keeps list semantics and leaves focus on native links", () => {
  const container = createElement("div");
  renderPosts(container, [imagePost, textPost]);

  const grid = first(container, "post-grid");
  assert.equal(grid.tagName, "OL");
  assert.equal(grid.getAttribute("role"), "list");

  const cards = byClass(container, "post-card");
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((card) => card.tabIndex), [undefined, undefined]);
  assert.equal(first(cards[0], "post-people").tagName, "A");
  // Newest first, regardless of input order.
  assert.deepEqual(cards.map((card) => card.dataset.postId), ["p-image", "p-text"]);
});

// The feed used to have no way into a post at all: a reader could see a card
// and had nowhere to go from it. Every card now ends on one named anchor to that
// post's own page, in the same words People's tiles print and the same words the
// hero sentence tells a reader to look for.
test("every card carries one control named Open post, pointing at that post", () => {
  const container = createElement("div");
  renderPosts(container, [imagePost, textPost]);

  // Placeholders wear .post-card too, so a count that included them would pass
  // against a feed holding no posts at all.
  const cards = byClass(container, "post-card").filter((card) => !card.classes.includes("post-card-skeleton"));
  assert.equal(cards.length, 2, "the per-card assertions below need real cards");

  for (const [index, post] of [imagePost, textPost].entries()) {
    const card = cards[index];
    const opens = byClass(card, "release-detail-link");
    assert.equal(opens.length, 1, "a card names its way into the post exactly once");
    const open = opens[0];
    assert.equal(open.tagName, "A", "a route to another page is an anchor, not a scripted click target");
    assert.equal(open.textContent, "Open post");
    assert.equal(open.href, `/post.html?id=${post.id}&author=${post.author}`,
      "the card opens its own post, not the feed's first one");
    // Named by the action; the post it opens is the description, so the two are
    // announced together without the body being read into the link's name.
    assert.equal(open.getAttribute("aria-describedby"), first(card, post.image ? "post-caption" : "post-body").id);
    // Last child, by index rather than by node identity: a failed identity
    // comparison would print the whole parsed card.
    assert.equal(card.children.indexOf(open), card.children.length - 1,
      "the action is offered before the reader has the post it acts on");
  }
});

// #2708. The two words stay the only words on screen; which post the control
// opens is a hidden span inside it, and the leading space belongs to the span
// because the browser concatenates the two with nothing between them. This layer
// is the one that can read the span on its own — the name a reader actually hears
// is asserted on the shipped page in tests/social.test.js.
test("the open control's hidden half names the post, and drops a clause it has no fact for", () => {
  const container = createElement("div");
  const guest = { ...textPost, id: "p-guest", author: "Guest", createdAt: "2026-07-12T09:00:00.000Z" };
  const nameless = { ...textPost, id: "p-nameless", author: "   ", createdAt: "2026-07-11T09:00:00.000Z" };
  renderPosts(container, [textPost, guest, nameless]);

  const cards = byClass(container, "post-card").filter((card) => !card.classes.includes("post-card-skeleton"));
  assert.equal(cards.length, 3, "the per-card assertions below need real cards");
  const wanted = ["by Kai", "by Guest", null];
  for (const [index, card] of cards.entries()) {
    const open = first(card, "release-detail-link");
    assert.equal(open.textContent, "Open post", "the printed label is untouched");
    const when = first(card, "post-date").textContent;
    const hidden = first(open, "visually-hidden");
    assert.equal(hidden.tagName, "SPAN");
    // "Guest" is a display name like any other, and so is the example post this
    // feed is made of: neither gets a case of its own.
    assert.equal(hidden.textContent, wanted[index] ? ` ${wanted[index]}, ${when}` : ` ${when}`);
    assert.doesNotMatch(hidden.textContent, /null|undefined|,\s*$|,\s*,/);
    assert.equal(open.children.length, 1, "nothing else was folded into the control");
  }
});

test("empty, loading, and error states are three distinct renders", () => {
  // Nothing published yet and nothing matching the filters are different news.
  // The first states what publishing does, because an empty feed is the one
  // screen where the reader has nothing to read and the offer is the whole
  // answer; Paint is offered by the hero and the composer, where an image is
  // actually attached, rather than as a second step here (#2506).
  const noPosts = createElement("div");
  renderPosts(noPosts, []);
  const noPostsPanel = first(noPosts, "empty-state");
  assert.match(noPostsPanel.textContent, /No posts on Social yet\./);
  assert.match(noPostsPanel.textContent, /Publish the first post and it appears here for anyone who visits\./);
  // The sentence points at Paint; the button that used to repeat it under this
  // line is gone. Social offered one action in three places — the hero, the
  // composer, and here — and the composer's is the one beside the field an image
  // is actually attached to. Counted, not compared against null.
  assert.equal(byClass(noPostsPanel, "state-action").length, 0,
    "the empty state offers Paint a second time under the sentence that names it");

  const empty = createElement("div");
  renderPosts(empty, [], { noMatch: { author: "Ari", range: "from the past hour", total: 4, onClear() {} } });
  assert.equal(empty.getAttribute("aria-busy"), "false");
  // The filtered dead end names the surface too, but nothing else about it is
  // shared: it says what excluded the posts, how many are waiting behind the
  // filters, and offers the control that brings them back.
  const filtered = first(empty, "empty-state");
  assert.match(filtered.textContent, /No posts by Ari from the past hour\. The current filters produced zero matches\. Select Clear filters to see all 4 posts\./);
  // The way out names the control by the words printed on it.
  assert.match(filtered.textContent, /Select Clear filters to/);
  assert.doesNotMatch(filtered.textContent, /No posts on Social yet/);
  const clear = first(filtered, "state-action");
  assert.equal(clear.tagName, "BUTTON");
  assert.equal(clear.type, "button");
  assert.equal(clear.textContent, "Clear filters");

  const loading = createElement("div");
  renderPosts(loading, [], { state: "loading" });
  assert.equal(loading.getAttribute("aria-busy"), "true");
  const skeleton = first(loading, "post-grid-skeleton");
  assert.ok(skeleton, "a first load reserves the grid with placeholders");
  // Layout-faithful shapes stay out of the accessibility tree: #feed-status
  // announces the state once, and no placeholder claims to be a fetched post.
  assert.equal(skeleton.getAttribute("aria-hidden"), "true");
  assert.equal(skeleton.getAttribute("inert"), "");
  assert.equal(byClass(loading, "post-card-skeleton").length, 3);
  assert.equal(byClass(loading, "skeleton-avatar").length, 3);
  assert.equal(byClass(loading, "skeleton-line-date").length, 3);
  assert.equal(byClass(loading, "skeleton-line-action").length, 3);
  assert.equal(byClass(loading, "skeleton-media").length, 2,
    "optional image regions do not make every pending post image-heavy");
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "text").length, 3);
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "image").length, 2);
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "metadata").length, 3);
  assert.equal(tags(skeleton, "A").length + tags(skeleton, "BUTTON").length, 0);
  assert.equal(first(loading, "empty-state"), null);

  const failed = createElement("div");
  renderPosts(failed, [], { state: "error" });
  assert.equal(failed.getAttribute("aria-busy"), "false");
  assert.match(first(failed, "empty-state").textContent, /could not be loaded/);
  assert.equal(first(failed, "post-grid-skeleton"), null);
});

test("posts already on screen outrank a pending or failed refresh", () => {
  for (const state of ["loading", "error"]) {
    const container = createElement("div");
    renderPosts(container, [imagePost], { state });
    assert.equal(container.getAttribute("aria-busy"), "false");
    assert.equal(byClass(container, "post-card").length, 1, `${state} must not blank out readable posts`);
    assert.equal(first(container, "empty-state"), null);
  }
});
