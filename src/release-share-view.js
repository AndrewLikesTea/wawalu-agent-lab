// Both halves of sharing one recorded release as a read-only link (#3389): the
// sender's copy control on the release details page, and the view a colleague's
// browser draws from the link. The record itself is encoded by
// release-share-codec.js; this module only draws and saves it.
//
// Every shared string reaches the page through textContent or createTextNode.
// The text came from another browser, so none of it is ever parsed as markup —
// tests/release-share-link.test.js pins that at the source, because the DOM
// harness parses no markup and could not catch it on the page.

import { readDecisions, saveDecisions } from "./app.js";
import { readReleases, saveReleases, releaseDetailHref, RELEASE_LIST_HREF } from "./releases.js";
import { encodeSharedRelease, sharedReleaseUrl } from "./release-share-codec.js";
import { copyText } from "./share-link.js";

export const SHARE_LINK_BUTTON_LABEL = "Copy read-only link to this release";
export const SHARE_LINK_EXPLANATION =
  "The record travels inside the link itself. It is not stored on the Shiplog server, and anyone who has the link can read it.";
export const SHARE_LINK_COPIED_STATUS = "Read-only link copied to clipboard.";
export const SHARE_LINK_FAILED_STATUS = "Could not copy the link. Select it in the field below and copy it yourself.";
export const SHARE_LINK_TOO_LONG =
  "This release is too long to fit in a link. Send it as a file instead with “Download this demo for a teammate” on Home.";
export const DEMO_HANDOFF_HREF = "/#demo-handoff-download";
export const SHARED_LABEL = "Read-only release shared from another browser";
export const SHARED_SAVE_LABEL = "Save a copy to this browser";
export const SHARED_SAVED_STATUS = "Saved a copy to this browser.";
export const SHARED_SAVE_FAILED_STATUS = "Could not save a copy in this browser. Nothing was changed.";
export const SHARED_ERROR_TITLE = "This shared release could not be read";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href, text, className) {
  const anchor = el("a", className, text);
  anchor.setAttribute("href", href);
  anchor.href = href;
  return anchor;
}

function liveRegion(id) {
  const status = el("p", "share-status");
  status.id = id;
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  return status;
}

// --- sender ----------------------------------------------------------------

/**
 * The copy control for a release recorded in this browser, or — when the record
 * will not fit in a link — a stated fallback naming the file route instead.
 */
export function renderShareSender(resolved, {
  origin = globalThis.location?.origin,
  clipboard = globalThis.navigator?.clipboard,
} = {}) {
  const section = el("section", "detail-share-link");
  section.setAttribute("aria-labelledby", "detail-share-link-title");
  const title = el("h2", "detail-section-title", "Share this release");
  title.id = "detail-share-link-title";
  section.append(title);

  const encoded = encodeSharedRelease(resolved, resolved?.decisions ?? []);
  const url = encoded === null ? "" : sharedReleaseUrl(origin, encoded);
  if (!url) {
    const message = el("p", "detail-share-link-too-long");
    message.append(document.createTextNode(`${SHARE_LINK_TOO_LONG} `));
    message.append(link(DEMO_HANDOFF_HREF, "Go to Home"));
    section.append(message);
    return section;
  }

  const explanation = el("p", "hint", SHARE_LINK_EXPLANATION);
  explanation.id = "detail-share-link-help";
  const button = el("button", "secondary-button detail-share-link-button", SHARE_LINK_BUTTON_LABEL);
  button.type = "button";
  button.setAttribute("aria-describedby", "detail-share-link-help");
  const status = liveRegion("detail-share-link-status");
  section.append(button, explanation, status);

  button.addEventListener("click", async () => {
    status.textContent = "";
    const copied = await copyText(clipboard, url);
    status.textContent = copied ? SHARE_LINK_COPIED_STATUS : SHARE_LINK_FAILED_STATUS;
    if (copied) return;
    const existing = section.querySelector("#detail-share-link-field");
    if (existing) {
      existing.focus();
      existing.select?.();
      return;
    }
    // No clipboard: the link itself, in a field the reader can select and copy.
    const label = el("label", undefined, "Read-only link to this release");
    label.setAttribute("for", "detail-share-link-field");
    const field = el("input", "detail-share-link-field");
    field.id = "detail-share-link-field";
    field.type = "text";
    field.readOnly = true;
    field.setAttribute("readonly", "");
    field.setAttribute("aria-describedby", "detail-share-link-help detail-share-link-status");
    field.value = url;
    section.append(label, field);
    field.focus();
    field.select?.();
  });
  return section;
}

// --- recipient -------------------------------------------------------------

