// One site footer: one identity paragraph, one way to reach a person, on every
// page of the site.
//
// This file is to the footer what src/site-nav.js is to the navigation. Every
// page is static HTML and the build copies src/ verbatim, so each page embeds
// the rendered markup rather than asking a script to inject it — the footer has
// to be in the document before any JavaScript runs, and it must not appear or
// vanish depending on whether a module loaded. `siteFooterMarkup()` below is
// still the single source of truth: tests/site-footer.test.js renders it for
// every page that carries a site nav and requires an exact match, so a page
// cannot quietly ship a footer of its own invention.
//
// Two things about the shape it takes:
//
//   1. It is a real <footer> at body level, after the content region in
//      document order. That is what makes it a contentinfo landmark, and it is
//      why the skip link still skips something: "skip to main content" moves a
//      reader past the header, and the footer is behind them, not in front.
//   2. The email affordance is an inline form, not a dialog or disclosure. A
//      visitor sees the one field and its action on first paint. There is no
//      focus trap to escape and nothing overlays the page they were reading.
//
// The submission itself is not new work: it is the transport and the validation
// the home page's field-note form and the AI FinOps contact form already share,
// imported from lead-capture.js. Its wording is its own — CONTACT_COPY rather
// than the field-note set, because the home page carries both forms and a
// visitor who mistypes an address has to be told which one they were using —
// and see the note on CAPTURED for what it is willing to claim.

import { createFollowUpConfirmation } from "./follow-up-confirmation.js";
import { FOLLOW_UP_PROFILE, NOT_PROVIDED } from "./follow-up-profile.js";
import {
  CONTACT_COPY, describeWith, emailFieldError, FOLLOW_UP_INTENTS, FOLLOW_UP_PRIVACY, FOLLOW_UP_PRIVACY_WITH_NAME, FOLLOW_UP_PRIVACY_WITH_MESSAGE,
  FOLLOW_UP_REPLY, FOLLOW_UP_USE, knownNotSent, looksLikeEmail, MAX_FOLLOW_UP_MESSAGE_LENGTH, MAX_FOLLOW_UP_NAME_LENGTH,
  overLengthMessage, postLeadEmail, SubmissionError,
} from "./lead-capture.js";
import { REPOSITORY_URL } from "./repository-url.js";

// Each optional field: its id, wire key and autocomplete token, then its label.
export const IDENTITY_FIELDS = [["name", "Your name"], ["organization", "Organization"]];

export const INTENT_QUESTION = "What do you want to discuss?";
const INTENT_ERROR_ID = "site-footer-intent-error";
const ERROR_ID = "site-footer-error";
const RECOVERY_ID = "site-footer-recovery";
const REPOSITORY_ID = "site-footer-repository";
const RETRY_ID = "site-footer-retry";
const STATUS_ID = "site-footer-status";

/**
 * The one other way in, offered only once the first one has failed.
 *
 * A visitor whose request did not land had exactly one thing to press, and it
 * was the thing that had just not worked. This is a destination that does not
 * run through that transport at all — the public repository the site is built
 * from, already published on /releases.html and /index.html. It is deliberately
 * not a second inbox, a chat channel, or a promise about a reply: this project
 * has none of those to offer, and inventing one would be worse than the dead end
 * it replaces. The label names the destination and the act, so a reader who
 * arrives on it by Tab knows it goes somewhere the retry beside it does not.
 */
export const REPOSITORY_LINK_LABEL = "Open an issue on the public GitHub repository";

// The provenance signal, on every page rather than two: the repository the site
// is built from, so the claim below can be checked from outside. Word for word
// the link /index.html and /releases.html publish, at the same one address.
export const SOURCE_LINK_LABEL = "Open the public repository this site is built from";

// The two things a reader forwards to whoever decides, and where they already
// are. A route, not a copy: the home page keeps both assets and their controls.
// The label names both and says which one is blank; the sentence under it says
// what they hold, claiming only what that section already says (#2540), so a
// prospect who will not hand over an address can tell without pressing it.
export const ASSETS_LINK_LABEL = "Evaluation brief and blank pilot scorecard";
export const ASSETS_DESCRIPTION = "The brief says what Shiplog records and who operates it; the scorecard is a "
  + "blank form your evaluating team fills in during a pilot.";
export const ASSETS_HREF = "/#shiplog-evaluation-brief";

