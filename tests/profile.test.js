// Profile view: the pure core (normalization, selection, summary, links) and the
// render layer (tiles, states) that the grid depends on.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseHtml, textOf } from "./support/browser.js";
import { byClass, createElement, first, ids, installDocument, tags, walk } from "./support/dom.js";
// The one owner of the label Social prints on the control that opens its
// composer. People's own offers of that trip are no longer built from it
// (#2389), so the tests below read it to check what a visitor arrives at.
import { COMPOSE_POST_LABEL } from "../src/social-links.js";

installDocument();

const { FEED_LOADING_LINE } = await import("../src/social.js");

const {
  CREATE_STEPS_LABEL, DISPLAY_NAME_QUALIFIER, EMPTY_SUMMARY_LINE, NO_IMAGE_POSTS_ANYWHERE, PENDING_RESULTS_HEADING, profileLoadAnnouncement, PUBLISH_ON_SOCIAL, authorChipLabel, authorInitials, captionFor, countLabel, defaultProfileAuthor,
  distinctAuthors, hasExplicitAuthor, imagePostCounts, loadingSummaryText,
  mergePostsById, normalizeProfileApiPosts, normalizeSeedPosts, pickerEntries, pickerNoteText, postDetailHref,
  singleNameNotice, profileActiveFilterLine,
  profileAnnouncement, profileEmptyText, profileHref, profilePaintHref, profileResultsHeading, profileSummary, profileSummaryText,
  renderAuthorPicker, renderProfileGrid, renderProfileHeader, resolveProfileAuthor, selectProfilePosts,
} = await import("../src/profile.js");

// The identity line People used to carry for an empty display name, before one
// zero state took over both the panel and the announcement. It is spelled out
// here rather than exported from the module, because the only thing left to say
// about it is that no render path prints it any more.
const retiredEmptyLine = (name) => `${name} hasn’t posted an image yet.`;

const apiPost = {
  id: "8a1f4c62-1c2a-4f4b-9a3d-2b6e5c7d8e9f",
  author: "Mina",
  content: "Focus rings landed everywhere.",
  caption: "The middle card, ringed.",
  timestamp: "2026-07-14T09:00:00.000Z",
  source: "shiplog-web",
  image_url: "/api/social-media/8a1f4c62-1c2a-4f4b-9a3d-2b6e5c7d8e9f/content",
  image_alt: "A card wrapped in a blue focus ring",
  image_width: 1200,
  image_height: 900,
  like_count: 3,
  comment_count: 1,
};

const imagePost = {
  id: "p-image",
  author: "Mina",
  body: "Focus rings landed everywhere.",
  caption: null,
  createdAt: "2026-07-14T09:00:00.000Z",
  likes: 3,
  comments: 1,
  image: { src: "/media/focus-ring.svg", alt: "A card wrapped in a blue focus ring", width: 1200, height: 900 },
};

const olderImagePost = { ...imagePost, id: "p-older", createdAt: "2026-07-10T09:00:00.000Z" };
const textPost = { id: "p-text", author: "Mina", body: "No picture on this one.", caption: null, createdAt: "2026-07-15T09:00:00.000Z", likes: 0, comments: 0 };
const otherPost = { ...imagePost, id: "p-other", author: "Kai" };

/* -------------------------------- pure core ------------------------------- */

test("the API read model becomes a renderable post, image and counts included", () => {
  const [post] = normalizeProfileApiPosts({ posts: [apiPost] });
  assert.equal(post.id, apiPost.id);
  assert.equal(post.author, "Mina");
  assert.equal(post.body, "Focus rings landed everywhere.");
  assert.equal(post.caption, "The middle card, ringed.");
  assert.equal(post.createdAt, apiPost.timestamp);
  assert.equal(post.likes, 3);
  assert.equal(post.comments, 1);
  assert.deepEqual(post.image, {
    src: "/api/social-media/8a1f4c62-1c2a-4f4b-9a3d-2b6e5c7d8e9f/content",
    alt: "A card wrapped in a blue focus ring",
    width: 1200,
    height: 900,
  });
});

test("a malformed row is dropped, and its neighbours still render", () => {
  const posts = normalizeProfileApiPosts({ posts: [
    { ...apiPost, content: "   " },
    { ...apiPost, id: "second", timestamp: "not-a-date" },
    { ...apiPost, id: "third" },
    null,
  ] });
  assert.deepEqual(posts.map((post) => post.id), ["third"]);
});

test("an off-origin image is refused, but the post it came with survives", () => {
  const [post] = normalizeProfileApiPosts({ posts: [{ ...apiPost, image_url: "https://cdn.example.com/tracker.gif" }] });
  assert.deepEqual(post.image, { src: "", alt: apiPost.image_alt });
  assert.equal(post.body, "Focus rings landed everywhere.");
});

test("a text post normalizes with no image and zeroed counts", () => {
  const [post] = normalizeProfileApiPosts({ posts: [{ ...apiPost, image_url: null, image_alt: null, like_count: null, comment_count: undefined }] });
  assert.equal(post.image, undefined);
  assert.equal(post.likes, 0);
  assert.equal(post.comments, 0);
});

test("the demo seed shape normalizes the same way", () => {
  const [post] = normalizeSeedPosts([{
    id: "seed-post-1",
    author: "Mina",
    body: "Shipped the new focus-visible outlines.",
    createdAt: "2026-07-12T09:15:00.000Z",
    image: { src: "/media/focus-ring.svg", alt: "Stacked cards", width: 1200, height: 900 },
  }]);
  assert.equal(post.id, "seed-post-1");
  assert.equal(post.caption, null);
  assert.equal(post.image.src, "/media/focus-ring.svg");
  assert.equal(normalizeSeedPosts(undefined).length, 0);
});

test("merging prefers the earlier list, so live posts shadow same-id seeds", () => {
  const live = { ...imagePost, body: "live copy" };
  const seed = { ...imagePost, body: "seed copy" };
  const merged = mergePostsById([live], [seed, otherPost]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].body, "live copy");
});

test("the profile subject is the query param, then the remembered name, then a default", () => {
  assert.equal(resolveProfileAuthor({ param: "Mina", stored: "Kai" }), "Mina");
  assert.equal(resolveProfileAuthor({ param: "  ", stored: "Kai" }), "  ");
  assert.equal(resolveProfileAuthor({ authors: ["Ari", "Kai"] }), "Ari");
  assert.equal(resolveProfileAuthor({}), "Guest");
  // A forwarded name past the author limit is answered under, not discarded: no
  // post can carry it, so it is a display name with no image posts, and this
  // page draws that. Ignoring it used to hand the reader Kai's pictures — or
  // "Guest" — under a name nobody had asked for. Whole, never truncated into
  // somebody else's name.
  assert.equal(resolveProfileAuthor({ param: "x".repeat(61), stored: "Kai" }), "x".repeat(61));
  // The remembered name keeps the limit: it is a name this browser may still
  // publish under, and storage refuses to hold an over-long one anyway.
  assert.equal(resolveProfileAuthor({ stored: "x".repeat(61), authors: ["Ari"] }), "Ari");
});

test("with nothing asked for, the landing name beats the first name alphabetically", () => {
  // The reported defect: a visitor following Social's "Open People" pointer
  // landed on whichever name sorted first and read a verdict about an empty
  // grid. A name with images outranks alphabetical order — but only as a
  // default: anything explicit still wins, empty profile included.
  assert.equal(resolveProfileAuthor({ authors: ["Ari", "Kai"], preferred: "Kai" }), "Kai");
  assert.equal(resolveProfileAuthor({ param: "Ari", authors: ["Ari", "Kai"], preferred: "Kai" }), "Ari");
  assert.equal(resolveProfileAuthor({ stored: "Ari", authors: ["Ari", "Kai"], preferred: "Kai" }), "Ari");
  // No name has an image: the fallback is unchanged, and the empty state is the
  // honest answer rather than a name picked at random.
  assert.equal(resolveProfileAuthor({ authors: ["Ari", "Kai"], preferred: null }), "Ari");
});

