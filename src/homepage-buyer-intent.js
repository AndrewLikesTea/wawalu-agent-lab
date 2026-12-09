// Carry the reason a buyer came here into the follow-up request (#2593).
//
// WHAT THE FORM SENDS DOES NOT CHANGE, AND CANNOT WITHOUT A SCHEMA DECISION.
// The home page's request type is `follow_up_homepage`, which is not in
// `FOLLOW_UP_INTENT_PURPOSES` in src/leads.js, so an `intent` key sent with it
// is a field `handleLeadRequest` refuses whole as `invalid_request`; it is not
// in `FOLLOW_UP_MESSAGE_PURPOSES` until #3236 — and the only message it carries
// is the completed-demo note below, drawn by one link. Adding it to the intent
// list is not a widening — it makes `intent` REQUIRED on this purpose, so every
// plain homepage submission that does not carry one starts failing with
// `invalid_intent`. That is a two-sided contract change and not this module's.
//
// So the choice is local state this page keeps: it records what the visitor came
// for, offers an editable selector beside the form, and puts them in the field. The
// footer's own disclosure still says only the address is sent, and the line
// this module writes beside the field says the same thing rather than implying
// the topic travels with it.
//
// THE PAIR IS DRAWN, NOT SHIPPED. Choosing moves focus into the form at the
// foot of the page, which a page whose script never ran cannot do, and a dead
// control is worse than no control — the same reason the print control on this
// page is drawn by src/landing-decision-page.js. What ships is the section's
// prose, an empty slot, and the empty live region that announces the change.
//
// THE LABELS ARE NOT NEW WORDS. Both come from `FOLLOW_UP_INTENTS`, the map the
// footer forms that do ask this question already render, so "A product
// demonstration" has one wording across the site.

import { FOLLOW_UP_INTENTS, MAX_FOLLOW_UP_MESSAGE_LENGTH } from "/lead-capture.js";

/** The two a buyer chooses between, in the order the section offers them. */
export const BUYER_INTENTS = Object.freeze(["demo", "pilot"]);

// Keep the demonstration/pilot pair while allowing the other inquiries in the form.
export const DISCUSSION_TOPICS = Object.freeze([...BUYER_INTENTS, "security_data", "availability_pricing"]);

export const CHOICE_PREFIX = "Discussion topic: ";
/** The state before anyone chooses, said rather than left blank. */
export const NOTHING_CHOSEN = `${CHOICE_PREFIX}not chosen yet`;

/** What the section reports back, so a choice can be reviewed before sending. */
export const choiceLine = (intent) =>
  (DISCUSSION_TOPICS.includes(intent) ? `${CHOICE_PREFIX}${FOLLOW_UP_INTENTS[intent]}` : NOTHING_CHOSEN);

// Said beside the field, because a topic printed over a form reads as something
// the form carries. It does not, and the way to get it to a person is the reply
// this request asks for.
export const CARRIED_SUFFIX = "This request sends only your work email, so name the topic when the reply"
  + " reaches you. Changing the discussion topic replaces it.";

/** The same choice, where the visitor is about to type the address. */
const availabilityAnswer = (intent) => intent === "availability_pricing"
  ? "Availability and cost are answered on request. " : "";
export const carriedLine = (intent) => `${choiceLine(intent)}. ${availabilityAnswer(intent)}${CARRIED_SUFFIX}`;

// THE COMPLETED-DEMO NOTE (#3236). Only the pilot link in the finished-demo
// panel (`data-demo-note` on #evaluation-path-pilot) draws it: a visible,
// labelled, editable field named `message`, which site-footer.js reads at
// submit time and `follow_up_homepage` may carry since #3236. It is prefilled
// with this sentence and nothing the browser holds: no decision title, release
// or record id is read here, so none can reach the request. Cleared, the
// request goes without a message, exactly as before.
export const DEMO_NOTE = "I completed the four-step Shiplog demo and would like to discuss a pilot evaluation.";
export const DEMO_NOTE_LABEL = "Note for the team (optional)";
// Replaces the footer's "nothing else on this page is sent" while the note is
// drawn, because with a note that sentence is no longer the whole truth.
export const DEMO_NOTE_PRIVACY = "The work email address you type here and the note above go to the Wawalu"
  + " team that operates Shiplog. No decision titles, release details or other records stored in this"
  + " browser are included automatically.";
