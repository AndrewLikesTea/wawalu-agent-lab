// Page wiring for the release DETAIL view. Reads the release id from the query
// string, sources the composed data (shared loader), resolves the one release,
// and renders it. All rendering and resolution logic lives in releases.js; this
// layer only maps URL -> data -> DOM and sets the document title.
//
// Sourcing is synchronous (see releases-data.js), so a direct URL load renders
// the release in the same turn the page boots — the same content in-site
// navigation produces, with no request in between to stall on.

import { browserReleaseStorage, renderReleaseDetail, renderReleaseDetailError, resolveReleaseDetail } from "./releases.js";
import { loadReleaseData } from "./releases-data.js";
import { pageTitle, recordTitle } from "./page-title.js";

import { renderExampleNavigation } from "./example-navigation.js";
import { decodeSharedRelease, readShareFragment } from "./release-share-codec.js";
import { renderShareSender, renderSharedRelease, renderSharedReleaseError } from "./release-share-view.js";

export function initReleaseDetail(options = {}) {
  const container = document.querySelector("#release-detail");
  if (!container) return;

  // A release shared from another browser (#3389) travels in the fragment, and
  // is decoded before this browser's storage is read at all: the shared view
  // draws only what the link carries and writes nothing until the reader saves.
  const shared = readShareFragment(window.location.hash);
  if (shared !== null) {
    const payload = decodeSharedRelease(shared);
    if (payload) {
      renderSharedRelease(container, payload, { storage: browserReleaseStorage() });
      document.title = recordTitle(payload.release.title, { surface: "Releases", fallback: "Release" });
    } else {
      renderSharedReleaseError(container);
      document.title = pageTitle("Shared release unreadable");
    }
    container.setAttribute("aria-busy", "false");
    document.documentElement.dataset.shiplogReleaseDetail = "ready";
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const id = params.get("id") ?? "";
  const exampleOnly = params.get("example") === "1";
  container.setAttribute("aria-busy", "true");

  // Sourcing is synchronous, so there is no pending window to strand a reader
  // in. What can still fail is the store itself: a browser that refuses
  // `localStorage` outright is read through browserReleaseStorage (whose null
  // the tolerant loaders degrade to the shipped examples), and anything past
  // that is a real failure. It gets its own state rather than a not-found page,
  // which would be a definite answer this page does not have.
  let data;
  try {
    data = loadReleaseData(exampleOnly ? null : browserReleaseStorage());
  } catch {
    renderReleaseDetailError(container);
    document.title = pageTitle("Release unavailable");
    document.documentElement.dataset.shiplogReleaseDetail = "ready";
    return;
  }
  const { decisions, releases, publicReleaseIds, exampleReleaseIds } = data;
  const resolved = id ? resolveReleaseDetail(releases, decisions, id) : null;

  renderReleaseDetail(container, resolved, {
    id,
    shareable: publicReleaseIds.has(id),
    example: exampleReleaseIds?.has(id) === true,
  });
  // Only a release recorded in this browser gets the read-only link; a shipped
  // example already has a public address ("Copy link" in its header). Appended
  // below the evidence so no pinned tab order above it moves.
  if (resolved && !exampleReleaseIds?.has(id)) {
    container.querySelector(".release-detail")?.append(renderShareSender(resolved, {
      origin: window.location.origin,
      clipboard: "clipboard" in options ? options.clipboard : globalThis.navigator?.clipboard,
    }));
  }
  if (exampleOnly) renderExampleNavigation(container);
  container.setAttribute("aria-busy", "false");

  if (resolved) {
    document.title = recordTitle(resolved.version, { surface: "Releases", fallback: "Release" });
  } else {
    document.title = pageTitle("Release not found");
  }
  document.documentElement.dataset.shiplogReleaseDetail = "ready";
}

// Guarded so this module can be imported by a test (or another page) without
// booting against a document that is not the release detail page.
if (typeof document !== "undefined" && document.querySelector("#release-detail")) {
  initReleaseDetail();
}