test("an explicit name is told apart from a first-time landing", () => {
  assert.equal(hasExplicitAuthor({ param: "Kai" }), true);
  assert.equal(hasExplicitAuthor({ stored: "Kai" }), true);
  assert.equal(hasExplicitAuthor({ param: "  ", stored: null }), true);
  assert.equal(hasExplicitAuthor({}), false);
  // A link that asked for an over-long name still asked for somebody, so the
  // page must not report that name back as a preselection of its own, and must
  // not move off it when the live feed lands.
  assert.equal(hasExplicitAuthor({ param: "x".repeat(61) }), true);
  assert.equal(hasExplicitAuthor({ stored: "x".repeat(61) }), false);
});

test("the landing name is the fullest profile, ties broken by the picker's own order", () => {
  const posts = [imagePost, olderImagePost, otherPost, textPost];
  assert.deepEqual(imagePostCounts(posts), [{ name: "Kai", images: 1 }, { name: "Mina", images: 2 }]);
  assert.equal(defaultProfileAuthor(posts), "Mina");
  // A tie is broken by distinctAuthors order, so the same feed always opens on
  // the same view rather than on whichever post happened to be fetched first.
  assert.equal(defaultProfileAuthor([imagePost, otherPost]), "Kai");
  assert.equal(defaultProfileAuthor([otherPost, imagePost]), "Kai");
  // Text-only posts are not images, and a feed with no images at all has no
  // landing name to offer.
  assert.equal(defaultProfileAuthor([textPost]), null);
  assert.equal(defaultProfileAuthor([]), null);
});

test("a picker entry carries its image-post count in the button's own text", () => {
  assert.equal(authorChipLabel("Mina", 2), "Display name: Mina · 2 image posts");
  assert.equal(authorChipLabel("Ari", 1), "Display name: Ari · 1 image post");
  // A name with nothing to show stays in the picker; the count is what says so.
  assert.equal(authorChipLabel("Kai", 0), "Display name: Kai · 0 image posts");
  // Three states, not two. A store that has not answered says so; only an
  // answered store is allowed to say zero.
  assert.equal(authorChipLabel("Kai", null), "Display name: Kai · Counting…");
  assert.equal(authorChipLabel("Kai", undefined), "Display name: Kai · Counting…");
  // The selected entry carries a word and a glyph, so which one is showing is
  // not told by colour. The count survives the mark.
  assert.equal(authorChipLabel("Mina", 2, { selected: true }), "✓ Current filter — Display name: Mina · 2 image posts");
  assert.equal(authorChipLabel("Kai", null, { selected: true }), "✓ Current filter — Display name: Kai · Counting…");
});

test("the picker lists every name the posts carry, and the selected one either way", () => {
  const posts = [imagePost, olderImagePost, otherPost, textPost];
  assert.deepEqual(pickerEntries(posts, "Mina"), [{ name: "Kai", images: 1 }, { name: "Mina", images: 2 }]);
  // A name the store does not carry is still selectable — it is what a shared
  // link or a remembered name may ask for — and it leads, where it was chosen.
  assert.deepEqual(pickerEntries(posts, "Nova"),
    [{ name: "Nova", images: 0 }, { name: "Kai", images: 1 }, { name: "Mina", images: 2 }]);
  // Counting the same way the grid selects: a text-only author is a real name
  // with a real zero, not a missing one.
  assert.deepEqual(pickerEntries([textPost], "Mina"), [{ name: "Mina", images: 0 }]);
});

test("each picker entry is a button that names itself, its count, and its state", () => {
  const container = createElement("div");
  const chosen = [];
  renderAuthorPicker(container, pickerEntries([imagePost, olderImagePost, otherPost], "Mina"), {
    author: "Mina",
    onSelect: (name) => chosen.push(name),
  });

  assert.deepEqual(container.children.map((chip) => chip.tagName), ["BUTTON", "BUTTON"]);
  // The harness reflects no properties, so `type` is asserted as the property
  // the render layer set, not as an attribute.
  assert.deepEqual(container.children.map((chip) => chip.type), ["button", "button"]);
  assert.deepEqual(container.children.map((chip) => chip.textContent),
    ["Display name: Kai · 1 image post", "✓ Current filter — Display name: Mina · 2 image posts"]);
  // Present on both, not omitted on the unpressed one: a toggle that only
  // marks the pressed chip reads as a plain button that happens to be pressed.
  assert.deepEqual(container.children.map((chip) => chip.getAttribute("aria-pressed")), ["false", "true"]);
  // The mark is text, so the selected chip is legible with colour off.
  assert.equal(container.children.filter((chip) => chip.textContent.includes("✓ Current filter —")).length, 1);
  // One silhouette for every entry: a display name is a static classification,
  // so nothing here is signalled by a changed chip treatment.
  assert.deepEqual(container.children.map((chip) => chip.className), ["profile-filter-option", "profile-filter-option"]);

  container.children[0].dispatch("click");
  assert.deepEqual(chosen, ["Kai"]);
});

test("the line over the picker says how to switch, and who chose the name showing", () => {
  // A name nobody asked for is reported as the page's own suggestion, with the
  // control that undoes it named where it is.
  assert.equal(pickerNoteText("Mina", { preselected: true }),
    "We picked this display name by default. You can choose another.");
  // A shared link or a remembered name is a choice, and saying otherwise would
  // tell a reader they had not made the decision they had.
  assert.equal(pickerNoteText("Mina"), "");
  assert.doesNotMatch(pickerNoteText("Mina", { preselected: false }), /preselect/i);
  // It states no name of its own. The selected chip below it is marked
  // "✓ Selected:" and the results region names the display name twice, so this
  // line telling it a fourth time is what made the page's answer unfindable.
  assert.doesNotMatch(pickerNoteText("Mina", { preselected: true }), /Mina/);
  assert.doesNotMatch(pickerNoteText("Mina"), /image posts/);
  // With one entry there is nothing below to pick, so there is no instruction
  // to give and singleNameNotice() carries the fact instead.
  assert.equal(pickerNoteText("Mina", { preselected: true, choices: 1 }), "");
});

test("a picker with one entry states the fact instead of drawing a choice", () => {
  assert.equal(singleNameNotice([{ name: "Ari", images: 3 }]), "Only one display name has image posts: Ari.");
  // A single name with nothing under it is a different sentence: the count is
  // zero, so claiming image posts for it would be wrong.
  assert.equal(singleNameNotice([{ name: "Ari", images: 0 }]), "Only one display name is in this feed: Ari.");
  // And an unanswered store claims no count at all, the way the chips say
  // "Counting…" rather than "0".
  assert.equal(singleNameNotice([{ name: "Ari", images: 3 }], { counted: false }),
    "Only one display name is in this feed: Ari.");
  // Two names are a choice, and a choice is drawn as controls.
  assert.equal(singleNameNotice([{ name: "Ari", images: 1 }, { name: "Bea", images: 1 }]), null);
  assert.equal(singleNameNotice([]), null);
});

test("a one-name picker renders the sentence and no button", () => {
  const container = createElement("div");
  renderAuthorPicker(container, pickerEntries([imagePost, olderImagePost], "Mina"), { author: "Mina" });
  assert.deepEqual(container.children.map((node) => node.tagName), ["P"]);
  assert.equal(container.textContent, "Only one display name has image posts: Mina.");
});

test("an uncounted picker says it is counting rather than claiming a zero", () => {
  const container = createElement("div");
  renderAuthorPicker(container, pickerEntries([imagePost, otherPost], "Mina"), { author: "Mina", counted: false });
  assert.deepEqual(container.children.map((chip) => chip.textContent),
    ["Display name: Kai · Counting…", "✓ Current filter — Display name: Mina · Counting…"]);
  assert.equal(container.children.filter((chip) => /· \d+ image posts?$/.test(chip.textContent)).length, 0);
});

test("the grid selects this author's image posts, newest first", () => {
  const posts = [olderImagePost, textPost, otherPost, imagePost];
  const selected = selectProfilePosts(posts, "Mina");
  assert.deepEqual(selected.map((post) => post.id), ["p-image", "p-older"]);
  // Author matching is exact: a near-miss name is a different profile.
  assert.equal(selectProfilePosts(posts, "mina").length, 0);
  assert.equal(selectProfilePosts(posts, "").length, 0);
});