// The topic still does not travel; the note says it in words the team reads.
export const DEMO_NOTE_CARRIED = "The topic itself is not sent: the note below says it, and you can edit"
  + " or clear the note. Changing the discussion topic replaces it.";

function demoNoteField(document) {
  const field = document.createElement("div");
  field.setAttribute("class", "site-footer-field");
  const label = document.createElement("label");
  label.setAttribute("for", "buyer-intent-note");
  label.textContent = DEMO_NOTE_LABEL;
  // An input, not a textarea: the footer's field rule styles inputs only, and
  // styles.css has no room for another rule.
  const input = document.createElement("input");
  input.setAttribute("id", "buyer-intent-note");
  input.setAttribute("name", "message");
  input.setAttribute("type", "text");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("maxlength", String(MAX_FOLLOW_UP_MESSAGE_LENGTH));
  input.setAttribute("aria-describedby", "site-footer-note");
  input.value = DEMO_NOTE;
  field.append(label, input);
  return field;
}

/** What the polite region says: the change, then where the reader now is. */
export const announcement = (intent) =>
  `Discussion topic set to ${FOLLOW_UP_INTENTS[intent]}. The work email field at the foot of this page is now focused.`;

function toggle(document, intent) {
  const button = document.createElement("button");
  // Attributes rather than properties: this is the markup a browser reflects
  // from, and `button.type = "button"` would leave a submit in the HTML.
  button.setAttribute("type", "button");
  button.setAttribute("id", `buyer-intent-${intent}`);
  // The site's existing pressed-toggle style, so the pair needs no new rule.
  button.setAttribute("class", "filter-toggle");
  button.setAttribute("aria-pressed", "false");
  button.dataset.intent = intent;
  button.textContent = FOLLOW_UP_INTENTS[intent];
  return button;
}

function carriedNote(document) {
  const note = document.createElement("p");
  note.setAttribute("id", "buyer-intent-carried");
  // The form-hint role the footer's own sentences already use: no new colour,
  // size, or spacing to pay for in a stylesheet with little to spare.
  note.setAttribute("class", "site-footer-note");
  return note;
}

/**
 * Wire the pair, and return it so a test can drive a choice the way a visitor
 * does. Null when the section is not on the page, which is every page but this
 * one.
 */