/**
 * What Shiplog is, what else is here, then who runs it and where — every page.
 *
 * The definition leads. The band used to open on what a visitor could do here,
 * which named three tools and left the product unnamed; the second sentence
 * keeps those tools and says the one thing they are not — Shiplog itself.
 *
 * It says the log's promise in words the home page does not use for it:
 * tests/build.test.js counts that phrasing on /index.html, and this band ships
 * there too, so the same wording twice is a red build.
 *
 * The last sentence names an organisation and a hosting claim, both checkable
 * from outside. Between them they claim no customer, usage, funding, or result.
 */
export const IDENTITY = "Shiplog is a decision and release log: it records a decision, tracks the release "
  + "it shaped, and keeps the two linked. Every destination except Home, Decision log, and Releases is a "
  + "separate lab tool, not part of Shiplog. Shiplog is a "
  + "demonstration product, built and operated by Wawalu at labs.wawalu.org.";

// Who Shiplog is for, and the page that shows it working; the tests say why.
export const PITCH = "Shiplog is for engineering teams that have to explain why something shipped.";
export const PITCH_LINK = "See an example decision and the release it shaped";
export const PITCH_HREF = "/decision.html?id=demo-queue";

/**
 * Every door the navigation offers, and what each one is for.
 *
 * This band is the only directory on the pages whose body carries none, so a
 * surface left out is one a reader has to guess at. Every row is a link.
 *
 * `label` and `href` are the word and the path src/site-nav.js uses. They are
 * copied rather than imported: this module is in every page's initial payload
 * and src/site-nav.js is 6 KB of it, so tests/site-footer.test.js compares the
 * two tables instead.
 *
 * `purpose` is a fragment built from the home page's sentence for the same
 * surface — the footer points, the home page explains — keeping the facts the
 * act turns on: where Paint's PNG goes, what order People's posts come in. AI
 * FinOps keeps "in this browser tab", a promise about where an export is read.
 *
 * `separate` renders SEPARATE_TOOL on each row IDENTITY says is not Shiplog,
 * and PART_OF_SHIPLOG on the rest, which lead the list.
 *
 * `filedUnder` marks the one row the navigation has no door for: src/site-nav.js
 * files /personal-history.html inside Prompt coach's section, so the header
 * never spells the name. The field records that the two tables disagree.
 */
export const DEMOS = Object.freeze([
  Object.freeze({
    label: "Decision log",
    href: "/",
    purpose: "record a decision, then link it to the release it shaped",
    // The only row that says where to start: a list with no order is no list.
    note: "start here:",
  }),
  Object.freeze({ label: "Releases", href: "/releases.html", purpose: "see every release and its linked decisions" }),
  Object.freeze({ label: "AI FinOps", href: "/evolution.html", purpose: "score your provider export in this browser tab", separate: true }),
  Object.freeze({ label: "Prompt coach", href: "/coach.html", purpose: "grade a prompt, then revise and grade again", separate: true }),
  // Beneath Prompt coach in the navigation, beside it here. Its browser-tab
  // clause is a promise, as above, about a different file.
  Object.freeze({
    label: "Personal AI history",
    href: "/personal-history.html",
    purpose: "grade your assistant export in this browser tab",
    filedUnder: "Prompt coach",
    separate: true,
  }),
  Object.freeze({ label: "Social", href: "/social.html", purpose: "read short posts about shipped work, or publish one", separate: true }),
  Object.freeze({ label: "People", href: "/profile.html", purpose: "pick a display name, see its image posts, newest first", separate: true }),
  Object.freeze({ label: "Paint", href: "/paint/", purpose: "crop or draw an image, export a PNG, publish it on Social", separate: true }),
  Object.freeze({ label: "Agent observatory", href: "/agents.html", purpose: "watch a synthetic engineering team build and review work", separate: true }),
]);

export const SEPARATE_TOOL = "Separate lab tool.";
export const PART_OF_SHIPLOG = "Part of Shiplog.";

/**
 * Default introduction above the form. The post page supplies its own
 * invitation to name the individual post and explain what is not sent.
 */
export const INVITATION = "Questions about Shiplog? Send the Wawalu team that operates it a follow-up request.";

/**
 * What asking actually gets a visitor — the home page's answer, on the pages a
 * shared link lands on.
 *
 * A reader who arrived on a deep page from a forwarded link had only INVITATION
 * above, which names the errand and not the offer. The home page's "How a team
 * gets Shiplog" paragraph answers it, so its claims are reused rather than
 * rewritten, and nothing is added: no reply time, no figure, no promise the
 * home page does not already make. tests/follow-up-offer.test.js compares this
 * against that paragraph, so the two cannot become two answers.
 */