test("selection can include text posts, which is what the summary counts", () => {
  const posts = [olderImagePost, textPost, otherPost, imagePost];
  assert.equal(selectProfilePosts(posts, "Mina", { imagesOnly: false }).length, 3);
  const summary = profileSummary(posts, "Mina");
  assert.equal(summary.total, 3);
  assert.equal(summary.withImages, 2);
  assert.equal(summary.likes, 6);
  assert.equal(summary.latest, textPost.createdAt);
});

test("authors are listed once each, alphabetically", () => {
  assert.deepEqual(distinctAuthors([otherPost, imagePost, olderImagePost]), ["Kai", "Mina"]);
});

test("a tile always has a caption: the caption field, else the body", () => {
  assert.equal(captionFor({ caption: "A ringed card", body: "ignored" }), "A ringed card");
  assert.equal(captionFor({ caption: null, body: "No picture on this one." }), "No picture on this one.");
  assert.equal(captionFor(null), "");
});

test("links carry ids and names through the query string, encoded", () => {
  assert.equal(postDetailHref("a b&c"), "/post.html?id=a+b%26c");
  assert.equal(postDetailHref("a b&c", "Mina O'Neil"), "/post.html?id=a+b%26c&author=Mina+O%27Neil");
  // Provenance is opt-in and encoded like everything else: the post page reads
  // it to decide whether its one exit says Profile or Social.
  assert.equal(postDetailHref("p-1", "Mina", "profile"), "/post.html?id=p-1&author=Mina&from=profile");
  assert.equal(profileHref("Mina O'Neil"), "/profile.html?author=Mina%20O'Neil");
  assert.equal(profilePaintHref("Mina O'Neil"), "/paint/?from=profile&author=Mina+O%27Neil");
});

test("initials and counts read as English", () => {
  assert.equal(authorInitials("Mina Okafor"), "MO");
  assert.equal(authorInitials("Kai"), "KA");
  assert.equal(authorInitials("  "), "?");
  assert.equal(countLabel(1, "image post"), "1 image post");
  assert.equal(countLabel(0, "like"), "0 likes");
});

/* ------------------------------ render layer ------------------------------ */

test("a tile visibly links to the full Social post", () => {
  const container = createElement("div");
  renderProfileGrid(container, [imagePost], { author: "Mina" });

  assert.equal(container.getAttribute("aria-busy"), "false");
  const list = first(container, "profile-grid");
  assert.equal(list.tagName, "UL");
  assert.equal(list.getAttribute("role"), "list");

  const tile = first(container, "profile-tile");
  assert.equal(tile.tagName, "ARTICLE", "the whole tile is the navigation target");
  // Every tile says where it sent the reader from, so the post page's single
  // back link can read "← Back to People" instead of guessing.
  assert.equal(first(tile, "profile-tile-link-label").href, "/post.html?id=p-image&author=Mina&from=profile");
  assert.equal(tile.dataset.postId, "p-image");

  const caption = first(tile, "profile-tile-caption");
  assert.equal(caption.tagName, "P");
  assert.equal(caption.textContent, "Focus rings landed everywhere.");
  // Named by what it does and which post it does it to, with the caption handed
  // to the same reader as the tile's description rather than as its name.
  // The date read off the tile, not formatted a second time here: a test that
  // built its own string would pass while the name and the tile drifted apart.
  assert.equal(first(tile, "profile-tile-link-label").getAttribute("aria-label"),
    `Open post by Mina, ${first(tile, "profile-tile-date").textContent}`);
  assert.equal(first(tile, "profile-tile-link-label").getAttribute("aria-describedby"), caption.id);
  assert.equal(first(tile, "profile-tile-link-label").textContent, "Open post");

  const img = tags(tile, "IMG")[0];
  assert.equal(img.src, "/media/focus-ring.svg");
  assert.equal(img.alt, "Posted image");
  assert.equal(img.loading, "lazy");
  assert.equal(img.decoding, "async");
  // Intrinsic dimensions reserve the tile, so a late image cannot reflow the grid.
  assert.equal(img.width, 1200);
  assert.equal(img.height, 900);

  const meta = first(tile, "profile-tile-meta");
  assert.match(meta.textContent, /3 likes · 1 comment/);
  assert.equal(tags(meta, "TIME")[0].dateTime, imagePost.createdAt);
});

test("tiles render newest first, and each gets its own caption id", () => {
  const container = createElement("div");
  renderProfileGrid(container, [olderImagePost, imagePost], { author: "Mina" });
  const tiles = byClass(container, "profile-tile");
  assert.deepEqual(tiles.map((tile) => tile.dataset.postId), ["p-image", "p-older"]);
  const captionIds = byClass(container, "profile-tile-caption").map((caption) => caption.id);
  assert.equal(new Set(captionIds).size, 2, "ids are unique per tile");
});

// Every tile offers the same named step into the post, and offers it once. The
// tile itself is that control here — the whole picture is the hit target — so
// what is counted is the label printed on it, and what is checked is that the
// label is last in the tile: the action reads after the picture and the words
// it acts on, and is the last stop a reader tabs through before the next tile.
test("every tile carries one control named Open post, pointing at that post", () => {
  const container = createElement("div");
  renderProfileGrid(container, [olderImagePost, imagePost], { author: "Mina" });

  // Placeholders wear .profile-tile too, so a count that included them would
  // pass against a grid holding no posts at all.
  const tiles = byClass(container, "profile-tile").filter((tile) => !tile.classes.includes("profile-tile-skeleton"));
  assert.equal(tiles.length, 2, "the per-tile assertions below need real tiles");

  for (const tile of tiles) {
    const labels = byClass(tile, "profile-tile-link-label");
    assert.equal(labels.length, 1, "a tile names its way into the post exactly once");
    assert.equal(labels[0].textContent, "Open post");
    assert.equal(tile.tagName, "ARTICLE");
    assert.equal(first(tile, "profile-tile-link-label").href, `/post.html?id=${tile.dataset.postId}&author=Mina&from=profile`,
      "the tile opens its own post, not the grid's first one");
    assert.equal(first(tile, "profile-tile-link-label").getAttribute("aria-label"),
      `Open post by Mina, ${first(tile, "profile-tile-date").textContent}`,
      "the spoken name starts with the printed label and then says which post");
    // Last child, by index rather than by node identity: a failed identity
    // comparison would print the whole parsed tile.
    assert.equal(tile.children.indexOf(labels[0]), tile.children.length - 1,
      "the action is offered before the reader has the post it acts on");
  }

  // The defect this grid had: both tiles above carry the same caption, which was
  // the whole of a tile's name, so a reader moving control to control heard one
  // name twice and had nothing to choose between.
  const names = tiles.map((tile) => first(tile, "profile-tile-link-label").getAttribute("aria-label"));
  assert.equal(new Set(names).size, names.length, "two tiles cannot share one name");
});

// #2708. A reader moving control to control hears nothing but the names, so every
// control this grid draws has to be one — the tile and the Report post button
// beside it, named the same way from the same two facts.
test("every control in the grid names its own post, and the loading grid names none", () => {
  const container = createElement("div");
  renderProfileGrid(container, [olderImagePost, imagePost], { author: "Mina", onReport: () => {} });

  const tiles = byClass(container, "profile-tile").filter((tile) => !tile.classes.includes("profile-tile-skeleton"));
  const buttons = byClass(container, "post-report-button");
  assert.equal(tiles.length, 2, "the assertions below need two real tiles");
  assert.equal(buttons.length, 2, "one Report post per tile");

  for (const [index, tile] of tiles.entries()) {
    // Read off the tile, never formatted again here: the point of the name is
    // that it repeats what this tile prints.
    const when = first(tile, "profile-tile-date").textContent;
    assert.equal(first(tile, "profile-tile-link-label").getAttribute("aria-label"), `Open post by Mina, ${when}`);
    assert.equal(buttons[index].getAttribute("aria-label"), `Report post by Mina, ${when}`);
    // The words on screen are untouched: two on the tile, two on the button.
    assert.equal(first(tile, "profile-tile-link-label").textContent, "Open post");
    assert.equal(buttons[index].textContent, "Report post");
  }

  const names = [...tiles.map(tile => first(tile, "profile-tile-link-label")), ...buttons].map((control) => control.getAttribute("aria-label"));
  assert.equal(new Set(names).size, 4, "four controls, four names");
  for (const name of names) assert.doesNotMatch(name, /null|undefined|,\s*$|,\s*,|\s{2}/);

  // Placeholders wear .profile-tile too, and a skeleton stands for no post at
  // all, so none of them may offer a control that claims to open or report one.
  const loading = createElement("div");
  renderProfileGrid(loading, [], { state: "loading", author: "Mina", onReport: () => {} });
  const claimed = walk(loading, (node) => /^(Open|Report) post/.test(node.getAttribute("aria-label") ?? ""));
  assert.equal(claimed.length, 0, "a placeholder named a post it does not have");
  assert.equal(byClass(loading, "post-report-button").length, 0);
  assert.equal(byClass(loading, "profile-tile-link-label").length, 0);
});

