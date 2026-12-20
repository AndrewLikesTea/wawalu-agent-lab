import test from "node:test";
import assert from "node:assert/strict";
import { loadPage, pressEnter, textOf } from "./support/browser.js";
import { waitFor } from "./support/page-module.js";
import { initSiteFooter } from "../src/site-footer.js";
import { chooseFollowUpIntent } from "../src/ask-about-shiplog.js";

for (const clipboardMode of ["success", "denied", "unavailable"]) {
  test(`receipt: ${clipboardMode} clipboard, persistent success and explicit fresh request`, async (t) => {
    const page = await loadPage(new URL("../src/coach.html", import.meta.url));
    const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    t.after(() => {
      page.restore();
      if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
      else delete globalThis.navigator;
    });
    const copied = [];
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
      clipboard: clipboardMode === "unavailable" ? undefined : { writeText: async (text) => {
        if (clipboardMode === "denied") throw new Error("Denied");
        copied.push(text);
      } },
    } });
    const { document } = page;
    const get = (suffix) => document.getElementById(`site-footer-${suffix}`);
    const requests = [];
    initSiteFooter(document, async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ captured: true, created: true, purpose: "follow_up_coach", intent: "pilot" }), { status: 201 });
    });
    get("intent-pilot").click();
    const form = get("form");
    get("email").value = "buyer@example.com";
    form.elements.message.value = "Private note: do not copy this.";
    form.querySelector('button[type="submit"]').click();
    await waitFor(() => form.hidden, "receipt");
    const receipt = get("confirmation");
    assert.equal(document.activeElement, receipt);
    assert.match(textOf(receipt), /Request received/);
    assert.match(textOf(receipt), /buyer@example.com/);
    assert.match(textOf(receipt), /A pilot evaluation/);
    assert.match(textOf(receipt), /usually within two working days/);
    assert.ok(textOf(receipt).includes(form.dataset.followUpTopic));
    assert.doesNotMatch(textOf(receipt), /Private note/);
    const originalReceipt = textOf(receipt);
    chooseFollowUpIntent(document, "#site-footer-intent-demo");
    assert.equal(form.hidden, true);
    assert.equal(textOf(receipt), originalReceipt);
    assert.equal(document.activeElement, receipt);
    get("copy-receipt").focus();
    pressEnter(document);
    await waitFor(() => !get("copy-receipt").hasAttribute("aria-disabled"), "clipboard outcome");
    const feedback = get("copy-status");
    assert.equal(feedback.getAttribute("role"), "status");
    let text;
    if (clipboardMode === "success") {
      assert.equal(textOf(feedback), "Receipt copied.");
      assert.equal(textOf(get("copy-receipt")), "Copy receipt again");
      assert.equal(document.activeElement, get("copy-receipt"));
      text = copied[0];
    } else {
      assert.match(textOf(feedback), /Select the receipt below and copy it manually/);
      const fallback = get("receipt-text");
      assert.equal(fallback.hidden, false);
      assert.equal(fallback.hasAttribute("readonly"), true);
      assert.equal(document.activeElement, fallback);
      assert.ok(document.querySelector(`label[for="${fallback.id}"]`));
      text = fallback.value;
    }
    assert.equal(text, ["Request received.", "Submitted work email: buyer@example.com",
      "Asked about: Shiplog.",
      `Fixed page topic: ${form.dataset.followUpTopic}.`,
      "What you want to discuss: A pilot evaluation.",
      "Team size: not provided.", "Evaluation timeframe: not provided.",
      "A person replies by email, usually within two working days."].join("\n"));
    assert.doesNotMatch(text, /Private note|message you entered/);
    if (clipboardMode !== "success") {
      globalThis.navigator.clipboard = { writeText: async (value) => copied.push(value) };
      get("copy-receipt").focus();
      pressEnter(document);
      await waitFor(() => textOf(feedback) === "Receipt copied.", "copy recovery");
      assert.equal(copied[0], text);
      assert.equal(get("receipt-text").hidden, true);
    }
    assert.equal(form.hidden, true);
    assert.equal(textOf(get("again")), "Start another request");
    get("again").focus();
    pressEnter(document);
    assert.equal(form.hidden, false);
    assert.equal(get("confirmation"), null);
    assert.equal(document.activeElement, get("email"));
    assert.equal(get("email").value, "");
    assert.equal(form.elements.message.value, "");
    assert.equal(get("intent-pilot").checked, false);
    assert.equal(form.dataset.requestState, "idle");
    assert.equal(get("message-counter").textContent, "200");
    get("email").value = "second@example.com";
    get("intent-pilot").click();
    form.querySelector('button[type="submit"]').click();
    await waitFor(() => form.hidden, "new request");
    assert.equal(requests.length, 2);
    assert.equal(requests[1].email, "second@example.com");
    assert.equal(requests[1].message, undefined);
  });
}