export const OFFER = "There is no self-serve signup and no published price. Whether Shiplog is available "
  + "for your team and what it would cost are both answered on request.";

// What a visitor is told once the address is stored.
//
// One string on every page that ships this footer, so it can only claim the
// field all of them send. A topic goes only from the pages that declare one, and
// is named in the receipt, which knows whether there was one. Neither promises a
// reply, a response time, or an action: nothing here guarantees any of them.
const CAPTURED = "Request sent to the Wawalu team. Your submitted work email was recorded.";
const ALREADY_CAPTURED = "Request sent to the Wawalu team. That work email was already recorded, so no duplicate row was added.";

const SUBMITTING = "Requesting a follow-up — sending your email address…";
const SENDING_LABEL = "Sending follow-up request…";
const RECOVERY_GUIDANCE = "Retry the same request from this page. If it keeps failing, wait a few minutes and retry.";

// What a failure is, before what it left behind: a visitor asks whether the
// team got their request, so the paragraph answers that in its first sentence
// rather than describing the field. Two answers and never a third — the origin
// refused it, or nobody answered and we cannot say. `knownNotSent` picks.
const RECOVERY_NOT_SENT = "No request was sent.";
const RECOVERY_UNCONFIRMED = "We could not confirm whether your request was sent.";

/**
 * The pages that answer a follow-up request better than this footer can, and
 * therefore ship a pointer to their own form instead of a second one.
 *
 * There is exactly one today. The executive briefing ends on a decision and its
 * own form arrives attached to it — a request from there says which figure and
 * which action it is about, which a generic "talk to us about Shiplog" cannot.
 *
 * A link and nothing else, carrying the one label every follow-up control
 * carries. It works with no script at all, and the target takes focus (see the
 * `tabindex="-1"` on #briefing-contact) so following it lands a keyboard reader
 * in the form rather than merely scrolling it into view.
 */
export const FOLLOW_UP_REDIRECT = Object.freeze({
  briefing: Object.freeze({
    label: "Request a follow-up",
    href: "#briefing-contact",
  }),
});

/**
 * The footer as it appears in every page's source. `indent` is the indentation
 * of the <footer> element itself; every page places it at body level, so the
 * default is the four spaces the pages already use there.
 *
 * `redirect` replaces the inline form with a pointer to a page's own follow-up
 * form — see FOLLOW_UP_REDIRECT. The identity paragraph never varies: every
 * page says who runs Shiplog and where.
 *
 * `collapsedDemos` folds the destination list into a disclosure that ships
 * closed, below the follow-up block rather than above it. The five task pages
 * set it: the same nine doors are in the navigation at the top of the page.
 *
 * `askMessage` adds the optional free-text field above the work-email field,
 * and switches the privacy sentence with it: a form carrying a message box
 * cannot claim nothing else on the page is sent.
 *
 * `offer` opens the block with OFFER — what asking gets a visitor who never read
 * the home page's answer to the same question.
 *
 * `assets` adds the one route to the home page's evaluation brief and blank
 * pilot scorecard, and the sentence saying what the two documents hold. The
 * home page never sets it: that section is already there.
 *
 * `followUpTopic` is always stated in prose. The read-only control that used to
 * be its other shape lost its last page in #2168; tests hold that shape gone.
 *
 * `labBoundary` separates a lab tool from Shiplog; `followUpActions` moves
 * its existing contact shortcuts into that landmark, after all tool controls.
 *
 * `identity` adds the optional name and organization below the address. Only
 * the home page turns it off: its form is email-only by design.
 */