// The two facts a name is built from can both be missing, and neither may become
// a hole in the name a reader hears. "Guest" is the display name People falls
// back to, so it is a name like any other and gets no special case.
test("a Guest post and a post with no display name are both named well-formed", () => {
  const container = createElement("div");
  const guest = { ...imagePost, id: "p-guest", author: "Guest" };
  const nameless = { ...imagePost, id: "p-nameless", author: "   ", createdAt: "2026-07-02T09:00:00.000Z" };
  renderProfileGrid(container, [guest, nameless], { author: "Guest", onReport: () => {} });

  const tiles = byClass(container, "profile-tile").filter((tile) => !tile.classes.includes("profile-tile-skeleton"));
  assert.equal(tiles.length, 2);
  const dates = tiles.map((tile) => first(tile, "profile-tile-date").textContent);
  assert.equal(first(tiles[0], "profile-tile-link-label").getAttribute("aria-label"), `Open post by Guest, ${dates[0]}`);
  // The clause with nothing in it is dropped, not printed empty: no "by , ", no
  // "by undefined", and still a name of its own.
  assert.equal(first(tiles[1], "profile-tile-link-label").getAttribute("aria-label"), `Open post ${dates[1]}`);
  const names = [...tiles.map(tile => first(tile, "profile-tile-link-label")), ...byClass(container, "post-report-button")].map((node) => node.getAttribute("aria-label"));
  assert.equal(new Set(names).size, 4);
  for (const name of names) assert.doesNotMatch(name, /null|undefined|,\s*$|,\s*,|\s{2}/);
});

test("a dead image leaves the caption and the link intact", () => {
  const container = createElement("div");
  renderProfileGrid(container, [imagePost], { author: "Mina" });

  const media = first(container, "profile-media");
  assert.equal(media.dataset.state, "loading");
  assert.equal(first(container, "profile-media-fallback").hidden, true);

  tags(container, "IMG")[0].dispatch("error");
  assert.equal(media.dataset.state, "error");
  assert.equal(tags(container, "IMG").length, 0, "the broken image element is removed");
  assert.equal(first(container, "profile-media-fallback").hidden, false);
  // The tile is still a working link with a name.
  const tile = first(container, "profile-tile");
  assert.equal(first(tile, "profile-tile-link-label").href, "/post.html?id=p-image&author=Mina&from=profile");
  assert.equal(first(tile, "profile-tile-caption").textContent, "Focus rings landed everywhere.");
});

test("a loaded image settles to ready and keeps the fallback hidden", () => {
  const container = createElement("div");
  renderProfileGrid(container, [imagePost], { author: "Mina" });
  tags(container, "IMG")[0].dispatch("load");
  assert.equal(first(container, "profile-media").dataset.state, "ready");
  assert.equal(first(container, "profile-media-fallback").hidden, true);
});

test("the first load reserves a skeleton grid instead of a blank panel", () => {
  const container = createElement("div");
  const status = createElement("div");
  renderProfileGrid(container, [], { state: "loading", author: "Mina", statusRegion: status });
  assert.equal(container.getAttribute("aria-busy"), "true");
  const skeleton = first(container, "profile-grid-skeleton");
  // The status region is the announcement; the cells reserve the image,
  // caption, metadata, and action hierarchy without claiming six fetched posts.
  assert.equal(skeleton.getAttribute("aria-hidden"), "true");
  assert.equal(skeleton.getAttribute("inert"), "");
  assert.equal(status.textContent, "Image posts are loading. Each one was published on Social.");
  assert.equal(byClass(skeleton, "profile-tile-skeleton").length, 6);
  assert.equal(byClass(skeleton, "skeleton-media-square").length, 6);
  assert.equal(byClass(skeleton, "skeleton-meta").length, 6);
  assert.equal(byClass(skeleton, "skeleton-line-action").length, 6);
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "image").length, 6);
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "caption").length, 6);
  assert.equal(walk(skeleton, (node) => node.dataset.loadingRegion === "metadata").length, 6);
  assert.equal(tags(skeleton, "A").length + tags(skeleton, "BUTTON").length, 0);
  assert.equal(byClass(container, "empty-state").length, 0);
});

test("pending and failed requests never expose stale posts", () => {
  for (const state of ["loading", "error"]) {
    const container = createElement("div");
    renderProfileGrid(container, [imagePost], { state, author: "Mina" });
    assert.equal(container.getAttribute("aria-busy"), String(state === "loading"));
    assert.equal(tags(container, "A").length, 0, `${state} exposes no stale post links`);
    assert.equal(byClass(container, "profile-tile-skeleton").length, state === "loading" ? 6 : 0);
  }
});

// The panel offers what this page can do about an empty grid, and nothing else.
// Publishing happens in Paint and on Social, and the .feed-create sequence under
// the grid states that path in order and in full; this panel used to restate
// three of its steps as two links in two other labels (#2497).
test("a completed empty profile names the selected display name and offers the picker", () => {
  const container = createElement("div");
  renderProfileGrid(container, [], { author: "Mina" });
  const empty = first(container, "empty-state");
  assert.equal(first(empty, "empty-title").textContent,
    "The display name “Mina” has no image posts yet.");
  const actions = byClass(empty, "empty-action");
  assert.equal(actions.length, 2);
  assert.equal(actions[0].textContent, "Choose another display name");
  assert.equal(actions[0].href, "#profile-name-picker");
  assert.equal(actions[0].tagName, "A");
  // One direct route to Social's composer (#3002), after the on-page recovery;
  // the steps themselves are not restated here (#2497).
  assert.equal(actions[1].textContent, PUBLISH_ON_SOCIAL);
  assert.equal(actions[1].href, "/social.html#post-form");
  assert.equal(tags(empty, "A").length, 2);
});

test("a failed load is offered a retry, not a false empty state", () => {
  const container = createElement("div");
  let retried = 0;
  renderProfileGrid(container, [], { state: "error", author: "Mina", onRetry: () => { retried += 1; } });
  assert.equal(first(container, "empty-title").textContent, "Image posts could not be loaded.");
  const retry = first(container, "empty-action");
  assert.equal(retry.tagName, "BUTTON");
  assert.equal(retry.type, "button");
  retry.dispatch("click");
  assert.equal(retried, 1);
});

test("re-rendering replaces the previous grid rather than appending to it", () => {
  const container = createElement("div");
  renderProfileGrid(container, [imagePost, olderImagePost], { author: "Mina" });
  renderProfileGrid(container, [imagePost], { author: "Mina" });
  assert.equal(byClass(container, "profile-tile").length, 1);
  assert.equal(container.children.length, 1);
});

/* ------------------------------- page wiring ------------------------------ */

