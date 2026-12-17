// Image posts at their allowed limits stay legible and in one reading order on
// Social, People and the shared-post page (#2814).
//
// Fixtures are built here, in the public API's wire shape, and go through the
// real normalizers and renderers each page uses: a 280-character body with one
// unbroken token, a 200-character description, a 60-character unbroken display
// name, and portrait, landscape, very narrow (40x1200), tall (1:6) and very wide
// (6:1) images. 60 is the longest name a post can carry: the normalizers drop
// longer ones, so an 80-character fixture would only assert against zero cards.
//
// The stored description is exposed once in a native figcaption. The concise
// image alt and the failed-media placeholder do not repeat that description.
// Real layout checks live in image-post-rendered.test.js (opt-in Chromium).
//
// Layout is CSS-asserted only. The harness models no layout and nothing on these
// pages reads matchMedia, so a 390px shim would only assert itself; what is
// pinned instead is the rule each selector carries in the sheets the page loads.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { byClass, createElement, installDocument } from "./support/dom.js";

installDocument();

const { renderPosts, normalizeSocialApiPosts, MAX_POST_LENGTH, MAX_IMAGE_ALT_LENGTH } = await import("../src/social.js");
const { renderProfileGrid, normalizeProfileApiPosts } = await import("../src/profile.js");
const { renderPostDetail } = await import("../src/post-detail.js");
const { MAX_AUTHOR_LENGTH } = await import("../src/social-identity.js");

const TOKEN = `https://example.com/${"t".repeat(100)}`;
const BODY = `${"Long post words ".repeat(20).slice(0, MAX_POST_LENGTH - TOKEN.length - 1)} ${TOKEN}`;
const DESCRIPTION = `${"A described image, said in full. ".repeat(10).slice(0, MAX_IMAGE_ALT_LENGTH - 1).trimEnd().padEnd(MAX_IMAGE_ALT_LENGTH - 1, "x")}.`;
const NAME = "N".repeat(MAX_AUTHOR_LENGTH);
const SHAPES = [
  { name: "tiny", width: 2, height: 3 },
  { name: "ultra wide", width: 20000, height: 1 },
  { name: "square", width: 800, height: 800 },
  { name: "portrait", width: 900, height: 1200 },
  { name: "landscape", width: 1600, height: 900 },
  { name: "very narrow", width: 40, height: 1200 },
  // #2955: the 1:6 and 6:1 extremes, the wide one previously unexercised.
  { name: "tall", width: 200, height: 1200 },
  { name: "very wide", width: 1200, height: 200 },
];

// Wire shape (src/social-posts-api.js): a UUID id, `source` so the feed keeps
// it, and the flat image columns. The id tail is a valid day of the month.
const wire = (shape, index) => ({
  id: `2814aaaa-0000-4000-8000-00000000001${index}`,
  author: NAME,
  content: BODY,
  timestamp: `2026-07-1${index}T09:00:00.000Z`,
  source: "shiplog-web",
  like_count: 0,
  comment_count: 0,
  image_url: `/media/${shape.name.replace(" ", "-")}.svg`,
  image_alt: DESCRIPTION,
  image_width: shape.width,
  image_height: shape.height,
});

test("the fixtures sit exactly at the limits the composer allows", () => {
  assert.equal(BODY.length, 280);
  assert.ok(BODY.includes(TOKEN), "the body carries one unbroken token");
  assert.equal(DESCRIPTION.length, 200);
  assert.equal(NAME.length, 60);
});

