// Page wiring for the Social feed and composer. The durable API is the source
// of truth: demo fixtures must not masquerade as a successful load while that
// request is pending or failed.

import { connectionStatusLine, mountSocialFeed, normalizeSocialApiPosts, renderFieldError } from "/social.js";
import {
  MAX_PUBLISH_IMAGE_BYTES,
  PAINT_HANDOFF_KEY,
  PUBLISH_IMAGE_TYPES,
  UNSUPPORTED_TYPE_ERROR,
  dataUrlPayload,
  overLimitError,
  takePaintHandoff,
  validatePublishImage,
} from "/publishing-media.js";
import { PAINT_EDITOR_PATH, paintHandoffIntent, preparedArrival, renderPaintArrival } from "/paint-handoff.js";

const REFRESH_INTERVAL = 10_000;

// The one wording for a file that was accepted and then would not decode. It
// lives here, not in src/social.html, because a message about a failure only
// belongs on the page once the failure happens: the markup ships #compose-
// preview-error empty and this fills it. Said once and used twice — in that
// element and in the media status line — so the two cannot drift apart. It
// names the two controls it asks for exactly as they are labelled.
export const PREVIEW_FAILURE = "We couldn’t create an image preview. Select Remove image, then “Choose image from this device” to try again.";
// Beside Publish post, in the voice of the size/type blocker: why the button is
// off, and the way to post anyway — not the failure sentence a third time.
const PREVIEW_PENDING_BLOCKER = "Publishing is unavailable until the preview is ready. To post without this image, select Remove image.";
const PREVIEW_FAILED_BLOCKER = "Publishing is unavailable until you remove this image or choose another.";

// The id of the composer's rejected-file message, referenced from the file
// input's aria-describedby while the message is showing.
export const REJECTED_FILE_ERROR_ID = "post-image-error";

// The step that answers each refusal, one per reason the file was turned away.
// All three used to share one sentence — "Convert or re-export it, then choose it
// again" — which is the remedy for the wrong format and nonsense for a 600 KB PNG
// that is already in a format this field takes: converting it changes nothing
// about its size. A shared tail also made the two refusals differ only in their
// first sentence, so a reader skimming the end of the message learned nothing
// about which rule they had broken. Each step names what to do in words, so the
// mark on the control and the colour of the text are never the only signal.
const NEXT_STEP = Object.freeze({
  missing: "Try choosing the file again.",
  // Deliberately without a second copy of the format list: the sentence before
  // this one has just named all four, and the rule beside the control states
  // them standing. "Those formats" points at both.
  type: "Convert or re-export it as one of those formats, then choose it again.",
  size: "Export a smaller image from Paint, or choose another file.",
});

// What Remove image leaves behind. Removing the image used to empty the status
// line, so the one control whose whole job is to change the composer's state
// reported that change as silence — the preview vanished, the description field
// stopped being required, and a reader who could not see either was told
// nothing. This is that state, in text, in the region that already announced
// the image arriving, so arrival and removal are the same line saying opposite
// things rather than one line and one absence. It names the two consequences a
// reader cannot otherwise observe: no image will be published, and the
// description is no longer being waited on.
export const IMAGE_REMOVED_STATUS = "Image removed. This post will publish without an image, and the image description is no longer required.";