test("the profile and post pages are wired, labelled, and reachable", async () => {
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const [home, social, profile, profileWiring, detail, detailWiring, component, detailComponent] = await Promise.all([
    read("src/index.html"), read("src/social.html"), read("src/profile.html"), read("src/profile-page.js"),
    read("src/post.html"), read("src/post-page.js"), read("src/profile.js"), read("src/post-detail.js"),
  ]);

  // A page nothing links to is a page nobody finds.
  assert.match(home, /href="\/profile\.html"/);
  assert.match(social, /href="\/profile\.html"/);

  assert.match(profile, /id="profile-grid"/);
  // The picker's label says what choosing an entry does, in the words Social's
  // own feed toolbar uses ("Filter posts by display name"), and names what is
  // being chosen with the term the composer, the feed filter, and this page's
  // own description all use. "Show posts by" alone left the menu's contents
  // unnamed, so the page described them as one thing and every other surface as
  // another; "Filter by display name" named the filtered thing nowhere, so the
  // same control was labelled two ways across two pages (#2542). The one word
  // that differs from Social's label is the one this page earns: People shows
  // image posts and only image posts.
  assert.match(profile, /<legend id="profile-author-label">Filter image posts by display name<\/legend>/);
  // The group is what the hint describes, and the container profile.js fills is
  // inside it, so the instruction is attached to the controls rather than to one
  // of them.
  assert.match(profile, /<fieldset class="filter-group"[^>]*aria-describedby="profile-author-hint profile-filter-hint">/);
  // And the hint says what the grid below holds — once. It used to define the
  // term instead — "The display name is the name shown on each post." — and
  // after that it defined the filter as itself, which a reader could take in
  // whole and still not know that pressing one narrows the grid below, so the
  // one sentence attached to the control explained nothing about the control.
  // Then it said the useful thing and said it again in the imperative, which is
  // the restatement #2657 took out: one sentence, no second copy of it.
  // What follows it is a different fact (#3144): a display name is a label,
  // not a profile, said beside the label rather than only under the grid.
  assert.match(profile, /<p class="hint profile-toolbar-hint" id="profile-author-hint">\s*The list below shows only the image posts published under the selected display name\. A display name is a label on a post, not a profile or account\.\s*<\/p>/);
  assert.doesNotMatch(profile, /Choose another display name to update the image-(post|page) list/,
    "the picker hint restates itself in the imperative again");
  assert.doesNotMatch(profile, /The display name is the name shown on each post\./);
  assert.doesNotMatch(profile, /is the current filter/,
    "the hint defines the filter as itself again");
  assert.match(profile, /<div class="filter-options" id="profile-author"><\/div>/);
  // The picker is buttons, not a menu: an option list can hold the count but
  // cannot hold a pressed state a reader can see.
  assert.doesNotMatch(profile, /<select/);
  assert.match(profile, /id="profile-announcer"[^>]*aria-live="polite"/);
  assert.match(profile, /src="\/profile-page\.js"/);
  assert.match(profileWiring, /\/api\/social-posts\?limit=100/);

  assert.match(detail, /id="post-detail"/);
  assert.match(detail, /src="\/post-page\.js"/);
  assert.match(detailWiring, /\/api\/social-posts\//);

  // No innerHTML in any interactive layer: no user-generated HTML executes here.
  assert.doesNotMatch([component, detailComponent, profileWiring, detailWiring].join("\n"), /innerHTML/);
});

// One name for the thing the picker selects, on the page and on the post. The
// page used to describe itself with one word ("one demo persona's image posts")
// and label its picker with another, so a reader could not tell whether the menu
// held what the sentence promised. The surviving term is the one a post already
// carries: Social's composer field and its feed filter both say "display name".
//
// Pinned as a shared term rather than as one exact sentence, so the copy can be
// rewritten freely and only a second word for the same concept fails.
test("the People picker and the page's own description use one term for what is selected", async () => {
  const html = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");
  const TERM = "display name";
  const RIVALS = [/demo persona/i, /\bpersona\b/i, /\bprofile\b/i, /\baccount\b/i, /\bauthor\b/i];
  const between = (pattern) => html.match(pattern)?.[1] ?? "";
  const surfaces = [
    // The line under the heading is where the page states what it shows now, so
    // it is the copy that has to use the picker's own term. The intro below it
    // used to open on that rule and no longer repeats it.
    ["page tagline", between(/<p class="profile-lede" id="page-tagline">([\s\S]*?)<\/p>/)],
    ["picker label", between(/<legend id="profile-author-label">([\s\S]*?)<\/legend>/)],
    ["picker hint", between(/<p class="hint profile-toolbar-hint" id="profile-author-hint">([\s\S]*?)<\/p>/)],
  ];

  // The picker hint names two rivals once, to deny them (#3144): a display name
  // is not a profile or account. Only that exact denial is exempt; any other
  // "profile" or "account" in the hint still fails below.
  const DENIAL = "A display name is a label on a post, not a profile or account.";
  assert.equal(surfaces[2][1].split(DENIAL).length - 1, 1, "the picker hint must say once that a display name is not a profile");
  for (const [surface, copy] of surfaces) {
    assert.notEqual(copy, "", `the ${surface} must still be on the page`);
    assert.ok(copy.includes(TERM), `the ${surface} must call the selected thing a "${TERM}": ${copy.trim()}`);
    for (const rival of RIVALS)
      assert.doesNotMatch(copy.replace(DENIAL, ""), rival, `the ${surface} must not name the same thing a second way`);
  }

  // The intro is still there, and it may not reintroduce a second word for what
  // the picker selects just because it stopped stating the rule itself.
  const intro = between(/<p class="profile-lede hint">([\s\S]*?)<\/p>/);
  assert.notEqual(intro, "", "the page intro must still be on the page");
  for (const rival of RIVALS)
    assert.doesNotMatch(intro, rival, "the page intro must not name the selected thing a second way");

  // The line about publishing keeps the term too: a reader is told how to put a
  // picture here, and it has to be the same word they just picked by. It leads
  // on the result, in the term, and the publishing step stays a link — pinned to
  // the term and the link rather than to the whole sentence, which is the helper
  // beside the grid and is worded with Social's composer.
  assert.match(html, /A published post with an image appears on People, under the display name you publish it with\./);
  assert.match(html, /then select “Use this image in a Social post”\. From a file: when you write a Social post, select Choose image to add an image from this device\. Either way, fill in the required image description\. <a[^>]+>Publish a post on Social<\/a>\. A published post with an image appears on People, under the display name you publish it with\./);
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  assert.match(social, /<label for="post-author">Display name <span class="label-optional">\(optional\)<\/span><\/label>/,
    "the composer names the same thing the picker selects");
});

test("the header shows who this is and what the counts mean", () => {
  const elements = {
    avatar: createElement("span"),
    name: createElement("span"),
    summary: createElement("p"),
  };
  renderProfileHeader(elements, "Mina Okafor", { total: 3, withImages: 2, likes: 6, latest: "2026-07-15T09:00:00.000Z" },
    { count: 2 });
  assert.equal(elements.avatar.textContent, "MO");
  assert.equal(elements.avatar.getAttribute("aria-hidden"), "true", "the avatar is decoration beside the name");
  // The chip states what is on screen: how many image posts, published under
  // which display name. The count is the caller's — the tiles it is about to
  // draw — not a second figure derived here.
  assert.equal(elements.name.textContent, "Showing 2 image posts published as Mina Okafor.");
  assert.match(elements.summary.textContent, /^2 image posts · 3 posts in total · last posted /);
  // The header writes the display name into exactly one of the elements it
  // touches. The heading beside them carries it a second time and that is the
  // whole budget for this region: the avatar must not spend a copy because it is
  // initials nobody should hear, and the counts line must not because it is read
  // directly under a heading that has just said the name.
  const written = [elements.avatar, elements.name, elements.summary]
    .filter((node) => node.textContent.includes("Mina Okafor"));
  assert.deepEqual(written, [elements.name], `${written.length} of the header's lines print the display name`);
});

// The reported defect: the line over the grid reported the page's internal state
// — "People is filtered to Ari." — which names a mechanism rather than a result,
// and left the reader to find the number somewhere else on the page.
test("the identity line says how many image posts are showing and under which name", () => {
  assert.equal(profileActiveFilterLine("Ari", 4), "Showing 4 image posts published as Ari.");
  // Counted the way every other number on this page is counted, so one image
  // post never lands as "1 image posts".
  assert.equal(profileActiveFilterLine("Bea", 1), "Showing 1 image post published as Bea.");
  assert.equal(profileActiveFilterLine("Bea", 1).includes(countLabel(1, "image post")), true);
  // A settled zero is its own sentence in the same voice, under the same name.
  // It is not the grid's empty state and does not borrow its words: that panel
  // still says what fills the grid, one region below.
  assert.equal(profileActiveFilterLine("Ari", 0), "Ari has no image posts yet.");
  assert.notEqual(profileActiveFilterLine("Ari", 0), profileEmptyText("Ari"));
  assert.notEqual(profileActiveFilterLine("Ari", 0), EMPTY_SUMMARY_LINE);
  // Nothing counted yet is not a zero: the pre-hydration frame and a first load
  // in flight name the display name and claim no number, exactly as the results
  // heading and the picker's "Counting…" do beside it.
  assert.equal(profileActiveFilterLine("Ari"), "Showing image posts published as Ari.");
  assert.equal(profileActiveFilterLine("Ari", null), profileActiveFilterLine("Ari"));
  assert.doesNotMatch(profileActiveFilterLine("Ari", null), /\d/);
  // The term the picker, the composer and Social's feed filter all use, and no
  // second word for it anywhere in the sentence.
  for (const rival of [/\bhandle\b/i, /\busername\b/i, /\bauthor\b/i, /\bposter\b/i, /\bprofile\b/i])
    for (const count of [null, 0, 1, 4])
      assert.doesNotMatch(profileActiveFilterLine("Ari", count), rival);
  // A name that is markup is text like any other: this line is written through
  // textContent, so it is carried whole rather than escaped or trimmed.
  assert.equal(profileActiveFilterLine('<a href="#">Social</a>', 2),
    'Showing 2 image posts published as <a href="#">Social</a>.');
});

// The reported defect (#2043): a first load with an empty grid asserted a
// filtered, sorted result under a named person — the heading, the sentence under
// it and the initials beside it all naming whoever the seed had guessed, painted
// beside a filter row saying display names become available when image posts
// load. The claim is what goes; the placeholders stay exactly as they were.
test("a first load with nothing on screen names no display name and claims no result", () => {
  const elements = { avatar: createElement("span"), name: createElement("span"), summary: createElement("p") };
  renderProfileHeader(elements, "Mina Okafor", { total: 0, withImages: 0, likes: 0, latest: null }, { pending: true });

  // Nothing in this header carries a person, in any of the three ways it used to.
  for (const node of [elements.avatar, elements.name]) assert.equal(node.textContent, "");
  assert.equal(elements.avatar.getAttribute("aria-hidden"), "true", "the reserved chip started announcing itself");
  assert.equal(profileActiveFilterLine("Mina Okafor", null, { pending: true }), "");
  assert.equal(profileActiveFilterLine("Mina Okafor", 3, { pending: true }), "");
  assert.equal(profileActiveFilterLine("Mina Okafor", null, { pending: true, counting: true }), "");
  // And the heading is the content type, with no name, no count and no ordering
  // claim attached to either.
  assert.equal(profileResultsHeading("Mina Okafor", null, { pending: true }), "Image posts");
  assert.equal(PENDING_RESULTS_HEADING, "Image posts");
  assert.doesNotMatch(PENDING_RESULTS_HEADING, /Mina|Okafor|\d|newest first/i);

  // The moment there is something to be true about, both go back to the strings
  // the loaded page has always rendered, byte for byte.
  assert.equal(profileResultsHeading("Mina Okafor", 3), "Mina Okafor · 3 image posts (unverified display name, not a profile or account)");
  assert.equal(profileResultsHeading("Mina Okafor"), "Mina Okafor · image posts (unverified display name, not a profile or account)");
  assert.equal(profileActiveFilterLine("Mina Okafor", 3), "Showing 3 image posts published as Mina Okafor.");
  renderProfileHeader(elements, "Mina Okafor", { total: 3, withImages: 3, likes: 0, latest: null }, { count: 3 });
  assert.equal(elements.avatar.textContent, "MO");
  assert.equal(elements.name.textContent, "Showing 3 image posts published as Mina Okafor.");
});

test("an empty header states the situation once, in image-post terms", () => {
  const elements = { avatar: createElement("span"), name: createElement("span"), summary: createElement("p") };
  renderProfileHeader(elements, "Mina Okafor", { total: 0, withImages: 0, likes: 0, latest: null }, { count: 0 });
  // A settled zero is said plainly, under the name that was chosen, rather than
  // reported as a filter the reader has to interpret.
  assert.equal(elements.name.textContent, "Mina Okafor has no image posts yet.");
  // The empty line states the situation and names nobody: the heading above it
  // says "Mina Okafor · 0 image posts", so this line is read against a subject
  // the region has already given, and it used to open on that name as a third
  // visible copy of it. It still does not name the surface — it is never true
  // that "People" has no image posts, only that this display name has none.
  assert.equal(elements.summary.textContent, EMPTY_SUMMARY_LINE);
  assert.equal(elements.summary.textContent, "No image posts under this display name yet.");
  assert.doesNotMatch(elements.summary.textContent, /Mina/);
  // The description states the state; the grid's empty state gives the action.
  // Neither repeats the other's sentence — that repetition was the bug.
  assert.notEqual(elements.summary.textContent, profileEmptyText("Mina Okafor"));
});

test("the description carries the posted-but-no-images case, so the empty state need not", () => {
  // The old empty state spelled this out in a second paragraph. The counts say
  // it better, and they say it in one place.
  assert.equal(
    profileSummaryText({ total: 3, withImages: 0, likes: 0, latest: null }),
    "0 image posts · 3 posts in total",
  );
  // And it states the empty case without a display name, whatever it is passed:
  // the line is read under a heading that has already named one.
  assert.equal(
    profileSummaryText({ total: 0, withImages: 0, likes: 0, latest: null }),
    EMPTY_SUMMARY_LINE,
  );
});

test("the empty profile says it once across the whole page", () => {
  // Regression guard for the reported defect: the description, the heading
  // count, and the grid each used to hold their own copy of this sentence, and
  // two of them held it word-for-word.
  const summary = { total: 0, withImages: 0, likes: 0, latest: null };
  const elements = { avatar: createElement("span"), name: createElement("span"), summary: createElement("p") };
  renderProfileHeader(elements, "Mina", summary);
  const grid = createElement("div");
  renderProfileGrid(grid, [], { author: "Mina" });

  const spoken = [
    elements.summary.textContent,
    first(grid, "empty-title").textContent,
    profileAnnouncement("Mina", 0),
  ];
  // The announcement is the one place that may restate the description, because
  // a live region has no page around it to borrow context from.
  const onPage = spoken.slice(0, 2);
  assert.equal(new Set(onPage).size, onPage.length, "no two page regions print the same sentence");
  // The retired identity line is gone from the page and from the announcement
  // both: the name is carried by the zero state now, and the counts line states
  // the same fact without it, because the heading over it has already given the
  // subject and this page keeps the display name to two visible elements there.
  assert.equal(onPage.filter((text) => text.includes(retiredEmptyLine("Mina"))).length, 0);
  assert.equal(spoken.filter((text) => text.includes(retiredEmptyLine("Mina"))).length, 0);
  assert.equal(onPage.filter((text) => text.includes("Mina")).length, 1);
  assert.equal(onPage.filter((text) => text === EMPTY_SUMMARY_LINE).length, 1);
  assert.equal(onPage.filter((text) => text.includes("display name")).length, 2);
  // Neither the identity line nor the grid prints a bare count: an empty name
  // reads one sentence here and one sentence there. The zero itself belongs to
  // the results heading, which states it against a display name
  // (profileResultsHeading) rather than as a figure standing on its own.
  assert.equal(onPage.filter((text) => text.includes(countLabel(0, "image post"))).length, 0);
  assert.equal(profileResultsHeading("Mina", 0), "Mina · 0 image posts (unverified display name, not a profile or account)");
  assert.equal(profileAnnouncement("Mina", 0), "The display name “Mina” has no image posts yet.");
  // Social's settled sentence with this page's noun in it, closing clause and
  // all: "Showing 12 posts, newest first." there, this here.
  assert.equal(profileAnnouncement("Mina", 2), "Showing 2 image posts by Mina, newest first.");
  assert.equal(profileAnnouncement("Mina", 1), "Showing 1 image post by Mina, newest first.");
});

// A selected display name with nothing under it reads one way, whether or not
// another name in the same feed has pictures. This layer is given no view of the
// rest of the feed to reach a second wording with, and that is the point: the
// two zero states this page used to keep apart are one, so nothing a caller
// knows about the filter can bring the other one back.
test("the zero state does not vary with what the rest of the feed holds", () => {
  const grid = createElement("div");
  renderProfileGrid(grid, [], { state: "ready", author: "Ari" });
  const panel = first(grid, "empty-state");
  assert.equal(first(panel, "empty-title").textContent, profileEmptyText("Ari"));
  assert.equal(byClass(grid, "empty-state").length, 1, "one zero state, not two");
  assert.equal(byClass(grid, "empty-state-filtered").length, 0);

  // The same call carrying every option the retired filtered panel was fed.
  // They are not read any more, so they cannot change a word of this.
  const withFilter = createElement("div");
  renderProfileGrid(withFilter, [], {
    state: "ready", author: "Ari", total: 3, clearTo: "Zed", onClearFilters: () => {},
  });
  assert.equal(first(withFilter, "empty-title").textContent, profileEmptyText("Ari"));
  const actions = byClass(withFilter, "empty-action");
  assert.deepEqual(actions.map((action) => action.textContent), ["Choose another display name", PUBLISH_ON_SOCIAL]);
  assert.equal(actions[0].href, "#profile-name-picker");
  // No button anywhere: the way back to a populated view is the picker above,
  // which is on screen in both of these situations.
  assert.equal(tags(withFilter, "BUTTON").length, 0);
});

test("the waiting line names image posts once without duplicating the selected display name", () => {
  assert.equal(loadingSummaryText(), "Image posts are loading. Each one was published on Social.");
  assert.equal(loadingSummaryText("Zed"), "Image posts are loading. Each one was published on Social.");
});

// People cannot publish anything, so it sends a visitor to Social's composer —
// once, from the publishing step in the helper beside the grid. It used to send
// them from the wait over the grid as well, in the same bytes, which is how one
// screen came to tell a visitor to go and publish twice (#2735); the wait names
// the source of the image posts now and makes no offer, and
// tests/feed-one-state.test.js pins that half.
//
// Both offers used to name a control Social did not have: the wait said "Open
// Social to publish an image post" and the step said "Write a post on Social",
// while the button that opens the composer read something else again (#2181).
// Comparing People's strings to each other would not have caught that, so the
// step is read off the one exported phrase.
//
// That phrase used to be built from Social's composer label, so People's words
// were the words on the button a reader arrived at. Social's trigger is "Write a
// post" now and its submit is "Publish post" (#2389), and People's phrase is
// deliberately neither: it names the act and the page that can perform it. What
// keeps the promise is the href — /social.html#post-form opens the composer on
// arrival — so this test pins the destination rather than a shared label.
test("People offers the trip to Social's composer in one phrase, in one place", async () => {
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  const opener = social.match(/<button[^>]*id="post-compose-open"[^>]*>([^<]*)<\/button>/);
  assert.notEqual(opener, null, "Social ships no control that opens the composer");
  const composerLabel = opener[1].trim();
  // Both halves, so a control that renders nothing cannot satisfy this on an
  // empty string that every sentence contains.
  assert.ok(composerLabel.length > 0, "Social's composer control renders no label");
  assert.equal(composerLabel, COMPOSE_POST_LABEL,
    "the shared compose label drifted from the button Social renders");
  assert.equal(COMPOSE_POST_LABEL, "Write a post",
    "Social's composer trigger drifted, so People's route may name the wrong act");

  // People's one phrase for the trip names the act and the page it happens on,
  // and nothing else is added, so a reader who follows the offer meets the words
  // the page gave them.
  assert.equal(PUBLISH_ON_SOCIAL, "Publish a post on Social");
  // And the wait over the grid is not a second copy of it (#2735).
  assert.equal(loadingSummaryText(), "Image posts are loading. Each one was published on Social.");
  assert.doesNotMatch(loadingSummaryText(), new RegExp(PUBLISH_ON_SOCIAL),
    "the wait offers the trip the helper beside the grid already offers");

  const html = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");
  const step = html.match(/<a class="text-link" id="profile-publish-route" href="([^"]*)">([^<]*)<\/a>/);
  assert.notEqual(step, null, "People offers the publishing step as something other than a link");
  // The link's whole text is the accessible name, so the name a screen reader
  // announces is the same findable action the sighted reader is given.
  assert.equal(step[2], PUBLISH_ON_SOCIAL);
  assert.equal(step[1], "/social.html#post-form", "the step stopped pointing at Social's composer");
  assert.equal(html.includes(loadingSummaryText()), true,
    "the authored wait drifted from the one the module writes over it");

  // And the retired name is gone from both of People's layers: the paragraph a
  // visitor reads before hydration, and the sentence the module renders.
  // Twice, deliberately: the opening sentence says where an image post is
  // published before any Paint or file step (#2994), and the link is the one
  // way there. A third mention is the repetition #2735 removed.
  const invitation = textOf(parseHtml(html).querySelector(".feed-create"));
  assert.equal((invitation.match(/on Social/g) ?? []).length, 2,
    "People offers the trip to Social more than twice in the one paragraph");
  assert.ok(invitation.trim().startsWith("People shows image posts. To add your image post, publish it on Social,"),
    "People's steps no longer open by saying publishing happens on Social");
  assert.equal(invitation.split(PUBLISH_ON_SOCIAL).length - 1, 1,
    "People links the trip to Social more than once");
  assert.doesNotMatch(loadingSummaryText(), /Open Social/,
    "the wait still names the trip a second way");
});