export function siteFooterMarkup(indent = "    ", {
  redirect = null, followUpType = null, followUpTopic = null,
  collapsedDemos = false, askMessage = false, offer = false, invitation = INVITATION,
  assets = false, tool = null, identity = true, labBoundary = false, followUpActions = [], title = "About Shiplog",
} = {}) {
  const contact = redirect ? [
    `    <a class="site-footer-redirect-link" href="${redirect.href}">${redirect.label}</a>`,
  ] : contactFormLines(followUpType, followUpTopic, askMessage, offer, invitation, tool, identity);
  const directory = demoListLines(collapsedDemos);
  const lines = [
    `<footer class="site-footer" id="site-footer" aria-labelledby="site-footer-title"${labBoundary ? ' data-lab-shiplog-followup' : ''}>`,
    '  <div class="site-footer-inner">',
    `    <h2 class="site-footer-title" id="site-footer-title">${title}</h2>`,
    ...followUpActions,
    `    <p class="site-footer-identity">${IDENTITY}</p>`,
    `    <p class="site-footer-identity site-footer-pitch">${PITCH} <a href="${PITCH_HREF}">${PITCH_LINK}</a>.</p>`,
    `    <p class="site-footer-identity"><a id="site-footer-source" href="${REPOSITORY_URL}">${SOURCE_LINK_LABEL}</a></p>`,
    // Beside the provenance link, in the band's standalone-link treatment: a
    // 44px tap target with the band's ring, off rules both stylesheets carry.
    ...(assets ? [
      `    <a class="site-footer-redirect-link" id="site-footer-assets" href="${ASSETS_HREF}">${ASSETS_LINK_LABEL}</a>`,
      `    <p class="site-footer-identity" id="site-footer-assets-detail">${ASSETS_DESCRIPTION}</p>`,
    ] : []),
    ...(collapsedDemos ? [] : directory),
    ...contact,
    ...(collapsedDemos ? directory : []),
    "  </div>",
    "</footer>",
  ];
  return lines.map((line) => `${indent}${line}`).join("\n");
}

// The one line a folded directory gets: the rest of the lab.
export const DIRECTORY_SUMMARY = "Where else to go in the lab";

/**
 * A real <ul>, so the destinations arrive as a list rather than a run-on
 * sentence and a screen reader gets the count. The hrefs are root-relative:
 * this band ships on every page, and a bare relative path would resolve against
 * a page in a subdirectory, not against the site.
 *
 * `collapsed` wraps that same list, unchanged, in a disclosure. The summary
 * reuses the band's caption class and restyles no marker, so it paints one
 * triangle and keeps the band's ring. Nothing that announces is inside.
 */
function demoListLines(collapsed = false) {
  const list = [
    '    <ul class="site-footer-demos">',
    ...DEMOS.map(({ label, href, purpose, note, separate }) =>
      `      <li><a href="${href}">${label}</a> — ${note ? `${note} ` : ""}${purpose}. ${separate ? SEPARATE_TOOL : PART_OF_SHIPLOG}</li>`),
    "    </ul>",
  ];
  if (!collapsed) return list;
  return [
    '    <details id="site-footer-directory">',
    `      <summary class="site-footer-note" id="site-footer-directory-summary">${DIRECTORY_SUMMARY}</summary>`,
    ...list.map((line) => `  ${line}`),
    "    </details>",
  ];
}

// One required choice, one click: the release recorder's fieldset and the
// decision filter's radio rows, so no rule is added for it.
function intentFieldLines() {
  return [
    `        <fieldset class="decision-picker-field" id="site-footer-intent">`,
    `          <legend>${INTENT_QUESTION}</legend>`,
    `          <p class="site-footer-error" id="${INTENT_ERROR_ID}" role="alert" hidden></p>`,
    ...Object.entries(FOLLOW_UP_INTENTS).map(([value, label]) => `          <div class="filter-option"><input id="site-footer-intent-${value}" name="intent" type="radio" value="${value}" required /><label for="site-footer-intent-${value}">${label}</label></div>`),
    "        </fieldset>",
  ];
}

// What the note is worth saying, for the two answers a first reply cannot be
// written without: both turn on facts the team has no other way to know. An
// invitation only — the note stays optional, the limit is unchanged, and no
// sentence names a figure or promises Shiplog is available for the reader.
export const NOTE_GUIDANCE = Object.freeze({
  availability_pricing: "Helpful to include: how many people are on your team, and roughly how often you ship a release.",
  pilot: "Helpful to include: how many people are on your team, roughly how often you ship a release, and what the pilot would have to prove.",
});
const GUIDANCE_ID = "site-footer-message-guidance";

// Above the address on purpose: a visitor decides what to ask before deciding
// whether to hand over a work address for the answer, and keyboard order is
// reading order. The label asks what the question above it did not.
//
// The guidance sits in the note's description from first paint, between the
// limit and the count, so it is read where it applies. It ships empty and
// hidden: an id pointing at nothing contributes nothing to a description.
function messageFieldLines() {
  return [
    '        <div class="site-footer-field">',
    '          <label for="site-footer-message">Anything else we should know? <span class="label-optional">(optional)</span></label>',
    `          <input id="site-footer-message" name="message" type="text" autocomplete="off" aria-describedby="site-footer-message-hint ${GUIDANCE_ID} site-footer-message-counter-label site-footer-message-counter" />`,
    '          <p class="site-footer-error" id="site-footer-message-error" role="alert" hidden></p>',
    `          <span class="hint" id="site-footer-message-hint">Up to ${MAX_FOLLOW_UP_MESSAGE_LENGTH} characters.</span>`,
    `          <span class="hint" id="${GUIDANCE_ID}" hidden></span>`,
    '          <p class="counter-row">',
    '            <span id="site-footer-message-counter-label">Characters remaining:</span>',
    `            <span id="site-footer-message-counter" aria-live="polite" aria-atomic="true">${MAX_FOLLOW_UP_MESSAGE_LENGTH}</span>`,
    "          </p>",
    "        </div>",
  ];
}