export function initBuyerIntent(document) {
  const choices = document.getElementById("buyer-intent-choices");
  const choice = document.getElementById("buyer-intent-choice");
  const status = document.getElementById("buyer-intent-status");
  if (!choices || !choice || !status) return null;

  const view = document.defaultView ?? globalThis.window;
  const panel = document.getElementById("site-footer-panel");
  const form = document.getElementById("site-footer-form");
  const email = document.getElementById("site-footer-email");

  const buttons = BUYER_INTENTS.map((intent) => toggle(document, intent));
  choices.replaceChildren(...buttons);
  choice.textContent = NOTHING_CHOSEN;

  // Created on the first choice rather than shipped empty: before anyone
  // chooses there is no topic to report, and an empty paragraph above a form is
  // a gap a reader has to account for.
  let carried = null;
  let topic = null;
  let note = null;
  function carry(intent) {
    if (!panel || !form) return;
    carried ??= panel.insertBefore(carriedNote(document), form);
    carried.textContent = note ? `${choiceLine(intent)}. ${availabilityAnswer(intent)}${DEMO_NOTE_CARRIED}` : carriedLine(intent);
    if (!topic) {
      const field = document.createElement("div");
      field.setAttribute("class", "site-footer-field");
      const label = document.createElement("label");
      label.setAttribute("for", "buyer-intent-topic");
      label.textContent = "Discussion topic";
      topic = document.createElement("select");
      topic.setAttribute("id", "buyer-intent-topic");
      topic.setAttribute("aria-describedby", "buyer-intent-carried");
      for (const value of DISCUSSION_TOPICS) {
        const option = document.createElement("option");
        option.setAttribute("value", value);
        option.textContent = FOLLOW_UP_INTENTS[value];
        topic.append(option);
      }
      topic.addEventListener("change", () => choose(topic.value, false));
      field.append(label, topic);
      form.insertBefore(field, form.children[0]);
    }
    topic.value = intent;
  }

  // Drawn once, after the email field. A second arrival keeps whatever the
  // visitor already edited or cleared rather than refilling it.
  function drawNote() {
    if (note || !form || !email) return;
    note = demoNoteField(document);
    form.insertBefore(note, document.getElementById("site-footer-error"));
    const privacy = document.getElementById("site-footer-note");
    if (privacy) privacy.textContent = DEMO_NOTE_PRIVACY;
  }

  function choose(intent, moveFocus = true) {
    // Once another choice replaces this entry topic, reloading must not bring
    // back the old pricing selection. Preserve unrelated query parameters.
    const params = new URLSearchParams(view?.location?.search ?? "");
    if (intent !== "availability_pricing" && params.get("discussion") === "availability_pricing") {
      params.delete("discussion");
      const search = params.size ? `?${params}` : "";
      view?.history?.replaceState?.(view.history.state ?? null, "",
        `${view.location.pathname ?? "/"}${search}${view.location.hash ?? ""}`);
    }
    // One pressed control at a time: the pair is a choice, not two switches.
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.intent === intent));
    }
    choice.textContent = choiceLine(intent);
    carry(intent);
    // Focus first, then announce: a polite region queues behind the name of the
    // field the reader has just landed in, rather than racing it.
    // A new choice also reopens a completed request through its existing control.
    if (form?.hidden) document.getElementById("site-footer-again")?.click();
    if (!moveFocus) return;
    email?.focus({ preventScroll: typeof panel?.scrollIntoView === "function" });
    panel?.scrollIntoView?.({ block: "start" });
    status.textContent = announcement(intent);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => choose(button.dataset.intent));
  }
  for (const link of document.querySelectorAll("[data-buyer-intent]")) {
    link.addEventListener("click", (event) => {
      if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (link.hasAttribute("data-demo-note")) drawNote();
      choose(link.dataset.buyerIntent);
      // Keep native fragment navigation/history and the no-script fallback.
    });
  }
  // Home is fixed to Shiplog; these routes share its email-only request form.
  for (const [id, intent] of [["hero-availability-pricing", "availability_pricing"], ["hero-demonstration", "demo"], ["hero-security-inquiry", "security_data"], ["pilot-results-follow-up", "pilot"]]) {
    const hero = document.getElementById(id);
    if (!hero || !form) continue;
    hero.addEventListener("click", (event) => {
      if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      choose(intent, false);
      // Suppress native fragment focus after landing; preserve Back and the URL.
      event.preventDefault();
      const href = hero.getAttribute("href");
      // A fragment href keeps the query; the pricing href replaces it.
      if (!`${view?.location?.search ?? ""}${view?.location?.hash ?? ""}`.endsWith(href)) view?.history?.pushState?.(view.history.state ?? null, "", href);
      // Land on the topic: its name, value and note announce the preselection.
      topic?.focus({ preventScroll: true });
      form.scrollIntoView?.({ block: "start" });
    });
  }
  // A copied URL or browser history entry carries only this explicit topic.
  // Missing, unknown or repeated values preserve direct-entry defaults/state.
  const restoreDiscussion = () => {
    const values = new URLSearchParams(view?.location?.search ?? "").getAll("discussion");
    if (values.length !== 1 || values[0] !== "availability_pricing") return;
    choose("availability_pricing", false);
    topic?.focus({ preventScroll: true });
    form?.scrollIntoView?.({ block: "start" });
  };
  view?.addEventListener?.("popstate", restoreDiscussion);
  restoreDiscussion();
  return { buttons, choose, drawNote };
}

const page = globalThis.document ?? null;
if (page?.getElementById("buyer-intent-choices")) initBuyerIntent(page);