/**
 * Store the shared record in this browser as a new release with new decisions.
 * Fresh ids throughout, so a copy never overwrites a record already here.
 * Returns the new release id; throws (writing nothing) when the store refuses.
 */
export function saveSharedRelease(storage, payload, {
  now = new Date().toISOString(),
  newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
} = {}) {
  const decisions = readDecisions(storage);
  const releases = readReleases(storage);
  const copies = payload.decisions.map((decision) => ({
    id: newId(),
    title: decision.title,
    // The decision store requires both; an empty one is stated, not invented.
    context: decision.context.trim() === "" ? "No rationale recorded." : decision.context,
    owner: decision.owner.trim() === "" ? "Unassigned" : decision.owner,
    status: decision.status,
    createdAt: now,
  }));
  const { title, status, owner, summary } = payload.release;
  const release = {
    id: newId(),
    version: title,
    title,
    status,
    ...(owner.trim() === "" ? {} : { owner }),
    description: summary,
    createdAt: now,
    decisionIds: copies.map(({ id }) => id),
  };
  if (copies.length) saveDecisions(storage, [...copies, ...decisions]);
  try {
    saveReleases(storage, [release, ...releases]);
  } catch (error) {
    if (copies.length) saveDecisions(storage, decisions);
    throw error;
  }
  return release.id;
}

function renderMeta(label, value) {
  const row = el("div", "detail-meta-row");
  row.append(el("dt", "detail-meta-label", label));
  row.append(el("dd", "detail-meta-value", value));
  return row;
}

/** The read-only view of a decoded payload. No edit or delete controls. */
export function renderSharedRelease(container, payload, { storage } = {}) {
  container.replaceChildren();
  container.append(link(RELEASE_LIST_HREF, "← All releases", "detail-back"));
  const article = el("article", "release-detail release-shared");
  const header = el("header", "detail-header");
  header.append(el("p", "eyebrow detail-shared-label", SHARED_LABEL));
  header.append(el("h1", "detail-version", payload.release.title));
  const meta = el("dl", "detail-meta");
  meta.append(renderMeta("Status", payload.release.status));
  meta.append(renderMeta("Owner", payload.release.owner || "Unknown"));
  header.append(meta);
  header.append(el("p", "detail-notes", payload.release.summary || "No summary recorded."));
  article.append(header);

  const decisions = el("section", "detail-decisions");
  decisions.setAttribute("aria-labelledby", "shared-decisions-title");
  const heading = el("h2", "detail-section-title", `Linked decisions (${payload.decisions.length})`);
  heading.id = "shared-decisions-title";
  decisions.append(heading);
  if (payload.decisions.length === 0) {
    decisions.append(el("p", undefined, "No decisions linked to this release."));
  } else {
    const list = el("ul", "detail-decision-list");
    list.setAttribute("role", "list");
    for (const decision of payload.decisions) {
      const item = el("li", "shared-decision");
      item.append(el("h3", "shared-decision-title", decision.title));
      const facts = el("dl", "detail-meta");
      facts.append(renderMeta("Status", decision.status));
      facts.append(renderMeta("Owner", decision.owner || "Unassigned"));
      item.append(facts);
      item.append(el("p", "shared-decision-context", decision.context || "No rationale recorded."));
      list.append(item);
    }
    decisions.append(list);
  }
  article.append(decisions);

  const save = el("section", "detail-share-save");
  const button = el("button", "secondary-button detail-share-save-button", SHARED_SAVE_LABEL);
  button.type = "button";
  const status = liveRegion("detail-share-save-status");
  save.append(button, el("p", "hint", "Nothing from this link is kept in this browser unless you save a copy."), status);
  button.addEventListener("click", () => {
    let id;
    try {
      id = saveSharedRelease(storage, payload);
    } catch {
      status.textContent = SHARED_SAVE_FAILED_STATUS;
      return;
    }
    button.disabled = true;
    status.replaceChildren(document.createTextNode(`${SHARED_SAVED_STATUS} `),
      link(releaseDetailHref(id), "Open your copy"));
  });
  article.append(save);
  container.append(article);
}

/** A link that could not be decoded: stated, with a way out, and nothing else. */
export function renderSharedReleaseError(container) {
  container.replaceChildren();
  const panel = el("div", "empty-state empty-state-error");
  panel.setAttribute("role", "alert");
  panel.append(el("h1", "empty-title", SHARED_ERROR_TITLE));
  const detail = el("p", undefined, "The link may have been cut short or changed. Ask for the link again, or ");
  detail.append(link(RELEASE_LIST_HREF, "go to Releases"), document.createTextNode("."));
  panel.append(detail);
  container.append(panel);
}