test("the profile page's static copy does not drift from the module's", async () => {
  // profile.html renders before the module runs, so its defaults are what a
  // first-time visitor actually reads first. That frame used to ship the empty
  // state — a verdict about a name nobody had chosen, and a false one for the
  // seeded feed — so it now says only that the counting has not happened yet.
  const html = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");
  // The counts line ships with nothing in it. It used to wait as "Counting
  // image posts…" beside a status region that already said the image posts were
  // loading, which is one wait described twice; profile.js takes the element out
  // of the document entirely while a fetch is open, and the placeholder wording
  // is gone from the page.
  assert.match(html, /id="profile-summary"><\/p>/);
  assert.doesNotMatch(html, new RegExp(retiredEmptyLine("Ari")));
  // People's one retrieval status names the content type and where it comes
  // from; the heading already names the selected display name.
  assert.equal(loadingSummaryText("Ari"), "Image posts are loading. Each one was published on Social.");
  // And the connection line ships wordless. Its promise used to be authored
  // above the status that says the image posts are still loading, so the frame
  // with nothing in it made a promise and then admitted it had nothing — two
  // statuses, in the worse order. profile.js writes the sentence when it puts
  // the line back on a rendered grid; tests/live-connection-copy.test.js owns
  // the three states it can be in.
  assert.match(html, /id="profile-status"><\/span>/);
  assert.doesNotMatch(html, /will appear here on their own/);
  assert.equal((html.match(new RegExp(loadingSummaryText("Ari"), "g")) ?? []).length, 1,
    "People renders one authoritative loading message");
  assert.doesNotMatch(html, new RegExp(FEED_LOADING_LINE), "People is announcing Social's feed again");
  // The results heading ships the same words the module writes there, so the
  // frame before hydration reads as the state it is in — and that state is a
  // page with no posts on it, by anybody. It shipped "Ari · image posts", the
  // largest heading on the page, naming a display name the seed had guessed over
  // six placeholders (#2043); it now ships the region's plain noun, which is
  // what the module writes for a first load with an empty grid.
  assert.match(html, new RegExp(`id="grid-title">${profileResultsHeading("Ari", null, { pending: true })}<`));
  assert.equal(profileResultsHeading("Ari", null, { pending: true }), PENDING_RESULTS_HEADING);
  assert.doesNotMatch(html, /id="grid-title">[^<]*·/, "the static heading names a display name nobody has published as");
  assert.doesNotMatch(html, /id="grid-title">[^<]*\d/, "the static heading counts posts nobody has counted");
  // And the sentence under it ships with nothing in it and out of the reader's
  // way, rather than claiming a filtered, sorted view of a named person. The
  // initials beside it are gone for the same reason: two letters standing for
  // whoever the seed guessed.
  assert.match(html, /id="profile-name" hidden><\/p>/);
  assert.match(html, /id="profile-avatar" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(html, new RegExp(profileActiveFilterLine("Ari")));
  for (const name of ["Ari", "Zed", "Bea"]) {
    assert.doesNotMatch(html, new RegExp(`published as ${name}`), "the served page still names a display name");
  }
  assert.equal(profileResultsHeading("Ari", 1), `Ari · 1 image post ${DISPLAY_NAME_QUALIFIER}`, "Social's own pluralisation");
  assert.equal(profileResultsHeading("Ari", 3), `Ari · 3 image posts ${DISPLAY_NAME_QUALIFIER}`);
  assert.equal(profileResultsHeading("Ari", 0), `Ari · 0 image posts ${DISPLAY_NAME_QUALIFIER}`);
  // The results panel's count chip is gone, not hidden: the number is the
  // heading's own text now, where the region it names carries it.
  assert.doesNotMatch(html, /id="profile-count"/);
  assert.doesNotMatch(html, /Start by sharing an image/);
});

// #3207: the heading names a display name, so it says in visible words that the
// name is unverified and not a profile or account — and it never claims either.
test("the People results heading names the display name and qualifies it as unverified", async () => {
  assert.equal(DISPLAY_NAME_QUALIFIER, "(unverified display name, not a profile or account)");
  for (const count of [null, 0, 1, 4]) {
    const heading = profileResultsHeading("Zed", count);
    assert.ok(heading.startsWith("Zed · "), heading);
    assert.ok(heading.endsWith(` ${DISPLAY_NAME_QUALIFIER}`), heading);
    assert.doesNotMatch(heading, /published as|Showing \d+ image post|verified (identity|account)|\bZed's (profile|account)/);
  }
  // Markup-like names come back as the same characters: the string is handed to
  // textContent, never parsed (the harness parses no markup, so pin it here).
  const forged = `<img src=x onerror="alert(1)">&amp;`;
  assert.equal(profileResultsHeading(forged, 1), `${forged} · 1 image post ${DISPLAY_NAME_QUALIFIER}`);
  const source = await readFile(new URL("../src/profile.js", import.meta.url), "utf8");
  assert.match(source, /elements\.heading\.textContent = profileResultsHeading\(/);
  // A long name plus the qualifier wraps inside the heading at 390px instead of
  // overflowing it. The harness has no layout, so the rules are the assertion:
  // the page's own sheets wrap the heading anywhere and never clip it.
  const html = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");
  assert.match(html, /<div class="profile-identity-text">\s*(<!--[\s\S]*?-->\s*)?<h2 id="grid-title">/);
  const rules = [];
  for (const sheet of ["styles.css", "social-states.css"]) {
    const css = (await readFile(new URL(`../src/${sheet}`, import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(html.includes(`href="/${sheet}"`), `People does not load ${sheet}`);
    for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const selectors = m[1].split(",").map((part) => part.trim());
      if (selectors.some((s) => s === "#grid-title" || s === ".profile-identity-text h2")) rules.push(m[2]);
    }
  }
  assert.ok(rules.some((body) => /overflow-wrap:\s*anywhere/.test(body)), "the results heading does not wrap a long name");
  for (const body of rules) assert.doesNotMatch(body, /text-overflow:\s*ellipsis|white-space:\s*nowrap|overflow:\s*hidden/);
});


test("empty People recovery follows safely interpolated names and replaces pending/error states", () => {
  const container = createElement("div");
  for (const author of ['<img src=x onerror=alert(1)> & “Mina”', null, ""]) {
    renderProfileGrid(container, [], { state: "loading", author });
    assert.equal(byClass(container, "empty-state").length, 0);
    renderProfileGrid(container, [], { state: "error", author, onRetry() {} });
    assert.equal(tags(container, "A").length, 0);
    renderProfileGrid(container, [], { state: "ready", author });
    const panel = first(container, "empty-state");
    assert.equal(panel.children[0].tagName, "H3");
    assert.equal(panel.children[0].textContent, profileEmptyText(author));
    assert.equal(tags(panel, "IMG").length, 0);
    assert.equal(byClass(container, "feed-status-error").length, 0);
    assert.equal(byClass(container, "profile-skeleton").length, 0);
    assert.deepEqual(tags(panel, "A").map(link => link.href), ["#profile-name-picker", "/social.html#post-form"]);
    assert.equal(panel.children[1].className, "empty-actions");
  }
});


test("an empty People grid with no image posts anywhere has its own words, structure and way out", () => {
  const container = createElement("div");
  const panels = {};
  for (const [key, options] of Object.entries({
    loading: { state: "loading" },
    error: { state: "error", onRetry() {} },
    selected: { state: "ready" },
    none: { state: "ready", anyImages: false },
  })) {
    renderProfileGrid(container, [], { author: "Guest", ...options });
    // One state at a time: never two panels, never a panel over placeholders.
    assert.ok(byClass(container, "empty-state").length <= 1);
    if (key !== "loading") assert.equal(byClass(container, "profile-tile-skeleton").length, 0);
    panels[key] = textOf(container);
  }
  assert.equal(new Set(Object.values(panels)).size, 4, "two People states share their words");
  renderProfileGrid(container, [], { author: "Guest", anyImages: false });
  const panel = first(container, "empty-state");
  assert.ok(panel.classList.contains("empty-state-none"));
  assert.equal(panel.children[0].tagName, "H3");
  assert.equal(panel.children[0].textContent, NO_IMAGE_POSTS_ANYWHERE);
  assert.equal(panel.children[1].tagName, "P");
  assert.doesNotMatch(textOf(panel), /published as|Guest/);
  assert.deepEqual(tags(panel, "A").map((link) => link.href), ["#profile-create-steps", "/social.html#post-form"]);
  assert.equal(first(panel, "empty-action").textContent, CREATE_STEPS_LABEL);
  assert.equal(profileLoadAnnouncement({ state: "ready", author: "Guest", anyImages: false }), NO_IMAGE_POSTS_ANYWHERE);
  assert.equal(profileLoadAnnouncement({ state: "ready", author: "Guest" }), "The display name “Guest” has no image posts yet.");
});

test("People recovery has a focusable picker destination and wrapping narrow-layout rules", async () => {
  // The repository DOM harness does not calculate layout; pin the CSS safeguards
  // rather than claiming a measured browser viewport assertion.
  const html = await readFile(new URL("../src/profile.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8")
    + await readFile(new URL("../src/social-states.css", import.meta.url), "utf8");
  assert.match(html, /id="profile-name-picker" tabindex="-1"/);
  assert.match(css, /#profile-name-picker:focus-visible\s*\{[^}]*outline:3px solid var\(--focus-ring\)/);
  assert.match(html, /id="profile-create-steps" tabindex="-1"/);
  assert.match(css, /#profile-create-steps:focus-visible\s*\{[^}]*outline:3px solid var\(--focus-ring\)/);
  assert.match(css, /#profile-feed-status \.empty-state\s*\{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.empty-actions\s*\{[^}]*flex-wrap:wrap/);
  assert.match(css, /#profile-feed-status \.empty-actions \.empty-action\s*\{[^}]*max-width:100%;[^}]*box-sizing:border-box/);
});

test("People failure and retry retain contrast, focus and narrow-width safeguards", async () => {
  const base = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/social-states.css", import.meta.url), "utf8");
  // This product opts into light rendering even when the OS prefers dark.
  assert.match(base, /:root\s*\{[^}]*color-scheme:light/);
  assert.match(base, /\.feed-status-action:focus-visible\s*\{[^}]*outline:3px solid var\(--focus-ring\)/);
  assert.match(css, /\.profile-retry\s*\{[^}]*max-width:100%;[^}]*min-height:44px;[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.feed-status-error\s*\{[^}]*border-left-width:5px;[^}]*background:var\(--state-error-wash\);[^}]*color:var\(--state-error-ink\)/);
  const luminance = (hex) => {
    const rgb = hex.match(/\w\w/g).map((pair) => parseInt(pair, 16) / 255)
      .map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05)
    / (Math.min(luminance(a), luminance(b)) + 0.05);
  const token = (name) => css.match(new RegExp(`--${name}:#([0-9a-f]{6})`))[1];
  assert.ok(contrast(token("state-error-ink"), token("state-error-wash")) >= 4.5);
  const action = base.match(/\.feed-status-action\s*\{([^}]+)\}/)[1];
  const ink = action.match(/color:#([0-9a-f]{6})/)[1];
  assert.match(action, /background:#fff;/);
  assert.ok(contrast(ink, "ffffff") >= 4.5);
  assert.ok(contrast("155f9e", "ffffff") >= 3);
});