// Each surface: how to draw one post, and the class of each reading step.
const SURFACES = [
  {
    name: "Social",
    draw(container, payload) {
      const posts = normalizeSocialApiPosts(payload);
      assert.equal(posts.length, 1, "the feed dropped the fixture");
      renderPosts(container, posts, { onReport: () => {} });
    },
    steps: { meta: "post-author", text: "post-caption", image: "post-image", description: "post-image-description", action: "release-detail-link" },
    actions: ["post-people", "release-detail-link", "post-report-button"],
  },
  {
    name: "People",
    draw(container, payload) {
      const posts = normalizeProfileApiPosts(payload);
      assert.equal(posts.length, 1, "People dropped the fixture");
      renderProfileGrid(container, posts, { author: NAME, onReport: () => {} });
    },
    steps: { meta: "profile-tile-author", text: "profile-tile-caption", image: "profile-image", description: "profile-tile-description", action: "profile-tile-link-label" },
    actions: ["profile-tile-author", "profile-tile-link-label", "post-report-button"],
  },
  {
    name: "the post page",
    draw(container, payload) {
      const [post] = normalizeProfileApiPosts(payload);
      assert.ok(post, "the permalink's normalizer dropped the fixture");
      renderPostDetail(container, post, { location: { origin: "https://shiplog.test" } });
    },
    steps: { meta: "detail-author-link", text: "detail-caption", image: "detail-image", description: "detail-image-description", action: "share-button" },
    actions: ["detail-author-link", "share-button"],
  },
];

function documentOrder(root) {
  const order = [];
  const walk = (node) => { for (const child of node.children ?? []) { order.push(child); walk(child); } };
  walk(root);
  return order;
}

// How many times assistive tech meets `text`: an img alt, an element's own text
// outside any aria-hidden or hidden subtree, and an aria-describedby or
// aria-labelledby reference (references read hidden content too).
function exposures(root, text) {
  const ids = new Map();
  const index = (node) => { for (const child of node.children ?? []) { if (child.id) ids.set(child.id, child); index(child); } };
  index(root);
  let count = 0;
  const walk = (node) => {
    if (!node.getAttribute) return;
    for (const attribute of ["aria-describedby", "aria-labelledby"]) {
      for (const id of (node.getAttribute(attribute) ?? "").split(/\s+/)) {
        if (ids.get(id)?.textContent.includes(text)) count += 1;
      }
    }
    if (node.getAttribute("aria-hidden") === "true" || node.hidden) return;
    if (node.tagName === "IMG" && node.alt === text) count += 1;
    if (node.ownText?.includes(text)) count += 1;
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return count;
}

for (const surface of SURFACES) {
  for (const [index, shape] of SHAPES.entries()) {
    test(`${surface.name}: a ${shape.name} image post at every limit reads in one order, whole`, () => {
      const container = createElement("div");
      surface.draw(container, { posts: [wire(shape, index)] });

      const order = documentOrder(container);
      const at = (className) => {
        const nodes = byClass(container, className);
        assert.equal(nodes.length, 1, `${surface.name}: expected one .${className}`);
        return order.indexOf(nodes[0]);
      };
      const { meta, text, image, description, action } = surface.steps;
      assert.ok(at(meta) < at(text), "posting metadata leads the post's words");
      assert.ok(at(text) < at(image), "the post's words lead the image");
      assert.ok(at(image) < at(description), "the description follows the image");
      const metadata = byClass(container, surface.name === "People" ? "profile-tile-meta" : "post-metadata")[0];
      assert.ok(at(description) < order.indexOf(metadata), "secondary metadata follows the description");
      assert.ok(order.indexOf(metadata) < at(action), "metadata precedes actions");
      assert.ok(at(description) < at(action), "the post's action closes the post");

      // Every string whole: nothing truncated by the renderer.
      assert.equal(byClass(container, text)[0].textContent, BODY);
      assert.ok(byClass(container, description)[0].textContent.endsWith(DESCRIPTION));
      assert.ok(container.textContent.includes(NAME),
        "the display name is printed whole");

      // The image keeps its intrinsic shape, so the frame reserves it.
      const img = byClass(container, image)[0];
      assert.equal(img.width, shape.width);
      assert.equal(img.height, shape.height);

      // One exposure on every surface: the alt names the image, and the visible
      // caption is its aria-hidden half that nothing references (#3036).
      const caption = byClass(container, description)[0];
      assert.equal(caption.tagName, "FIGCAPTION");
      assert.equal(caption.getAttribute("aria-hidden"), null);
      assert.equal(img.alt, "Posted image");
      for (const node of order) {
        const ids = (node.getAttribute?.("aria-describedby") ?? "").split(/\s+/);
        assert.equal(ids.includes(caption.id ?? "\u0000"), false, "nothing re-reads the caption through an ARIA reference");
      }
      assert.equal(exposures(container, DESCRIPTION), 1, `${surface.name}: loaded`);

      // A dead image leaves the same caption exposed, still exactly once.
      img.dispatch("error");
      assert.equal(byClass(container, image).length, 0);
      assert.equal(exposures(container, DESCRIPTION), 1, `${surface.name}: failed`);
      img.dispatch("load");
      assert.equal(exposures(container, DESCRIPTION), 1, "late load cannot erase the fallback");
      assert.ok(container.textContent.includes("Image unavailable"));

      // Every action is a native control with words on it, reachable by Tab.
      for (const className of surface.actions) {
        const control = byClass(container, className)[0];
        assert.ok(control, `${surface.name}: .${className} is missing`);
        assert.ok(["A", "BUTTON"].includes(control.tagName), `.${className} is not keyboard reachable`);
        assert.notEqual(control.getAttribute("tabindex"), "-1");
        assert.ok(control.textContent.trim().length > 0, `.${className} has no text label`);
      }
    });
  }
}

for (const surface of SURFACES) {
  for (const source of ["", "https://unavailable.example/image.png"]) {
    test(`${surface.name}: unavailable source retains long description and native action order (${source || "missing"})`, () => {
      const post = wire(SHAPES[0], 0);
      post.image_url = source;
      post.image_alt = "D".repeat(300);
      const container = createElement("div");
      surface.draw(container, { posts: [post] });
      assert.equal(byClass(container, surface.steps.image).length, 0);
      assert.ok(container.textContent.includes("Image unavailable"));
      assert.ok(container.textContent.includes(post.image_alt));
      assert.ok(container.textContent.includes(NAME));
      assert.ok(container.textContent.includes(BODY));
      assert.equal(exposures(container, post.image_alt), 1);
      const order = documentOrder(container);
      const controls = surface.actions.map((name) => byClass(container, name)[0]);
      assert.ok(controls.every(Boolean));
      assert.deepEqual(controls.map((node) => order.indexOf(node)),
        controls.map((node) => order.indexOf(node)).sort((a, b) => a - b));
      for (const node of controls) {
        assert.ok(["A", "BUTTON"].includes(node.tagName));
        assert.equal(node.getAttribute("tabindex"), null);
      }
    });
  }
}

/* --------------------------------- CSS ---------------------------------- */

const src = (file) => readFile(new URL(`../src/${file}`, import.meta.url), "utf8");

async function pageRules(page) {
  const html = await src(page);
  const hrefs = [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+)"/g)].map(([, href]) => href);
  const css = (await Promise.all(hrefs.map(src))).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(",").map((s) => s.trim().replace(/\s+/g, " ")),
    body,
  }));
}

