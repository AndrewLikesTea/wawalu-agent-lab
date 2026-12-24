import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, pressEnter, tabSequence, textOf } from "./support/browser.js";
import { importPageModule } from "./support/page-module.js";
import { OFFER } from "../src/site-footer.js";

const pageURL = new URL("../src/index.html", import.meta.url);
const route = "?discussion=availability_pricing#site-footer-panel";

for (const keyboard of [false, true]) test(`Home availability action selects and announces the topic (${keyboard ? "keyboard" : "pointer"})`, async (t) => {
  const { document } = await loadPage(pageURL).then(page => { t.after(page.restore); return page; });
  await importPageModule("/homepage-buyer-intent.js");
  const link = document.getElementById("hero-availability-pricing");
  assert.equal(link.tagName, "A");
  assert.equal(link.hidden, false);
  assert.equal(textOf(link), "Ask about availability or pricing");
  assert.equal(link.getAttribute("href"), route);
  // #3379: the pricing ask follows the demo and its form, not the hero row.
  assert.ok(link.parentNode.parentNode === document.getElementById("home-evaluation-asks"));
  assert.ok(tabSequence(document).includes(link));
  const [replyId, termsId] = link.getAttribute("aria-describedby").split(" ");
  assert.match(textOf(document.getElementById(replyId)), /person.*replies by email, usually within two working days/);
  assert.equal(termsId, "hero-pricing-terms");
  const email = document.getElementById("site-footer-email");
  email.value = "reader@example.com";
  link.focus();
  if (keyboard) pressEnter(document); else link.click();
  const topic = document.getElementById("buyer-intent-topic");
  assert.equal(topic.value, "availability_pricing");
  assert.equal(textOf(topic.querySelector('option[value="availability_pricing"]')), "Availability or pricing");
  assert.equal(document.activeElement, topic);
  assert.match(textOf(document.getElementById(topic.getAttribute("aria-describedby"))), /Availability and cost are answered on request/);
  assert.match(textOf(document.getElementById("buyer-intent-carried")), /sends only your work email/);
  assert.doesNotMatch(textOf(document.getElementById("buyer-intent-carried")), /[$€£¥]|\d|free|guarantee/i, "no invented price or promise");
  assert.equal(email.value, "reader@example.com");
  document.getElementById("hero-demonstration").click();
  assert.equal(topic.value, "demo", "another entry can replace the choice");
  topic.value = "security_data";
  topic.dispatchEvent({ type: "change" });
  assert.match(textOf(document.getElementById("buyer-intent-carried")), /Security or data handling/);
});

for (const search of ["", "?discussion=unknown", "?discussion=%", "?discussion=availability_pricing&discussion=demo", "?discussion=availability_pricing"]) {
  test(`shared URL and direct-entry defaults: ${search || "no query"}`, async (t) => {
    const page = await loadPage(pageURL, { location: { search, hash: "#site-footer-panel" } });
    t.after(page.restore);
    await importPageModule("/homepage-buyer-intent.js");
    const topic = page.document.getElementById("buyer-intent-topic");
    if (search === "?discussion=availability_pricing") {
      assert.equal(topic.value, "availability_pricing");
      assert.equal(page.document.activeElement, topic);
    } else assert.equal(topic, null);
  });
}

// The harness models no layout, so wrapping is pinned in the stylesheet: the row
// wraps, a phone stacks it full width, and the label is never held on one line.
test("the action wraps and stays legible on a narrow viewport", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(css, /^\.hero-actions \{[^}]*flex-wrap:wrap/m);
  const button = css.match(/^\.button-link \{([^}]*)\}/m)[1];
  assert.doesNotMatch(button, /white-space|overflow:hidden|text-overflow/);
  const phone = css.slice(css.indexOf("@media(max-width:520px) {"));
  assert.match(phone.slice(0, phone.indexOf("\n}")), /\.hero-actions\{[^}]*flex-direction:column\}\.button-link\{width:100%\}/);
});

test("the action names no price, date or promise", async () => {
  const html = await readFile(pageURL, "utf8");
  const hero = html.slice(html.indexOf('id="home-evaluation-asks"'), html.indexOf('id="hero-demonstration-reply"'));
  assert.match(hero, />Ask about availability or pricing</);
  assert.doesNotMatch(hero.replace(/<[^>]*>/g, " "), /[$€£¥]|\d|free|guarantee/i);
});