const subjectFieldLines = (tool) => [
  '        <fieldset class="decision-picker-field" id="site-footer-subject">',
  "          <legend>What is your question about?</legend>",
  ...[["shiplog", "", "Shiplog"], ["tool", tool, tool]].map(([id, value, label]) => `          <div class="filter-option"><input id="site-footer-subject-${id}" name="subject" type="radio" value="${value}"${value ? "" : " checked"} /><label for="site-footer-subject-${id}">${label}</label></div>`),
  "        </fieldset>",
];

function contactFormLines(followUpType, followUpTopic, askMessage = false, offer = false, invitation = INVITATION, tool = null, identity = true) {
  return [
    `    <p class="site-footer-invitation">${invitation}</p>`,
    '    <div class="site-footer-panel" id="site-footer-panel">',
    `      <form id="site-footer-form" class="site-footer-form"${followUpType ? ` data-follow-up-type="${followUpType}"` : ""}${followUpTopic ? ` data-follow-up-topic="${followUpTopic}"` : ""} novalidate>`,
    // Offer, then topic, then fields: the order a visitor decides in.
    ...(offer ? [`        <p class="site-footer-note" id="site-footer-offer">${OFFER}</p>`] : []),
    ...(followUpTopic ? [
      `        <p class="site-footer-note" id="site-footer-topic-note">This request is sent about the ${followUpTopic}.</p>`,
    ] : []),
    ...(tool ? subjectFieldLines(tool) : []),
    ...(askMessage ? [...intentFieldLines(), ...messageFieldLines()] : []),
    '        <div class="site-footer-field">',
    '          <label for="site-footer-email">Work email for your follow-up</label>',
    "          <!-- Only the note is named here. The inline error and the recovery",
    "               paragraph are added to this description by site-footer.js when",
    "               they exist, because a hidden element referenced by",
    "               aria-describedby is still part of the accessible description",
    "               and would otherwise be read on first focus. -->",
    '          <input id="site-footer-email" name="email" type="email" maxlength="254" inputmode="email" autocomplete="email" placeholder="you@company.com" required aria-describedby="site-footer-note" />',
    "        </div>",
    ...(identity ? IDENTITY_FIELDS : []).flatMap(([key, label]) => [
      '        <div class="site-footer-field">',
      `          <label for="site-footer-${key}">${label} <span class="label-optional">(optional)</span></label>`,
      `          <input id="site-footer-${key}" name="${key}" type="text" maxlength="${MAX_FOLLOW_UP_NAME_LENGTH}" autocomplete="${key}" />`,
      "        </div>",
    ]),
    `        <p class="site-footer-error" id="site-footer-error" hidden></p>`,
    `        <p class="site-footer-note" id="site-footer-note">${askMessage ? FOLLOW_UP_PRIVACY_WITH_MESSAGE : identity ? FOLLOW_UP_PRIVACY_WITH_NAME : FOLLOW_UP_PRIVACY}</p>`,
    `        <p class="site-footer-note" id="site-footer-use">${FOLLOW_UP_USE}</p>`,
    `        <p class="site-footer-note" id="site-footer-reply">${FOLLOW_UP_REPLY}</p>`,
    '        <p class="site-footer-recovery" id="site-footer-recovery" hidden></p>',
    '        <p class="site-footer-status" id="site-footer-status" role="status" aria-live="polite" aria-atomic="true"></p>',
    '        <div class="site-footer-actions">',
    '          <button type="submit">Request a follow-up</button>',
    `          <button id="${RETRY_ID}" type="submit" hidden>Retry your follow-up request</button>`,
    "        </div>",
    "      </form>",
    "    </div>",
  ];
}