const bodyOf = (sheet, selector) => sheet.filter((rule) => rule.selectors.includes(selector)).map((rule) => rule.body).join(";");
// The last declaration of a property wins, as it does in the cascade.
const last = (body, property) => [...body.matchAll(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`, "g"))].map(([, v]) => v.trim()).at(-1);

const IMAGES = {
  "social.html": { image: ".post-image", frame: ".post-media", figure: ".post-figure" },
  "profile.html": { image: ".profile-image", frame: ".profile-media", figure: ".profile-figure" },
  "post.html": { image: ".detail-image", frame: ".detail-media", figure: ".detail-figure" },
};

test("every post image is capped to its column, bounded in height, and shown whole", async () => {
  for (const [page, { image, frame, figure }] of Object.entries(IMAGES)) {
    const sheet = await pageRules(page);
    const img = bodyOf(sheet, image);
    assert.equal(last(img, "max-width"), "100%", `${page}: ${image} can overflow its column`);
    assert.equal(last(img, "object-fit"), "contain", `${page}: ${image} crops a narrow or tall image`);
    // Bounded: either the frame fixes an aspect ratio the image fills, or the
    // image caps its own height and keeps its ratio with height:auto.
    const ratio = last(bodyOf(sheet, frame), "aspect-ratio");
    if (ratio && ratio !== "auto") assert.equal(last(img, "height"), "100%", `${page}: ${image} escapes its frame`);
    else {
      assert.ok(last(img, "max-height"), `${page}: ${image} has no height bound`);
      assert.equal(last(img, "height"), "auto", `${page}: ${image} distorts its aspect ratio`);
    }
    assert.match(bodyOf(sheet, figure), /min-width:\s*0/, `${page}: ${figure} can widen its flex parent`);
    // The global reset still applies under every one of these rules.
    assert.match(bodyOf(sheet, "img"), /max-width:\s*100%/);
    assert.match(bodyOf(sheet, "img"), /height:\s*auto/);
  }
});

test("a People tile's date row wraps rather than clipping a stat", async () => {
  const sheet = await pageRules("profile.html");
  assert.equal(last(bodyOf(sheet, ".profile-tile-meta"), "flex-wrap"), "wrap");
});

const ACTIONS = {
  "social.html": [".release-detail-link", ".text-button", ".post-people"],
  "profile.html": [".profile-tile", ".text-button"],
  "post.html": [".share-button", ".detail-author-link"],
};

test("every post action keeps a visible focus ring in the site's token, and never clips its label", async () => {
  for (const [page, selectors] of Object.entries(ACTIONS)) {
    const sheet = await pageRules(page);
    for (const selector of selectors) {
      const tag = selector === ".post-people" || selector === ".detail-author-link" ? "a" : null;
      const ring = bodyOf(sheet, `${selector}:focus-visible`) || (tag && bodyOf(sheet, `${tag}:focus-visible`));
      assert.match(ring, /outline:\s*3px solid var\(--focus-ring\)/, `${page}: ${selector} has no visible focus ring`);
      // A People tile is the whole card and hides overflow only to round its
      // full-bleed image's corners; its label is checked on the label itself.
      const label = selector === ".profile-tile" ? ".profile-tile-link-label" : selector;
      assert.doesNotMatch(bodyOf(sheet, label), /white-space:\s*nowrap|text-overflow:\s*ellipsis|overflow:\s*hidden/,
        `${page}: ${label} can clip its label`);
    }
  }
});

// Responsive contracts follow the repository's DOM/CSS testing approach. No
// viewport shim is presented as a browser layout or pixel measurement.
test("390px and desktop share intrinsic sizing and open focus ancestors", async () => {
  for (const [page, { image, frame }] of Object.entries(IMAGES)) {
    const sheet = await pageRules(page);
    assert.equal(last(bodyOf(sheet, image), "width"), "auto");
    assert.equal(last(bodyOf(sheet, image), "height"), "auto");
    assert.equal(last(bodyOf(sheet, frame), "aspect-ratio"), "auto");
    assert.equal(last(bodyOf(sheet, frame), "grid-template-columns"), "minmax(0,1fr)");
    for (const selector of [".post-card", ".profile-cell", ".profile-tile", ".detail-post"]) {
      assert.equal(last(bodyOf(sheet, selector), "overflow"), "visible");
      assert.equal(last(bodyOf(sheet, selector), "min-width"), "0");
      assert.equal(last(bodyOf(sheet, selector), "overflow-wrap"), "anywhere");
    }
  }
});

function luminance(hex) {
  const channels = hex.match(/[a-f0-9]{2}/gi).map((part) => parseInt(part, 16) / 255)
    .map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}
test("shipped card text, failure and focus palette clears AA under either OS preference", async () => {
  const css = await src("styles.css");
  const tokens = await src("evolution.css");
  const token = (name) => (css + tokens).match(new RegExp(`${name}:(#[a-f0-9]{6})`))[1];
  // The product intentionally forces light; a dark OS preference uses these
  // same colors. Do not imply a second theme that the product does not ship.
  assert.match(css, /color-scheme:light/);
  assert.ok(contrast(token("--state-error-ink"), token("--state-error-wash")) >= 4.5);
  for (const ink of [token("--ink-muted"), "#62625d", "#333330", "#282824", "#1f5fa8"])
    assert.ok(contrast(ink, "#ffffff") >= 4.5, ink);
  for (const background of ["#ffffff", "#f3f1eb", token("--state-error-wash")])
    assert.ok(contrast(token("--focus-ring"), background) >= 3);
});
