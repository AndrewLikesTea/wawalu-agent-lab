// One vocabulary for the route out of Paint and into a Social post.
//
// Paint is a local editor: it writes a file to the device or leaves the image in
// this browser's storage for the composer, and it uploads nothing. Two surfaces have to agree
// about that — the card Paint shows when the work is ready, and the panel
// Social shows when the visitor arrives — so the promise made at the departure
// is the promise kept at the destination. Both read the same copy from here,
// and the link between them carries the kind in the query string rather than in
// a store, so a reload, a new tab, or a bookmark still explains itself.
//
// "exported" is the file the browser downloaded; nothing is attached at the
// destination and the visitor picks the file. "prepared" is the image handed to
// the composer by src/publishing-media.js; it is attached to the draft, and
// still nothing has been uploaded or posted.

export const SOCIAL_COMPOSER_PATH = "/social.html";
// The other end of the same route, for the composer's way back when a transfer
// could not be read. Same value the nav and the footer link Paint by.
export const PAINT_EDITOR_PATH = "/paint/";
export const EXPORT_FILE_NAME = "paint-export.png";

export const PAINT_HANDOFF_COPY = Object.freeze({
  exported: Object.freeze({
    kind: "exported",
    chip: "Saved to this device",
    title: "The PNG is on your device, not on Social",
    detail: `Paint uploaded nothing. Open Social to write a post, then attach ${EXPORT_FILE_NAME} yourself.`,
    action: "Add it to a post on Social",
    arrivalTitle: "Attach the PNG you exported",
    arrivalDetail: `Paint saved ${EXPORT_FILE_NAME} to this device and uploaded nothing. Nothing is attached to this post yet.`,
    arrivalStep: "Select “Choose image from this device” below and pick that file.",
  }),
  prepared: Object.freeze({
    kind: "prepared",
    chip: "Image transferred",
    title: "The drawing is ready to attach",
    detail: "Paint uploaded and posted nothing. Open Social to check the preview, describe it, and publish it yourself.",
    action: "Open the post preview on Social",
    arrivalTitle: "Your drawing is attached to this draft only",
    arrivalDetail: "Paint handed the drawing to the composer as a preview. It has not been uploaded or published.",
    arrivalStep: "The image description is the one remaining required step before you publish the post.",
    // The same arrival in a tab that holds no post text. Publishing refuses an
    // empty post as firmly as an undescribed image, so naming one step here
    // would be a promise the Publish button breaks. Two sentences, one panel:
    // the step named is the step that is actually left.
    arrivalStepNoDraft: "This tab holds no post text, so writing the post and describing the image are both required before you publish.",
  }),
});

// The prepared arrival, told which of its two step sentences this tab has
// earned. Kept beside the copy rather than assembled at the call site so the
// panel cannot drift from the words it is built out of.
export function preparedArrival({ hasDraft = true } = {}) {
  const copy = PAINT_HANDOFF_COPY.prepared;
  return hasDraft ? copy : Object.freeze({ ...copy, arrivalStep: copy.arrivalStepNoDraft });
}

// An address that says "from paint" but names no kind we publish — a truncated
// link, a stale bookmark, a hand-edited query. It is an arrival with no copy,
// not a non-arrival: the composer opens on it and draws the recovery message
// rather than leaving the address's promise unanswered. It deliberately carries
// no copy fields, so renderPaintArrival below refuses to draw it rather than
// painting "From Paint · undefined".
export const PAINT_HANDOFF_UNKNOWN = Object.freeze({ kind: "invalid" });

export function paintHandoffCopy(kind) {
  return PAINT_HANDOFF_COPY[kind] ?? PAINT_HANDOFF_COPY.exported;
}

// Same-origin, relative, and fully determined by the kind: a hostile value on
// the way in cannot become a destination on the way out.
export function paintHandoffHref(kind) {
  return `${SOCIAL_COMPOSER_PATH}?from=paint&image=${paintHandoffCopy(kind).kind}#post-form`;
}

export function paintHandoffIntent(search = "") {
  const params = new URLSearchParams(String(search).replace(/^\?/, ""));
  if (params.get("from") !== "paint") return null;
  const kind = params.get("image");
  return Object.hasOwn(PAINT_HANDOFF_COPY, kind) ? PAINT_HANDOFF_COPY[kind] : PAINT_HANDOFF_UNKNOWN;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The destination panel. Every string is assigned through textContent, and the
// shape — a marked chip, a heading, the "nothing was uploaded" sentence, and
// the one next step — is the same for both kinds so the difference between them
// is the words, not the layout.
export function renderPaintArrival(panel, intent) {
  if (!panel) return null;
  // Tested on the copy, not on truthiness: PAINT_HANDOFF_UNKNOWN is an intent
  // the composer acts on but this panel has nothing to say about, and drawing
  // it would paint the word "undefined" at a visitor.
  if (!intent?.arrivalTitle) {
    panel.hidden = true;
    panel.replaceChildren();
    delete panel.dataset.handoff;
    return null;
  }

  const shape = element("span", "paint-arrival-shape");
  shape.setAttribute("aria-hidden", "true");
  const chip = element("p", "paint-arrival-chip");
  chip.append(shape, element("span", "", `From Paint · ${intent.chip}`));

  const next = element("p", "paint-arrival-next");
  next.append(element("span", "paint-arrival-step", "Next"), element("span", "", intent.arrivalStep));

  panel.dataset.handoff = intent.kind;
  panel.hidden = false;
  panel.replaceChildren(
    chip,
    element("h3", "paint-arrival-title", intent.arrivalTitle),
    element("p", "paint-arrival-detail", intent.arrivalDetail),
    next,
  );
  return panel;
}