async function fetchLivePosts() {
  const response = await fetch("/api/social-posts?limit=100", { cache: "no-store", headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Posts API returned ${response.status}`);
  return normalizeSocialApiPosts(await response.json());
}

async function createLivePost(post, media) {
  const image = media ? {
    content_type: media.content_type,
    data: media.data,
    alt: media.alt,
    width: media.width,
    height: media.height,
  } : undefined;
  const response = await fetch("/api/social-posts", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    // timestamp and source are server-owned for human writes; the API sets them.
    body: JSON.stringify({
      author: post.author,
      content: post.body,
      ...(image ? { image, caption: post.body } : {}),
    }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error?.message || `Posts API returned ${response.status}`);
  }
  const saved = normalizeSocialApiPosts({ posts: [(await response.json()).post] });
  if (!saved[0]) throw new Error("Posts API returned an invalid post");
  return saved[0];
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result), { once: true });
    reader.addEventListener("error", () => reject(new Error("This image could not be read.")), { once: true });
    reader.readAsDataURL(file);
  });
}

async function imageDimensions(file) {
  const bitmap = await createImageBitmap(file);
  const dimensions = { width: bitmap.width, height: bitmap.height };
  bitmap.close?.();
  return dimensions;
}

async function fileToPublishImage(file) {
  if (!file) throw new Error("Choose an image to continue.");
  // Type and size are settled before a byte is read, so a refusal names the rule
  // the file broke. Layered after the read, the same file would fail the preview
  // instead and be reported as a preview we could not create — true, and useless
  // for deciding what to do next. Type leads: a file in the wrong format cannot
  // be fixed by making it smaller, so telling the reader to shrink it first
  // would cost them a second round trip.
  if (!PUBLISH_IMAGE_TYPES.has(file.type)) throw new Error(UNSUPPORTED_TYPE_ERROR);
  if (file.size > MAX_PUBLISH_IMAGE_BYTES) throw new Error(overLimitError(file.size));
  const dataUrl = await readAsDataUrl(file);
  const payload = dataUrlPayload(dataUrl);
  if (!payload) throw new Error("Use a PNG, JPEG, GIF, or WebP image.");
  const dimensions = await imageDimensions(file).catch(() => null);
  const value = { ...payload, size: file.size, ...dimensions, preview: dataUrl, source: "upload" };
  const error = validatePublishImage(value);
  if (error) throw new Error(error);
  return value;
}

// `description` is the composer's image-description field, mounted by
// src/social.js because the refusal it owns is what decides whether a post is
// created. This half owns the bytes and tells that half when they arrive or
// leave; neither reaches into the other's DOM.
function mountMediaComposer(root, description, composer) {
  const input = root.querySelector("#post-image");
  const panel = root.querySelector("#compose-media");
  const frame = root.querySelector("#compose-preview-frame");
  let preview = root.querySelector("#compose-preview-image");
  const fallback = root.querySelector("#compose-preview-error");
  const source = root.querySelector("#compose-media-source");
  const caption = root.querySelector("#compose-preview-caption");
  const alt = root.querySelector("#post-image-alt");
  const status = root.querySelector("#post-media-status");
  const remove = root.querySelector("#remove-image");
  const rejection = root.querySelector(`#${REJECTED_FILE_ERROR_ID}`);
  const publishBlocker = root.querySelector("#post-publish-blocker");
  const submit = root.querySelector("#post-submit");
  const arrivalPanel = root.querySelector("#paint-arrival");
  const draftNote = root.querySelector("#paint-draft-note");
  const explainDraft = () => {
    if (!draftNote) return;
    draftNote.hidden = Boolean(root.querySelector("#post-body")?.value.trim() || media || alt.value.trim());
    draftNote.textContent = draftNote.hidden ? "" : "Drafts are per-tab; text entered in another tab is not available here.";
  };
  // The description field's aria-describedby is not this module's alone:
  // src/social.js adds and removes the refusal id on the same attribute when
  // Publish post turns an undescribed image away. Writing the whole attribute
  // would drop that id while the refusal is still on screen and the field is
  // still marked aria-invalid — a control marked invalid whose reason is no
  // longer announced. So this edits token by token, the way the publish reason
  // does, and owns only the two ids the arrival puts there.
  const PAINT_ALT_IDS = ["paint-arrival", "paint-draft-note"];
  const describeAlt = (...ids) => {
    const others = (alt.getAttribute("aria-describedby") ?? "").split(/\s+/)
      .filter((token) => token && !PAINT_ALT_IDS.includes(token));
    alt.setAttribute("aria-describedby", [...others, ...ids].join(" "));
  };
  let media = null;
  let selectionProblem = "";
  // FileReader and image decoding are asynchronous. A generation token keeps a
  // slow first selection from replacing a newer preview after it finally
  // finishes.
  let selectionGeneration = 0;

  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle("is-error", error);
  };

  // The refusal for a file this field will not take, drawn in the slot that
  // follows the picker rather than in the status line below the rule. Same
  // element, class and drawing as the composer's other two field refusals
  // (src/social.js), and the same wiring: the id joins the input's
  // aria-describedby only while the sentence is there, and aria-invalid arrives
  // and leaves with it, so a control holding nothing invalid is never left
  // marked as if it were.
  const described = input.getAttribute("aria-describedby") ?? "";

  const clearRejection = () => {
    if (!rejection) return;
    rejection.replaceChildren();
    rejection.hidden = true;
    input.removeAttribute("aria-invalid");
    input.setAttribute("aria-describedby", described);
  };

  const showRejection = (message) => {
    if (!rejection) return;
    renderFieldError(rejection, message);
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", `${described} ${REJECTED_FILE_ERROR_ID}`.trim());
  };

  const setSelectionProblem = (message = "", detail = false) => {
    selectionProblem = message;
    if (publishBlocker) {
      publishBlocker.textContent = !message ? "" : detail ? message : "Publishing is unavailable until you choose a supported image within 512 KB.";
      publishBlocker.hidden = !message;
    }
    if (submit) submit.disabled = Boolean(message);
  };

  // `announce` defaults to silence because most of the callers are not a reader
  // removing an image: the failed-decode path clears and then writes its own
  // sentence, and a landed publish clears the composer behind a receipt that has
  // already said what happened. Only Remove image passes it.
  const clear = ({ focus = false, announce = "" } = {}) => {
    selectionGeneration += 1;
    media = null;
    describeAlt();
    renderPaintArrival(arrivalPanel, null);
    if (draftNote) draftNote.hidden = true;
    input.value = "";
    description.clear();
    description.setAttached(false);
    preview.removeAttribute("src");
    frame.dataset.state = "removed";
    // Removing the file takes the failure sentence with it: a hidden panel still
    // holds text a reader can reach, and it describes a file that is now gone.
    fallback.textContent = "";
    fallback.hidden = true;
    panel.hidden = true;
    setStatus(announce);
    // Removing the file takes the refusal with it too: it names a file that is
    // no longer chosen, and the field it marks is empty and ready again.
    clearRejection();
    setSelectionProblem();
    if (focus) input.focus();
  };

  const show = (next, { focus = false, fromPaint = false } = {}) => {
    media = next;
    if (!fromPaint && draftNote) draftNote.hidden = true;
    const hasDraft = Boolean(root.querySelector("#post-body")?.value.trim());
    // Focus lands on this field on a Paint arrival, so the two things a reader
    // who never looked up would otherwise miss — where the image came from, and
    // that the text they typed elsewhere is not in this tab — are read out with
    // the field rather than left sitting above it. A chosen file names neither.
    if (!fromPaint) describeAlt();
    else if (draftNote && !draftNote.hidden) describeAlt("paint-arrival", "paint-draft-note");
    else describeAlt("paint-arrival");
    renderPaintArrival(arrivalPanel, fromPaint ? preparedArrival({ hasDraft }) : null);
    // A file this field accepts is the answer to the refusal, so the refusal
    // goes as the image arrives.
    clearRejection();
    setSelectionProblem();
    panel.hidden = false;
    frame.dataset.state = "loading";
    fallback.textContent = "";
    fallback.hidden = true;
    // A distinct element owns each request: queued events on an old image
    // cannot be mistaken for events belonging to its replacement.
    const image = (root.ownerDocument ?? root).createElement("img");
    image.id = "compose-preview-image";
    image.alt = "";
    preview = image;
    const generation = selectionGeneration;
    const current = () => generation === selectionGeneration && preview === image && media === next;
    image.addEventListener("load", () => {
      if (!current() || frame.dataset.state !== "loading") return;
      frame.dataset.state = "ready";
      fallback.hidden = true;
      setSelectionProblem();
      setStatus(fromPaint ? "" : "Image ready to describe and post. Nothing is sent until you publish.");
    });
    image.addEventListener("error", () => {
      if (!current()) return;
      if (fromPaint) {
        clear();
        failTransfer("The image from Paint could not be previewed. Your text draft is unchanged. Try sending it again.");
        return;
      }
      frame.dataset.state = "error";
      image.hidden = true;
      fallback.textContent = PREVIEW_FAILURE;
      fallback.hidden = false;
      setStatus(PREVIEW_FAILURE, true);
      setSelectionProblem(PREVIEW_FAILED_BLOCKER, true);
    });
    frame.replaceChildren(image, fallback);
    image.src = next.preview;
    source.textContent = "Image to publish";
    caption.textContent = `${fromPaint ? "From Paint · " : ""}${next.width} × ${next.height} px · ${Math.max(1, Math.ceil(next.size / 1024))} KB`;
    // Written out, not composed from the heading above: the heading is a noun
    // phrase naming the pending state, and interpolating it produced "Image to
    // publish ready to describe and post." This is also the one moment a
    // visitor who never went near Paint is told where the file is — said once,
    // here, rather than repeated beside every control.
    setStatus("Preparing image preview…");
    setSelectionProblem(PREVIEW_PENDING_BLOCKER, true);
    description.setAttached(true);
    // Choosing a file moves nothing (#2294): the reader is on Choose image and
    // Tabs on through the preview to the description. Only an arrival from
    // Paint, where nothing on this page was pressed, lands on the field.
    if (focus) alt.focus();
  };

  // One path for a file however it arrived — chosen with Choose image or handed
  // over from Paint — so the type and size rules, the preview, Remove image and
  // the refusal are the same for both. Resolves whether the file was taken.
  const accept = async (file, { focus = false, fromPaint = false } = {}) => {
    const refusal = !file ? { problem: "Choose an image to continue.", step: NEXT_STEP.missing }
      : !PUBLISH_IMAGE_TYPES.has(file.type) ? { problem: UNSUPPORTED_TYPE_ERROR, step: NEXT_STEP.type }
        : file.size > MAX_PUBLISH_IMAGE_BYTES ? { problem: overLimitError(file.size), step: NEXT_STEP.size } : null;
    if (refusal) {
      input.value = "";
      // A refused file takes nothing with it. An image this field already
      // accepted stays on screen, its description stays typed, and Publish post
      // stays live for it: the file that was just turned away never became part
      // of the post, so nothing about the post changed. The composer used to
      // report the opposite in both directions — it announced "the invalid
      // selection was cleared" either way, and disabled Publish post over a
      // perfectly publishable image, telling the reader publishing was
      // unavailable until they chose a supported image while a supported image
      // was sitting in the preview above the sentence.
      const held = Boolean(media);
      const selectionState = held
        ? "The image you already chose is still attached, and its description is unchanged."
        : "Nothing was attached.";
      // Said once, at the control that took the file. It used to go to the
      // status line under the rule, which is polite and two lines further down;
      // saying it in both places would be one press answered twice.
      showRejection(`${refusal.problem} ${selectionState} ${refusal.step}`);
      if (panel.hidden || frame.dataset.state === "ready") setStatus("");
      // Only an empty composer is held back, and then because it has no image
      // rather than because of this file. With an accepted image still attached
      // there is nothing to block: `get()` hands over that image, unchanged.
      if (panel.hidden || frame.dataset.state === "ready") setSelectionProblem(held ? "" : refusal.problem);
      if (!fromPaint) input.focus();
      return false;
    }
    const generation = ++selectionGeneration;
    clearRejection();
    media = null;
    preview.removeAttribute("src");
    preview.hidden = true;
    frame.dataset.state = "loading";
    fallback.textContent = "Preparing image preview… Select Remove image to cancel.";
    fallback.hidden = false;
    caption.textContent = file.name;
    panel.hidden = false;
    description.setAttached(true);
    setStatus("Preparing image preview…");
    setSelectionProblem(PREVIEW_PENDING_BLOCKER, true);
    try {
      const next = await fileToPublishImage(file);
      if (generation !== selectionGeneration) return null;
      show(next, { focus, fromPaint });
      return true;
    } catch (error) {
      if (generation !== selectionGeneration) return null;
      if (fromPaint) {
        clear();
        showRejection(error.message);
        setSelectionProblem(error.message);
      } else {
        frame.dataset.state = "error";
        fallback.textContent = PREVIEW_FAILURE;
        fallback.hidden = false;
        setStatus(PREVIEW_FAILURE, true);
        setSelectionProblem(PREVIEW_FAILED_BLOCKER, true);
      }
      return false;
    }
  };
  input.addEventListener("change", () => accept(input.files?.[0]));
  // Focus goes back to Choose image, the control that starts the act again, and
  // the removal is stated in the status line that control is already described
  // by — so the reader who lands there is told what just happened to the image
  // they had, rather than arriving at a picker with no account of it.
  remove.addEventListener("click", () => clear({ focus: true, announce: IMAGE_REMOVED_STATUS }));

  // A transfer that could not be read, drawn in the slot a refused file uses
  // because that is where this field's news goes — but written here rather than
  // by showRejection(), which also marks the input. The picker is empty and
  // would take any supported file right now, so aria-invalid for a failure that
  // happened in storage would leave a control holding nothing invalid marked as
  // if it were. The other fields still hold a draft, so the route back opens
  // Paint beside this tab instead of navigating away from it — the same
  // new-tab shape, note and rel as the Paint link above the picker.
  // Called with no sentence once accept() has written one: a file Paint sent
  // that this field would have refused from the picker is refused exactly that
  // way, marked input and disabled Publish included, and all the transfer adds
  // is the route back.
  const TRANSFER_RECOVERY = "Select “Choose image from this device” to pick a file, or return to Paint.";
  const failTransfer = (message = "") => {
    if (!rejection) return;
    explainDraft();
    // Two different failures share this slot and must not share a sentence. A
    // message here means nothing came out of storage at all, so "did not
    // arrive" is the truth and this writes the whole refusal. With none,
    // accept() has already written why this field turned away the file Paint
    // did hand over — an image over 512 KB arrived exactly as intended — and
    // prefixing "did not arrive" would contradict the reason printed with it.
    // Either way the two ways forward are stated, and the link below is one.
    if (message) renderFieldError(rejection, `The image did not arrive from Paint. ${message} ${TRANSFER_RECOVERY}`);
    else rejection.append(` ${TRANSFER_RECOVERY}`);
    const link = document.createElement("a");
    link.href = PAINT_EDITOR_PATH;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Back to Paint (opens in a new tab)";
    rejection.append(" ", link);
    root.querySelector("#post-form-title")?.focus();
  };
  // Arrival from Paint. An exported file is still only on the device, so the
  // panel says so and takes focus, and nothing is attached. A prepared drawing
  // goes through accept(): the panel confirms it only once it was taken — a
  // refused or unreadable image is not "attached" — and the one live sentence
  // for that arrival is the panel's, not the media status line's, so a single
  // transfer is not announced twice.
  const intent = paintHandoffIntent(globalThis.location?.search);
  const takeFromPaint = async ({ invalid = false } = {}) => {
    composer.open({ focus: false });
    explainDraft();
    let file;
    if (!invalid) {
      try { file = takePaintHandoff(globalThis.localStorage); } catch { /* blocked storage */ }
    }
    if (!file) {
      renderPaintArrival(arrivalPanel, null);
      setStatus("");
      failTransfer("The image from Paint could not be loaded. It may have expired or become unreadable. Your text draft is unchanged. Try sending it again from Paint.");
      return;
    }
    // accept() has already written the refusal naming the file's own size or
    // type; the route back to Paint is what a transfer adds to it. A stale
    // generation resolves null — a newer selection or removal owns the UI now,
    // including focus — and only `false` is this file being turned away.
    const taken = await accept(file, { focus: true, fromPaint: true });
    if (taken === false) {
      renderPaintArrival(arrivalPanel, null);
      failTransfer();
    }
  };
  if (intent?.kind === "prepared" || intent?.kind === "invalid") {
    // Off the address first, so a reload does not ask again — and so a second
    // boot of this page, which reads the address it leaves, cannot take twice.
    const params = new URLSearchParams(globalThis.location.search);
    params.delete("from");
    params.delete("image");
    const query = params.toString();
    const { pathname = "", hash = "" } = globalThis.location;
    globalThis.history?.replaceState?.(globalThis.history.state, "", `${pathname}${query ? `?${query}` : ""}${hash}`);
    takeFromPaint({ invalid: intent.kind === "invalid" });
  } else {
    if (intent) explainDraft();
    renderPaintArrival(arrivalPanel, intent)?.focus?.();
  }
  // Paint left the record from its own tab. Only a composer that is open or
  // holds a draft claims it — the draft Paint was opened from lives only in this
  // tab — and Paint, seeing the record gone, stays put instead of opening Social.
  globalThis.addEventListener?.("storage", (event) => {
    if (event.key !== PAINT_HANDOFF_KEY || !event.newValue) return;
    if (composer.isOpen || root.querySelector("#post-body")?.value.trim()) takeFromPaint();
  });

  return {
    // Handed over as-is, description and all. Whether the description is good
    // enough to publish is not this half's call — src/social.js refuses, marks
    // the field, and leaves these bytes sitting right here for the retry.
    get() {
      if (selectionProblem) throw new Error(selectionProblem);
      return media ? { ...media, alt: alt.value.trim() } : null;
    },
    clear,
  };
}

async function init() {
  const root = document;
  if (!root.querySelector("#post-feed")) return;

  const status = root.querySelector("#feed-status");
  const connection = status?.closest(".feed-connection");
  const announcer = root.querySelector("#feed-announcer");
  // Mount before any fetch resolves so the first paint is a reserved skeleton
  // grid rather than a blank panel that later jumps to full height.
  const feed = mountSocialFeed(root, {
    posts: [],
    state: "loading",
    create: createLivePost,
    // Read on submit, long after `media` is bound below; the feed mounts first
    // so the description field exists before a Paint handoff can fill it.
    getMedia: () => media.get(),
    clearMedia: () => media.clear(),
    // Retry is a re-request, so the page goes back to saying it is loading
    // before it says anything else. Without this the failed panel sat there
    // unchanged until the second attempt settled, and a second failure looked
    // like a button that had done nothing.
    onRetry: () => {
      feed.setState("loading");
      return refresh();
    },
  });
  // The composer ships collapsed, so the two arrivals that name it in the URL
  // have to open it or they land on a fragment that is not being rendered: the
  // Paint handoff (/social.html?from=paint&image=…#post-form) and anyone who
  // pasted, bookmarked or followed a link to #post-form.
  //
  // Where focus goes is not the same answer for both. The Paint handoff already
  // decides that for itself — it has an arrival panel saying what did and did
  // not happen to the image, and dropping the caret past that explanation into
  // the post field would skip it — so it opens without taking focus.
  //
  // A plain #post-form arrival has no such panel and no such explanation. It is
  // somebody who followed a link that named the act ("Write a post on Social"
  // on the shared post page) and asked for this form by name, and the browser's own
  // fragment jump scrolls the panel into view without moving the keyboard
  // anywhere: a keyboard reader would land looking at a form whose first field
  // is still several tab stops away, behind the whole page header. So this
  // arrival opens the way the trigger does — open() puts focus on the
  // composer's heading, the one focus idiom this disclosure has and the same one
  // Escape reverses; the post field is the next Tab.
  //
  // Nothing here binds a key. Tab and Shift+Tab stay the browser's, so the
  // reader carries on into the rest of the fields and back out of the panel
  // exactly as they would had they pressed the trigger themselves.
  const fromPaint = Boolean(paintHandoffIntent(globalThis.location?.search));
  const wantsComposer = fromPaint || globalThis.location?.hash === "#post-form";
  if (wantsComposer) feed.composer.open({ focus: !fromPaint });
  const media = mountMediaComposer(root, feed.description, feed.composer);

  let knownIds = new Set();
  let hasConnected = false;

  const load = async () => {
    try {
      const live = await fetchLivePosts();
      const nextIds = new Set(live.map((post) => post.id));
      const added = live.filter((post) => !knownIds.has(post.id)).length;
      feed.seed(live);
      knownIds = nextIds;
      if (status) status.textContent = connectionStatusLine("live");
      if (connection) connection.dataset.state = "live";
      if (hasConnected && added && announcer) announcer.textContent = `${added} new ${added === 1 ? "post" : "posts"} added to the feed.`;
      hasConnected = true;
    } catch {
      // One sentence for a first failure and for a dropped connection alike: the
      // reader's situation is the same either way — nothing new will arrive on
      // its own — and reloading is the same answer, so the page states it once
      // rather than in two dialects of the same bad news.
      if (status) status.textContent = connectionStatusLine("degraded");
      if (connection) connection.dataset.state = "degraded";
      // Posts already on screen stay on screen. The error state adds recovery
      // beside them, or replaces a first-load skeleton when there are none.
      feed.setState("error");
    }
  };

  // ONE REQUEST AT A TIME (#2576).
  //
  // Four things ask for this feed: the first paint, a ten-second interval, every
  // return to the tab, and Retry. None of them knew whether one of the others was
  // already waiting on /api/social-posts, and two of the four are a reader's own
  // press or tab switch, so overlapping was not a rare case.
  //
  // Two open requests are worse than one slow one. They answer in whichever order
  // the network gives them, and the loser writes last: a stale success could
  // replace newer posts, and a failure that had already been superseded could put
  // the error panel over a feed that had just loaded. A double-press — Enter
  // repeating, or a second click delivered before the render that removes the
  // button — opened a second fetch for news the first was already fetching.
  //
  // So a caller arriving while a request is open joins that request instead of
  // opening another. The answer is as fresh either way: it is the same route with
  // `cache: no-store`, opened moments ago. A reader who joins a request that then
  // fails gets the failure panel back with its Retry, and by then nothing is open,
  // so the next press really is a new attempt — held by
  // tests/social-feed-retry-idempotence.test.js.
  //
  // Retry's own re-announcement is not deduplicated: onRetry above sets the feed
  // back to "loading" on every press, which is the same state drawn twice over and
  // says the same sentence, so a second press is never silence.
  let inFlight = null;
  const refresh = () => {
    if (inFlight) return inFlight;
    inFlight = load().finally(() => { inFlight = null; });
    return inFlight;
  };

  await refresh();
  const timer = setInterval(refresh, REFRESH_INTERVAL);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  globalThis.addEventListener?.("pagehide", () => clearInterval(timer), { once: true });
  document.documentElement.dataset.shiplogSocial = "ready";
}

init();