// #3351: before a buyer asks, the row says how buying works, in the footer
// OFFER's exact first sentence, right after the reply-time line it relies on.
test("the pricing action states the buying terms beside the reply time, as plain text", async (t) => {
  const page = await loadPage(pageURL);
  t.after(page.restore);
  const { document } = page;
  const link = document.getElementById("hero-availability-pricing");
  const reply = document.getElementById("hero-demonstration-reply");
  const terms = document.getElementById("hero-pricing-terms");
  assert.equal(document.querySelectorAll("#hero-pricing-terms").length, 1);
  assert.equal(terms.parentNode, link.parentNode);
  const row = link.parentNode.childElements.filter((node) => node.getAttribute?.("id"));
  const at = (node) => row.indexOf(node);
  assert.equal(at(reply), at(link) + 1, "the reply time sits right after the pricing action");
  assert.equal(at(terms), at(reply) + 1, "the terms sit right after the reply time");
  const text = textOf(terms);
  assert.ok(text.startsWith(OFFER.split(". ")[0]), "reuse the footer's signup and price wording");
  assert.match(text, /no self-serve signup and no published price/);
  assert.match(text, /Wawalu team answers availability and pricing through the follow-up request/);
  assert.match(textOf(reply), /^A person on the Wawalu team replies by email, usually within two working days\.$/);
  assert.doesNotMatch(text, /[$€£¥]|\d|free|guarantee|limited|only a few|today|customers?\b/i);
  assert.equal(terms.getAttribute("class"), "hint");
  assert.equal(terms.getAttribute("tabindex"), null);
  assert.equal(terms.querySelectorAll("a").length + terms.querySelectorAll("button").length, 0);
  assert.equal(tabSequence(document).filter((node) => node === terms).length, 0);
});

test("without scripts the native link still targets the visible follow-up form", async (t) => {
  const page = await loadPage(pageURL);
  t.after(page.restore);
  page.document.getElementById("hero-availability-pricing").click();
  assert.deepEqual(page.document.navigations, [route]);
  assert.equal(page.document.getElementById("site-footer-form").hidden, false);
});

test("history restores the explicit topic while other routes preserve current selections", async (t) => {
  const page = await loadPage(pageURL);
  t.after(page.restore);
  await importPageModule("/homepage-buyer-intent.js");
  page.document.getElementById("hero-availability-pricing").click();
  assert.equal(window.location.search, "?discussion=availability_pricing");
  assert.equal(window.location.hash, "#site-footer-panel");
  const topic = page.document.getElementById("buyer-intent-topic");
  topic.value = "pilot";
  topic.dispatchEvent({ type: "change" });
  window.location.search = "?discussion=unknown";
  window.dispatchEvent({ type: "popstate" });
  assert.equal(topic.value, "pilot");
  window.location.search = "?discussion=availability_pricing";
  window.dispatchEvent({ type: "popstate" });
  assert.equal(topic.value, "availability_pricing");
  page.document.getElementById("evaluation-path-pilot").click();
  page.document.getElementById("hero-availability-pricing").click();
  assert.match(textOf(page.document.getElementById("buyer-intent-carried")), /Availability and cost are answered on request/);
  assert.ok(page.document.getElementById("buyer-intent-note"));
});

test("a double-click on the pricing action leaves one Back step, not two", async (t) => {
  const page = await loadPage(pageURL);
  t.after(page.restore);
  await importPageModule("/homepage-buyer-intent.js");
  const push = window.history.pushState;
  let pushes = 0;
  window.history.pushState = (...args) => { pushes += 1; push(...args); };
  const link = page.document.getElementById("hero-availability-pricing");
  link.click();
  link.click();
  assert.equal(pushes, 1);
});

test("replacing a shared pricing topic clears only its URL parameter", async (t) => {
  const page = await loadPage(pageURL, { location: {
    pathname: "/index.html", search: "?source=home&discussion=availability_pricing", hash: "#site-footer-panel",
  } });
  t.after(page.restore);
  window.history.replaceState = window.history.pushState;
  await importPageModule("/homepage-buyer-intent.js");
  const topic = page.document.getElementById("buyer-intent-topic");
  topic.value = "pilot";
  topic.dispatchEvent({ type: "change" });
  assert.equal(topic.value, "pilot");
  assert.equal(window.location.search, "?source=home");
  assert.equal(window.location.pathname, "/index.html");
  assert.equal(window.location.hash, "#site-footer-panel");
});

for (const keyboard of [false, true]) test(`Home pilot explanation opens the pilot follow-up (keyboard=${keyboard})`, async (t) => {
  const page = await loadPage(pageURL);
  t.after(page.restore);
  await importPageModule("/homepage-buyer-intent.js");
  const link = page.document.getElementById("hero-pilot-follow-up");
  link.focus();
  if (keyboard) pressEnter(page.document); else link.click();
  assert.equal(page.document.getElementById("buyer-intent-topic").value, "pilot");
  assert.equal(textOf(page.document.getElementById("buyer-intent-choice")), "Discussion topic: A pilot evaluation");
  assert.equal(page.document.activeElement.id, "site-footer-email");
  assert.equal(page.document.navigations.at(-1), "#site-footer-panel");
});