/**
 * Bring the submission to life. Every page ships the markup, so a page where
 * this never runs still names who operates Shiplog — but nothing intercepts the
 * submit there, and no request reaches the transport below. It is this listener,
 * not the markup, that makes the field mean anything.
 *
 * `request` is deferred to call time for the same reason the AI FinOps form
 * defers it: a test that takes over `globalThis.fetch` after the page mounts
 * must still be the one that receives the submission.
 */
export function initSiteFooter(root = document, request = (...args) => globalThis.fetch(...args)) {
  const form = root.querySelector("#site-footer-form");
  const panel = root.querySelector("#site-footer-panel");
  if (!form || !panel) return null;

  const email = form.elements.email;
  // Only the pages that ask a question ship these three; everything below has
  // to work exactly as it did when none of them existed.
  const message = form.elements.message ?? null;
  const messageError = root.querySelector("#site-footer-message-error");
  const counter = root.querySelector("#site-footer-message-counter");
  const intentGroup = root.querySelector("#site-footer-intent");
  const intentError = root.querySelector(`#${INTENT_ERROR_ID}`);
  const intents = intentGroup ? [...intentGroup.querySelectorAll('input[name="intent"]')] : [];
  const subjects = [...form.querySelectorAll('input[name="subject"]')];
  const submit = form.querySelector('button[type="submit"]');
  const fieldError = root.querySelector(`#${ERROR_ID}`);
  const status = root.querySelector("#site-footer-status");
  const recovery = root.querySelector(`#${RECOVERY_ID}`);
  const retry = root.querySelector(`#${RETRY_ID}`);
  const actions = form.querySelector(".site-footer-actions");
  // Request lifecycle is separate from the existing field-validation state.
  form.dataset.requestState = "idle";
  status.setAttribute("aria-atomic", "true");
  let pendingControl = null;

  // Insert the alternative route only after failure, before the retry action.
  let repositoryLink = null;
  function setRepositoryLinkVisible(visible) {
    if (!visible) {
      repositoryLink?.remove();
      return;
    }
    if (!repositoryLink) {
      repositoryLink = form.ownerDocument.createElement("a");
      repositoryLink.id = REPOSITORY_ID;
      // The footer's own standalone-link treatment: a 44px tap target, blue and
      // underlined, with the band's focus ring. No rule is added for it.
      repositoryLink.className = "site-footer-redirect-link";
      repositoryLink.href = REPOSITORY_URL;
      repositoryLink.textContent = REPOSITORY_LINK_LABEL;
    }
    if (!repositoryLink.parentNode && actions) form.insertBefore(repositoryLink, status);
  }

  function setFieldError(message) {
    fieldError.textContent = message ?? "";
    fieldError.hidden = !message;
    describeWith(email, ERROR_ID, Boolean(message));
    if (message) email.setAttribute("aria-invalid", "true");
    else email.removeAttribute("aria-invalid");
  }

  function setIntentError(message) {
    if (!intentGroup) return;
    intentError.textContent = message ?? "";
    intentError.hidden = !message;
    describeWith(intentGroup, INTENT_ERROR_ID, Boolean(message));
    if (message) intentGroup.setAttribute("aria-invalid", "true");
    else intentGroup.removeAttribute("aria-invalid");
  }
  // The answer-specific invitation, swapped where it is already described. Not
  // a live region: the count beside it is this field's polite one, and a second
  // would talk over it. A reader meets this on focus — when they are deciding.
  const guidance = root.querySelector(`#${GUIDANCE_ID}`);
  function showNoteGuidance(value) {
    if (!guidance) return;
    const sentence = Object.hasOwn(NOTE_GUIDANCE, value) ? NOTE_GUIDANCE[value] : "";
    guidance.textContent = sentence;
    guidance.hidden = !sentence;
  }
  for (const radio of intents) {
    radio.addEventListener("change", () => {
      setIntentError(null);
      showNoteGuidance(radio.value);
    });
  }
  showNoteGuidance(intents.find((radio) => radio.checked)?.value);
  const doc = form.ownerDocument;
  const profile = intentGroup ? FOLLOW_UP_PROFILE.map(([key, label, choices]) => {
    const field = doc.createElement("div");
    field.className = "site-footer-field";
    const caption = doc.createElement("label");
    caption.setAttribute("for", `site-footer-${key}`);
    const optional = doc.createElement("span");
    optional.className = "label-optional";
    optional.textContent = "(optional)";
    caption.append(`${label} `, optional);
    const select = doc.createElement("select");
    select.id = `site-footer-${key}`;
    select.setAttribute("name", key);
    for (const [value, text] of [["", "Choose…"], ...Object.entries(choices)]) {
      const option = doc.createElement("option");
      option.setAttribute("value", value);
      option.textContent = text;
      select.append(option);
    }
    field.append(caption, select);
    form.insertBefore(field, fieldError);
    return { key, label, choices, field, select };
  }) : [];
  const showProfile = () => {
    const on = Boolean(email.value.trim()) && !subjects.find((radio) => radio.checked)?.value;
    for (const { field, select } of profile) select.disabled = field.hidden = !on;
  };
  showProfile();
  email.addEventListener("input", showProfile);
  for (const radio of subjects) {
    radio.addEventListener("change", () => {
      setIntentError(null);
      intentGroup.disabled = Boolean(radio.value);
      showProfile();
    });
  }

  // Failure swaps request for retry and hands a hidden button's focus to the
  // retained field. A retry hands focus to the guarded progress control.
  // Recovery copy distinguishes a confirmed refusal from unknown delivery.
  function setRecoveryVisible(visible, notSent = false) {
    if (visible) {
      recovery.textContent = `${notSent ? RECOVERY_NOT_SENT : RECOVERY_UNCONFIRMED} ${RECOVERY_GUIDANCE}`;
    }
    recovery.hidden = !visible;
    setRepositoryLinkVisible(visible);
    if (retry) {
      const stranded = form.ownerDocument.activeElement === (visible ? submit : retry);
      retry.hidden = !visible;
      submit.hidden = visible;
      if (stranded) (form.dataset.requestState === "submitting" ? submit : email).focus();
    }
    describeWith(email, RECOVERY_ID, visible);
  }

  // A success moves focus into the receipt. A failure leaves a reader at the
  // field they have to resubmit, so that field carries the outcome in its
  // description and reads as invalid until another request starts.
  function setOutcomeDescribed(failed) {
    describeWith(email, STATUS_ID, failed);
    if (failed) email.setAttribute("aria-invalid", "true");
    else email.removeAttribute("aria-invalid");
  }

  // A receipt replaces the form; reopening clears the previous outcome.
  const confirmation = createFollowUpConfirmation({
    form,
    status,
    submit,
    email,
    replyGuidance: FOLLOW_UP_REPLY,
    // Coming back to the form clears the outcome of the last request: it reports
    // something that happened, and the visitor has just said they are not done.
    onReopen: () => {
      status.textContent = "";
      delete form.dataset.state;
      form.dataset.requestState = "idle";
      setRecoveryVisible(false);
      setOutcomeDescribed(false);
      setFieldError(null);
      setIntentError(null);
      if (intentGroup) intentGroup.disabled = Boolean(subjects.find((radio) => radio.checked)?.value);
      showNoteGuidance(intents.find((radio) => radio.checked)?.value);
      showProfile();
      overLimit();
    },
  });

  // Editing the field retracts the diagnostic about it. The submission outcome
  // in the live region stays: it reports something that happened, not something
  // about the current value.
  email.addEventListener("input", () => {
    if (form.dataset.state === "invalid") {
      delete form.dataset.state;
      setFieldError(null);
    } else if (form.dataset.state === "error") {
      // The address is being changed, so it is no longer the one the last
      // attempt failed on. The live region and the recovery paragraph stay —
      // that request really did fail — but the field stops reading as invalid.
      setOutcomeDescribed(false);
    }
  });

  // The live count and the refusal beside it, off one measurement in one moment,
  // so the number and the sentence cannot disagree about which side of the limit
  // the message is on. Returns the answer the submit path needs too.
  function overLimit() {
    if (!message || !counter || !messageError) return false;
    const { length } = message.value;
    const over = length > MAX_FOLLOW_UP_MESSAGE_LENGTH;
    counter.textContent = `${MAX_FOLLOW_UP_MESSAGE_LENGTH - length}`;
    messageError.textContent = over ? overLengthMessage(length) : "";
    messageError.hidden = !over;
    if (over) message.setAttribute("aria-invalid", "true");
    else message.removeAttribute("aria-invalid");
    return over;
  }
  message?.addEventListener("input", overLimit);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // One request in flight, one request per receipt, including implicit Enter
    // submission and activation of the focusable aria-disabled button.
    if (form.dataset.requestState === "success" || form.dataset.requestState === "submitting") return;
    const invalid = emailFieldError(email.value, looksLikeEmail(email.value), CONTACT_COPY);
    if (invalid) {
      // Whatever was typed stays; the field is never cleared to "help".
      form.dataset.requestState = "idle";
      form.dataset.state = "invalid";
      setFieldError(invalid);
      setRecoveryVisible(false);
      status.textContent = "";
      email.focus();
      return;
    }
    // Refused against the number the endpoint would refuse it against. Nothing
    // typed is cleared or truncated on the way out.
    if (overLimit()) {
      form.dataset.requestState = "idle";
      form.dataset.state = "invalid";
      setFieldError(null);
      setRecoveryVisible(false);
      status.textContent = "";
      message.focus();
      return;
    }
    // A required radio group is refused here, not by the browser: the form is
    // `novalidate`, and the request would only come back as `invalid_intent`.
    const tool = subjects.find((radio) => radio.checked)?.value;
    const chosen = intents.find((radio) => radio.checked && !tool);
    if (intentGroup && !chosen && !tool) {
      form.dataset.requestState = "idle";
      form.dataset.state = "invalid";
      setFieldError(null);
      setRecoveryVisible(false);
      status.textContent = "";
      setIntentError(CONTACT_COPY.emptyIntent);
      intents[0].focus();
      return;
    }

    form.dataset.requestState = "submitting";
    form.dataset.state = "submitting";
    pendingControl = submit;
    const idleLabel = pendingControl.textContent;
    setFieldError(null);
    setRecoveryVisible(false);
    // The last outcome stops describing the field once a new one is in flight.
    setOutcomeDescribed(false);
    // aria-disabled keeps the active control in the tab order. The lifecycle
    // guard above also blocks implicit and programmatic duplicate submissions.
    pendingControl.setAttribute("aria-disabled", "true");
    // In words on the control and again in the live region: `aria-disabled`
    // styles a grey fill and a wait cursor, and a colour is not a status.
    pendingControl.textContent = SENDING_LABEL;
    status.textContent = SUBMITTING;

    try {
      const address = email.value.trim();
      const topic = form.dataset.followUpTopic;
      // Home keeps its discussion choice locally; show it without claiming it was saved.
      const localIntent = root.querySelector("#buyer-intent-topic")?.value;
      // Blank stays off the wire: an empty optional field sends exactly the
      // request this form sent before it existed.
      const note = form.elements.message?.value.trim() || null;
      const who = Object.fromEntries(IDENTITY_FIELDS.map(([key]) => [key, form.elements[key]?.value.trim()]).filter(([, value]) => value));
      const asked = tool ? [] : profile.map(({ key, label, choices, select }) => {
        const value = Object.hasOwn(choices, select.value) ? select.value : "";
        if (value) who[key] = value;
        return `${label}: ${value ? choices[value] : NOT_PROVIDED}.`;
      });
      const body = await postLeadEmail(request, email.value, form.dataset.followUpType || "follow_up", CONTACT_COPY, tool || topic, note,
        chosen?.value ?? null, who);
      form.dataset.requestState = "success";
      form.dataset.state = "success";
      setRecoveryVisible(false);
      status.textContent = body.created ? CAPTURED : ALREADY_CAPTURED;
      // The form is replaced from here, so the control that would send again is
      // gone before the `finally` below could bring it back. The intent named is
      // the endpoint's stored one, or Home's explicitly local choice captured before sending.
      confirmation.show(address, topic, Boolean(note), body.intent ? FOLLOW_UP_INTENTS[body.intent] : FOLLOW_UP_INTENTS[localIntent] || "",
        subjects.length ? tool || "Shiplog" : "", body.created, !body.intent && Boolean(localIntent),
        asked);
    } catch (error) {
      // Copy this repository owns, never a string an intermediary supplied, and
      // never a claim that the address was lost when that is not known.
      form.dataset.requestState = "failure";
      form.dataset.state = "error";
      status.textContent = error instanceof SubmissionError ? error.message : CONTACT_COPY.unconfirmed;
      // Every failure here is retryable in place, so the paragraph that says so
      // and the control that does it appear on all of them — the same rule the
      // AI FinOps form follows.
      setRecoveryVisible(true, knownNotSent(error));
      setOutcomeDescribed(true);
    } finally {
      // Every path out leaves the pending state, so no attempt inherits the last
      // one's. A landed request re-asserts what the receipt owns: the control
      // `confirmation.show` just disabled, which this would otherwise hand back
      // to a visitor who has nothing left to send.
      pendingControl.removeAttribute("aria-disabled");
      pendingControl.textContent = idleLabel;
      if (confirmation.sent) submit.setAttribute("aria-disabled", "true");
    }
  });

  return form;
}
