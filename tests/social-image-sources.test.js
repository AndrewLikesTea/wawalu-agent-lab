import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DomEvent, pressTab, textOf } from "./support/browser.js";
import { bootSocial, handoffRecord } from "./support/social-paint-arrival.js";
import { waitFor } from "./support/page-module.js";
import { PAINT_HANDOFF_KEY } from "../src/publishing-media.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

// The DOM harness cannot open an OS chooser or render CSS. These assertions
// protect native activation semantics; they do not claim a browser dialog ran.
test("source actions retain native link and file-input activation semantics", async (t) => {
  const { document, id } = await bootSocial(t);
  id("post-compose-open").click();
  const actions = id("post-image-steps");
  const paint = actions.querySelector("a");
  const input = id("post-image");
  const label = input.parentNode;
  assert.equal(textOf(paint), "Create or open an image in Paint (opens in a new tab)");
  assert.equal(paint.getAttribute("href"), "/paint/");
  assert.equal(paint.getAttribute("target"), "_blank");
  assert.equal(paint.getAttribute("rel"), "noopener");
  assert.equal(label.tagName, "LABEL");
  assert.equal(label.getAttribute("for"), input.id);
  assert.equal(textOf(label), "Choose image from this device");
  assert.equal(input.type, "file");
  assert.equal(input.disabled, false);
  assert.equal(input.hidden, false);
  assert.equal(input.getAttribute("tabindex"), null);
  for (const control of [paint, label, input]) {
    const click = new DomEvent("click", { bubbles: true, cancelable: true });
    control.dispatchEvent(click);
    assert.equal(click.defaultPrevented, false, "application code must not cancel native activation");
  }
  paint.focus();
  pressTab(document);
  assert.equal(document.activeElement?.id, "post-image");
  pressTab(document, { shift: true });
  assert.equal(document.activeElement?.tagName, "A");
  assert.equal(textOf(document.activeElement), textOf(paint));
});

for (const source of ["device", "Paint"]) {
  test(`${source} selection preserves sources → preview → required description and keyboard order`, async (t) => {
    const { document, id, storage, dispatchStorage } = await bootSocial(t);
    id("post-compose-open").click();
    if (source === "device") {
      id("post-image").files = [new File([PNG], "selected.png", { type: "image/png" })];
      id("post-image").dispatchEvent(new DomEvent("change", { bubbles: true }));
    } else {
      storage.setItem(PAINT_HANDOFF_KEY, handoffRecord(PNG));
      dispatchStorage(PAINT_HANDOFF_KEY);
    }
    await waitFor(() => id("compose-preview-frame").dataset.state === "ready", `${source} preview ready`);
    assert.equal(id("compose-media").hidden, false);
    assert.equal(id("post-image-alt").getAttribute("aria-required"), "true");
    assert.equal(id("post-image-alt-required").hidden, false);
    const order = [];
    const walk = (node) => {
      if (node.id) order.push(node.id);
      for (const child of node.children ?? []) walk(child);
    };
    walk(id("post-form"));
    const sequence = ["post-image-steps", "post-image", "compose-media", "compose-preview-image", "compose-preview-caption", "post-image-alt"];
    for (let i = 1; i < sequence.length; i++) {
      assert.ok(order.indexOf(sequence[i - 1]) < order.indexOf(sequence[i]), sequence.join(" → "));
    }
    id("post-image").focus();
    pressTab(document);
    assert.equal(document.activeElement?.id, "remove-image");
    pressTab(document);
    assert.equal(document.activeElement?.id, "post-image-alt");
    assert.match(textOf(id("compose-preview-caption")), /8/);
  });
}

test("peer control CSS keeps equal tracks, narrow wrapping and a visible native-input focus ring", async () => {
  const css = (await Promise.all(["styles.css", "social-composer.css"].map((file) =>
    readFile(new URL(`../src/${file}`, import.meta.url), "utf8")))).join("\n");
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `missing ${selector}`);
    return css.slice(start, css.indexOf("}", start));
  };
  assert.match(rule("#post-image-steps"), /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(rule("#post-image-steps li"), /min-width:0/);
  const control = rule("#post-image-steps .secondary-button");
  for (const property of ["width:100%", "min-height:64px", "overflow-wrap:anywhere"]) assert.ok(control.includes(property));
  assert.match(rule("#post-form .new-tab-note"), /white-space:normal/);
  assert.match(css, /@media \(max-width:600px\)\s*\{\s*#post-image-steps \{ grid-template-columns:minmax\(0,1fr\);/);
  // Keyboard-only ring: :focus-within would also ring the label on every mouse click.
  assert.match(rule(".file-button:has(input:focus-visible)"), /outline:3px solid var\(--focus-ring\); outline-offset:2px/);
  assert.doesNotMatch(css, /\.file-button:focus-within/);
  assert.match(css, /\.secondary-button:focus-visible[^}]*outline:3px solid var\(--focus-ring\)/);
  // The input stays over the whole visible label, including wrapped text.
  assert.match(rule(".file-button input"), /inset:0; width:100%; height:100%; opacity:0/);
  assert.doesNotMatch(rule(".file-button input"), /display:none|visibility:hidden/);
});
