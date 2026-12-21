import { initRepositoryProofBrief } from "./repository-proof-brief.js";
// Page wiring for the releases view: the recorder that writes a release and the
// LIST that shows the result. Data sourcing is delegated to releases-data.js
// (shared with the detail view) and every rendering decision to releases.js /
// release-form.js; this layer only binds composed data to the DOM so both
// components stay reusable and unit-testable.

import {
  ALL_DECISIONS_FILTER,
  focusRelease,
  loadReleases,
  mountReleaseList,
  readReleases,
  releaseSummarySentence,
  releaseDetailHref,
  releaseDetailLinkLabel,
  releaseFollowUp,
  renderReleaseFollowUp,
  renderReleaseListStatus,
  saveReleases,
  UNACCEPTED_ONLY,
} from "./releases.js";
import { initAskAboutShiplog } from "./ask-about-shiplog.js";
import { bindReleaseFilterUrl, readReleaseFilters, releaseFilterSearch } from "./release-filter-url.js";
import { loadReleaseData } from "./releases-data.js";
import { loadDecisions, readDecisions } from "./app.js";
import { initDemoProgress, trackedRecords } from "./demo-progress.js";
import { initWalkthroughSummary } from "./demo-walkthrough-summary.js";
import { recordsChanged } from "./shiplog-records.js";
import { BUILD_STAMP } from "./build-stamp.js";
import { deployedReleaseRecord } from "./deployed-release.js";
import { renderShippedBuild, renderShippedBuildFailed } from "./deployed-release-view.js";
import { initDeploymentStatus } from "./deployment-status-view.js";
import { RELEASE_FORM_ERRORS, createRelease, mountDecisionPicker, recordedSummaryText } from "./release-form.js";
import { copyRecordUrl } from "./share-link.js";
import { decisionToLink } from "./decision-entry.js";
import { initReleaseViewSummary } from "./release-view-summary.js";
import { initReleaseExport } from "./release-export.js";
import { initReleaseReasoningProof } from "./release-reasoning-proof.js";
import { initReleaseCoverageGaps } from "./release-coverage-gaps.js";
import { initRepositoryProof } from "./releases-repository-proof.js";

const SAVE_FAILED = "This release could not be saved in this browser. Your entries are still here; free some browser storage and try again.";
export const LOG_UNREAD = "Couldn’t save: the release log didn’t load. Retry loading releases, then record again.";

export function initShiplogProof(root, options = {}) {
  const button = root.querySelector("#shiplog-proof-copy");
  const link = root.querySelector(".shiplog-proof-link");
  const status = root.querySelector("#shiplog-proof-copy-status");
  if (!button || !link || !status) return;
  const locationRef = options.location ?? globalThis.window?.location;
  const clipboard = options.clipboard ?? globalThis.navigator?.clipboard;
  let url = "";
  try {
    url = new URL(link.getAttribute("href"), locationRef?.origin).href;
  } catch {}
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "";
    const copied = await copyRecordUrl(clipboard, url);
    status.textContent = copied
      ? "Example link copied to clipboard."
      : "Clipboard unavailable. Use the “Open this example release” link beside this button to open or copy its address.";
    button.disabled = false;
  });
}

// The hero's one link to the recorder, which now sits below the whole log.
//
// The anchor already carries the address, and #record-release is focusable, so
// a page with no JavaScript still arrives and still lands: this listener only
// makes the landing explicit instead of leaving it to each browser's
// fragment-focus behaviour. Nothing is prevented — the fragment still reaches
// the URL, so the arrival stays shareable and the back button undoes it — and
// the destination is the same anchor the deployment check's "Record the release
// that is running" has always pointed at, so both arrive in one place. The
// hero's link down to the deployment check, below the log, lands the same way.
export function initRecordReleaseJump(root) {
  for (const [linkId, targetId] of [["record-release-link", "record-release"], ["deployment-check-link", "deployment-status"]]) {
    const link = root.querySelector(`#${linkId}`);
    const target = root.querySelector(`#${targetId}`);
    if (!link || !target) continue;
    link.addEventListener("click", () => {
      target.focus?.({ preventScroll: true });
      target.scrollIntoView?.({ block: "start" });
    });
  }
}

// The recorder. Returns null when the page carries no form, so the list wiring
// below is unaffected on a surface that only browses.
//
// Nothing is written until the record validates: a rejected submit leaves the
// typed fields and the linked decisions exactly as they were, because the
// selection lives in the picker's state rather than in the DOM the browser
// would clear on a reset.
function initReleaseRecorder(root, storage, options = {}) {
  const form = root.querySelector("#release-form");
  const decisionField = root.querySelector("#release-decisions");
  if (!form || !decisionField) return null;
  // Read at submit time, never captured at mount: a Retry that recovers the
  // decision log replaces the list this form validates a selection against, and
  // a copy taken at boot would reject every decision that retry just restored.
  const linkable = () => (typeof options.decisions === "function" ? options.decisions() : options.decisions ?? []);
  const error = root.querySelector("#release-form-error");
  const status = root.querySelector("#release-record-status");
  const success = root.querySelector("#release-record-next");
  const detailLink = root.querySelector("#release-record-detail");
  const notice = root.querySelector("#release-storage-notice");
  const decisionGroup = root.querySelector("#release-decisions-field");
  const picker = mountDecisionPicker(decisionField, {
    decisions: linkable(),
    state: options.decisionState,
    onRetry: options.onRetryDecisions,
    selected: options.selected ?? [],
    summary: root.querySelector("#release-decisions-summary"),
    // Ticking anything answers the only complaint this group can raise, so the
    // alert and the invalid marking clear as soon as the user acts on them
    // rather than lingering until the next submit.
    onChange: () => clearError(),
  });

  // Failures the checkbox group owns are also announced *on* the group: the
  // alert states what is wrong, `aria-invalid` marks which control is wrong,
  // and focus lands back in the group so the fix is one keystroke away.
  const SELECTION_ERRORS = [RELEASE_FORM_ERRORS.unknownDecision];

  const showError = (message) => {
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
    if (!SELECTION_ERRORS.includes(message)) return;
    decisionGroup?.setAttribute("aria-invalid", "true");
    picker.focus();
  };
  const clearError = () => {
    decisionGroup?.removeAttribute("aria-invalid");
    if (!error) return;
    error.textContent = "";
    error.hidden = true;
  };

  // The success state belongs to exactly one release: the last one this browser
  // actually stored. Withdrawing it is therefore a single operation over both
  // halves — the announced sentence and the region that offers the record — so
  // neither can survive the other and leave the page half-claiming a record.
  const clearRecorded = () => {
    if (status) status.textContent = "";
    if (success) success.hidden = true;
  };

  // Touching the form is composing the next release, so the previous one's
  // ending is withdrawn on the first keystroke or tick. This is not a
  // convenience: a browser refuses a form that fails native validation *before*
  // dispatching submit, so the handler below never runs on the invalid submit
  // that most needs the stale success gone. Clearing on the way in covers it.
  // form.reset() and the picker's own re-render raise neither event, so the
  // state this sets on a successful record survives the reset that follows it.
  form.addEventListener("input", clearRecorded);
  form.addEventListener("change", clearRecorded);

  const showRecorded = (release) => {
    if (status) status.textContent = recordedSummaryText(release);
    if (detailLink) {
      detailLink.setAttribute("href", releaseDetailHref(release.id));
      detailLink.setAttribute("aria-label", releaseDetailLinkLabel(release));
    }
    if (success) success.hidden = false;
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearRecorded();
    // A submit the browser refused is a submit that recorded nothing, and it
    // has to say so where the form's other failures say so. The native bubble
    // names the field but does not persist; this does.
    if (!form.reportValidity()) {
      showError(RELEASE_FORM_ERRORS.incomplete);
      return;
    }

    let release;
    try {
      release = createRelease({
        version: form.elements.version?.value,
        title: form.elements.title?.value,
        description: form.elements.description?.value,
        owner: form.elements.owner?.value,
        status: form.elements.status?.value,
        releasedOn: form.elements.releasedOn?.value,
        decisionIds: picker.selectedIds(),
      }, { decisions: linkable() });
    } catch (failure) {
      // A selection that no longer resolves is a failure native form validity
      // cannot express. It is reported inline and nothing is written; any
      // other failure is a programming error and keeps throwing.
      if (!Object.values(RELEASE_FORM_ERRORS).includes(failure.message)) throw failure;
      showError(failure.message);
      return;
    }
    clearError();

    // The log the new record joins is read strictly. The tolerant loader turns a
    // refused read into an empty log, and saving over that would erase every
    // release already stored — so an unread log refuses the save instead, and
    // every typed field stays for the record after a retry.
    let existing;
    try {
      existing = readReleases(storage);
    } catch {
      showError(LOG_UNREAD);
      return;
    }
    try {
      saveReleases(storage, [release, ...existing]);
      if (notice) notice.hidden = true;
    } catch {
      if (notice) {
        notice.textContent = SAVE_FAILED;
        notice.hidden = false;
      }
      // Persistence is the commit boundary. Keep every field and association
      // intact so the user can retry; do not render or announce a record that
      // will disappear on reload.
      return;
    }
    options.onRecorded?.(release);
    showRecorded(release);
    form.reset();
    picker.clear();
    detailLink?.focus?.();
  });

  return picker;
}

export function initReleasesPage(root = document, storage = localStorage, options = {}) {
  initRepositoryProofBrief(root, options);
  const container = root.querySelector("#release-list");
  const count = root.querySelector("#release-count");
  const search = root.querySelector("#release-search");
  const statusFilter = root.querySelector("#release-status");
  const followUpSlot = root.querySelector("#release-followup");
  // A radio group, so the active filter is whichever option is checked. Read
  // from the controls on every update rather than mirrored into page state:
  // the browser already owns "which one is selected", and a second copy of that
  // answer is a second thing that can be wrong.
  const decisionStatusInputs = [...(root.querySelectorAll?.('input[name="release-decision-status"]') ?? [])];
  const decisionFilter = root.querySelector("#release-decision");
  const unacceptedFilter = root.querySelector("#release-unaccepted-only");
  const locationRef = options.location ?? globalThis.window?.location;
  const historyRef = options.history ?? globalThis.window?.history;
  if (!container) return;
  initShiplogProof(root, options);
  initRecordReleaseJump(root);
  // The hero's other route: the same landing behaviour, on the follow-up form
  // at the foot of the page rather than on the recorder below the log.
  initAskAboutShiplog(root);

  // The deployment record, painted before anything else on the
  // page: the observatory's "read the releases these pull requests shipped"
  // link lands here, and what it lands on has to be a record a visitor can
  // check rather than the invented-example panel below it. Derived from the
  // stamp this artifact shipped with, and null when that stamp names no commit —
  // in which case the block says so and no record is manufactured.
  const buildStamp = options.buildStamp ?? BUILD_STAMP;
  // A record that throws fails in its own block: the log, the recorder and the
  // checks below still boot rather than staying on their loading lines.
  let deployedRelease = null;
  try {
    deployedRelease = options.deployedRelease !== undefined
      ? options.deployedRelease
      : deployedReleaseRecord(buildStamp);
    renderShippedBuild(root, deployedRelease, options);
  } catch {
    deployedRelease = null;
    renderShippedBuildFailed(root);
  }

  // The log's one live region, and the only place any of its five states is
  // drawn. Loading, empty, no-match and failed-load are shown and announced by
  // this node; a list with rows hides it. None of them moves focus on its own.
  const listStatus = root.querySelector("#release-list-status");
  const announce = (state) => {
    if (listStatus) renderReleaseListStatus(listStatus, state, { actions: true });
    const loadingAction = root.querySelector("#release-loading-action");
    if (loadingAction) loadingAction.hidden = state !== "loading";
  };
  const seed = options.seed ?? {};
  // The strict read, or null when the store refused it.
  const readLog = () => {
    try {
      return loadReleaseData(storage, seed, { strict: true });
    } catch {
      return null;
    }
  };

  container.setAttribute("aria-busy", "true");
  announce("loading");

  // The four-step demo guide, the same module the home page mounts (#2578).
  //
  // Mounted here, with the log's wait already announced and before the log is
  // read, because the guide does not wait on the log: it states what THIS
  // browser has recorded, the authored version of that is on screen from the
  // first paint, and correcting it to the store's answer is not something a
  // reader should watch happen after the rows land.
  //
  // Handed READERS, not lists, and deliberately not the composed picture the
  // list renders below: that one includes the seeded examples, which nobody in
  // this browser recorded, so a first-time visitor reading them would be shown
  // somebody else's progress. These two reads see only what was written here.
  // A document without the guide gets nothing back and nothing breaks.
  initDemoProgress(root, storage, {
    decisions: () => loadDecisions(storage),
    releases: () => loadReleases(storage),
    surface: "releases",
  });
  // The finished demo's summary, from the same two reads and the same pair.
  initWalkthroughSummary(root, {
    read: () => trackedRecords(loadDecisions(storage), loadReleases(storage)),
    clipboard: options.clipboard,
  });

  let data = readLog();
  // An unread log is a state of the list, not of the page: the filters and the
  // recorder still work from what did load, and the recorder refuses to save
  // over a log it could not read.
  let unread = data === null;
  let logState = unread ? "error" : "ready";
  data ??= loadReleaseData(storage, seed);
  let { decisions } = data;
  let releases = data.releases;

  // The decision log is read a second time, strictly, for the linked-decisions
  // control alone. loadDecisions() — which the composed read above goes through
  // — turns a store that refused the read into an empty array, so a failure
  // reached the picker dressed as "you have not recorded any decisions yet",
  // complete with a link offering to record one into a log that cannot be read.
  //
  // Only the picker acts on it. The list, its filters and its search keep
  // running off the composed picture, because a decision store that refused a
  // read is not a reason to stop showing the releases that did load.
  const decisionLogReadable = () => {
    try {
      readDecisions(storage);
      return true;
    } catch {
      return false;
    }
  };
  let decisionsRead = decisionLogReadable();
  // What the recorder may honestly offer to link. Empty while the log is
  // unread: a composed list whose recorded half is missing cannot be told apart
  // from one where the visitor has recorded nothing, and linking a release to
  // the half that survived would record an association the visitor never chose.
  let linkableDecisions = decisionsRead ? decisions : [];
  // One set for the page's lifetime, refilled by a successful retry, so the
  // list and the export keep reading the same answer without being re-bound.
  const exampleReleaseIds = new Set(data.exampleReleaseIds);

  // The same example ids the decisions history badges its rows from, so a
  // shipped example says so here too and a release the visitor recorded (or
  // imported over a seed id) never carries the label.
  // One option per decision this log holds, named by its title. Written through
  // textContent, never markup: a decision title is user-authored (PRODUCT.md:
  // no user-generated HTML), and an <option> is no exception.
  const ownerDocument = root.ownerDocument ?? root;
  const knownDecisionIds = new Set();
  // Appends only the decisions the control does not already offer, so a retry
  // that recovers the log adds what it recovered instead of listing every
  // decision twice.
  const fillDecisionOptions = (list) => {
    for (const decision of list) {
      if (knownDecisionIds.has(decision.id)) continue;
      knownDecisionIds.add(decision.id);
      if (!decisionFilter || typeof ownerDocument?.createElement !== "function") continue;
      const option = ownerDocument.createElement("option");
      option.setAttribute("value", decision.id);
      option.textContent = typeof decision.title === "string" && decision.title.trim() !== ""
        ? decision.title
        : decision.id;
      decisionFilter.append(option);
    }
  };
  fillDecisionOptions(decisions);

  // The clipboard the expanded rows' "Copy release brief" controls write
  // through, from the same option the share and export controls above read, so
  // a test drives one writer rather than patching a global.
  const view = mountReleaseList(
    container,
    { releases, decisions, exampleIds: exampleReleaseIds },
    { clipboard: options.clipboard ?? globalThis.navigator?.clipboard, status: listStatus },
  );
  // The one selection this page holds: whatever the last render actually drew.
  // The export reads it rather than filtering a second time, so the file a
  // visitor downloads is the list they are looking at by construction and not
  // by two implementations agreeing.
  let shown = [];
  const summaryCopy = initReleaseViewSummary(root, {
    shown: () => shown,
    provenance: () => [exampleReleaseIds, data.exampleDecisionIds],
    clipboard: options.clipboard ?? globalThis.navigator?.clipboard,
  });
  // The reasoning figure above the log (#2579). Mounted before the first render
  // so its copy control is live from the same moment its sentence is, and fed
  // from `releases` — the complete loaded log — on every render below rather than
  // from `shown`, which is what makes "the filters do not move this number" a
  // property of the wiring instead of a promise in the copy.
  const reasoningProof = initReleaseReasoningProof(root, {
    clipboard: options.clipboard ?? globalThis.navigator?.clipboard,
  });
  // The other half of that figure (#2630): the releases it is short BY, as a
  // worklist, and the control that reveals them. The reveal narrows the log
  // through the same update() every other filter goes through — it is a filter,
  // not a second renderer — so the rows, the count sentence and the export all
  // follow it without being told about it.
  const coverageGaps = initReleaseCoverageGaps(root, { onFilter: (reviewing) => {
    if (reviewing) {
      // The count covers the whole log; its action must expose that whole set.
      if (search) search.value = "";
      if (statusFilter) statusFilter.value = "all";
      if (decisionFilter) decisionFilter.value = ALL_DECISIONS_FILTER;
      for (const input of decisionStatusInputs) input.checked = input.value === "all";
      if (unacceptedFilter) unacceptedFilter.checked = false;
      filtersChanged();
    } else update();
  } });
  // A shared view (#3077). "Copy link to this view" carries search and filters,
  // never records, which stay in the sender's browser. So a link that opens on
  // filters nothing here matches says that, inside the no-match state the
  // region already announces, rather than reading as a broken page. Only the
  // filters the page loaded with count, and only until they first change.
  let sharedSearch = "";
  let sharedSteps = null;
  const showShared = (on) => {
    if (!on) {
      sharedSteps?.remove();
      return;
    }
    const link = (text, href) => {
      const node = ownerDocument.createElement("a");
      node.setAttribute("href", href);
      node.textContent = text;
      return node;
    };
    if (!sharedSteps) {
      sharedSteps = ownerDocument.createElement("p");
      sharedSteps.append("Ask the sender for their exported file, then ",
        link("import it on the Home page", "/index.html#import-title"), ". ",
        link("Request a Shiplog demonstration", "#site-footer-intent-demo"));
    }
    const [body, action] = [listStatus.querySelector("p"), listStatus.querySelector("button")];
    const sentence = "This link shares search and filters only. The sender’s releases are stored in the sender’s browser and are not included. Nothing in this browser matches them.";
    if (body.textContent !== sentence) body.textContent = sentence;
    if (action.textContent !== "Clear filters") action.textContent = "Clear filters";
    if (sharedSteps.parentNode !== listStatus) listStatus.insertBefore(sharedSteps, action);
  };
  const update = () => {
    // Whatever the list is showing, the figure is over the whole loaded log —
    // and over nothing at all when the log could not be read, because a log that
    // did not load has no releases to count.
    reasoningProof.update(unread ? [] : releases, decisions, exampleReleaseIds);
    // Written from the same array the figure counted, and with the decisions the
    // recorder may honestly offer to link — which is what decides whether an
    // unlinked release's next step is "link an existing decision" or "record one
    // first". A log that could not be read has no releases to be short of, so the
    // reveal and the worklist withdraw with the rows.
    const gapView = coverageGaps.update(unread ? [] : releases, decisions, {
      linkableDecisions: decisionsRead ? decisions.length : 0,
      reported: options.reportedUncovered,
      failed: unread || !decisionsRead,
    });
    const filters = {
      query: search?.value ?? "",
      status: statusFilter?.value ?? "all",
      decisionStatus: decisionStatusInputs.find((input) => input.checked)?.value ?? "all",
      decisionId: decisionFilter?.value ?? ALL_DECISIONS_FILTER,
      unaccepted: unacceptedFilter?.checked ? UNACCEPTED_ONLY : "all",
    };
    // A shared view can activate folded controls. Keep that visible without
    // opening the disclosure or moving focus on every filter change.
    const secondarySummary = root.querySelector("#release-secondary-summary");
    const activeSecondary = [filters.decisionStatus, filters.decisionId, filters.unaccepted]
      .filter((value) => value !== "all").length;
    if (secondarySummary) secondarySummary.textContent = "More filters and export"
      + (activeSecondary ? ` (${activeSecondary} active)` : "");
    const activeSummary = root.querySelector("#release-active-filters");
    if (activeSummary) {
      const labels = [];
      if (filters.decisionId !== "all") {
        const decision = decisions.find((item) => item.id === filters.decisionId);
        labels.push(`Linked decision: ${decision?.title ?? filters.decisionId}`);
      }
      if (filters.decisionStatus !== "all") {
        const input = decisionStatusInputs.find((item) => item.checked);
        const label = root.querySelector(`label[for="${input.id}"]`);
        labels.push(`Status of linked decisions: ${label.textContent}`);
      }
      if (filters.unaccepted !== "all") labels.push("Only releases with unaccepted linked decisions: On");
      activeSummary.textContent = labels.join(" · ");
      activeSummary.hidden = labels.length === 0;
    }
    if (unread || logState === "loading") {
      // Nothing is shown, so nothing is counted, exported or followed up.
      shown = [];
      summaryCopy.update();
      container.replaceChildren();
      container.setAttribute("aria-busy", String(logState === "loading"));
      announce(logState === "loading" ? "loading" : "error");
      showShared(false);
      if (count) count.textContent = "";
      if (followUpSlot) renderReleaseFollowUp(followUpSlot, null);
      return;
    }
    // The reveal narrows the array handed to the renderer rather than adding a
    // sixth filter value: the uncovered set is derived from the same resolution
    // the worklist rows are, so passing the list itself keeps the rows on screen
    // and the entries in the worklist the same releases by construction. The
    // other filters still apply on top of it, and the count sentence below is
    // still over the whole loaded log, so no two numbers can disagree.
    const uncoveredIds = new Set(coverageGaps.uncoveredIds());
    const listed = coverageGaps.uncoveredOnly() && gapView.actionable
      ? releases.filter((release) => uncoveredIds.has(release.id))
      : releases;
    logState = listed.length === 0 ? "empty" : "ready";
    shown = view.render({ releases: listed, decisions, exampleIds: exampleReleaseIds }, filters);
    const loadingAction = root.querySelector("#release-loading-action");
    if (loadingAction) loadingAction.hidden = true;
    if (releaseFilterSearch("", filters) !== sharedSearch) sharedSearch = "";
    showShared(Boolean(sharedSearch && listStatus) && releases.length > 0 && shown.length === 0);
    summaryCopy.update();
    // One count, from the same computation that rendered the rows, and one
    // follow-up derived from exactly those rows — so the callout can never
    // point at a release the active filter has hidden.
    if (count) count.textContent = releaseSummarySentence(shown.length, releases.length);
    if (followUpSlot) renderReleaseFollowUp(followUpSlot, releaseFollowUp(shown));
  };
  // Reads the selection above at press time, not a copy taken at boot, so the
  // file follows every filter change without a subscription to maintain.
  initReleaseExport(root, {
    shown: () => shown,
    exampleIds: exampleReleaseIds,
    now: options.now,
    download: options.download,
  });
  // Must be bound before bindReleaseFilterUrl: its click handler re-renders synchronously.
  root.querySelector("#release-clear-filters")?.addEventListener("click", () => coverageGaps.clearFilter());
  sharedSearch = releaseFilterSearch("", readReleaseFilters(locationRef?.search ?? "", knownDecisionIds));
  const filtersChanged = bindReleaseFilterUrl({
    root, search, statusFilter, decisionFilter, decisionStatusInputs, unacceptedFilter, knownDecisionIds,
    location: locationRef, history: historyRef,
    navigation: options.navigation ?? globalThis.window,
    clipboard: options.clipboard ?? globalThis.navigator?.clipboard, update,
  });

  // Read the log again, announcing the wait. Returns whether it loaded; a failed
  // read re-announces the error and leaves the panel, and its Retry, in place.
  // A log that is already on screen is not waiting, so a coverage retry that
  // re-reads it says nothing in the log's region unless the read fails (#2806).
  const reload = () => {
    if (unread) announce("loading");
    coverageGaps.setState("loading");
    const next = readLog();
    if (!next) {
      unread = true;
      logState = "error";
      update();
      coverageGaps.setState("error");
      return false;
    }
    unread = false;
    logState = next.releases.length ? "ready" : "empty";
    data = next;
    releases = next.releases;
    decisionsRead = decisionLogReadable();
    decisions = next.decisions;
    linkableDecisions = decisionsRead ? decisions : [];
    fillDecisionOptions(linkableDecisions);
    if (decisionsRead) recorder?.setDecisions(decisions);
    else recorder?.setFailed();
    exampleReleaseIds.clear();
    for (const id of next.exampleReleaseIds) exampleReleaseIds.add(id);
    update();
    return true;
  };

  root.querySelector("#coverage-gap-retry")?.addEventListener("click", () => {
    if (reload() && decisionsRead) {
      // This focus move belongs to the retry activation, never count completion.
      (root.querySelector("#coverage-gap-toggle")?.hidden === false
        ? root.querySelector("#coverage-gap-toggle")
        : root.querySelector("#coverage-gap-result"))?.focus?.();
    }
  });

  // The next step each state offers. Delegated to the status region rather than
  // bound to a button, because the button is relabelled from state to state; and
  // focus is moved off it before the state that offers it goes away. Resetting
  // returns focus to the search it just cleared, recording moves it to the first
  // field of the form it names. Retry stays under the reader's finger while the
  // log loads; a load that withdraws it lands on the log's heading, and a retry
  // that failed again says so and leaves focus where it is.
  //
  // The filters the retry re-reads come from the controls above the list, which
  // no state render can replace — the region below them holds the whole state
  // and the list holds nothing but rows — so a recovered log comes back narrowed
  // exactly the way the reader left it.
  listStatus?.addEventListener("click", (event) => {
    const action = event.target.closest?.("[data-action]");
    if (!action || action.hidden) return;
    if (action.dataset.action === "reset-filters") {
      const leave = sharedSearch ? filtersChanged.replace : filtersChanged;
      if (search) search.value = "";
      if (statusFilter) statusFilter.value = "all";
      if (decisionFilter) decisionFilter.value = ALL_DECISIONS_FILTER;
      for (const input of decisionStatusInputs) input.checked = input.value === "all";
      if (unacceptedFilter) unacceptedFilter.checked = false;
      coverageGaps.clearFilter();
      leave();
      search?.focus?.();
    } else if (action.dataset.action === "record-release") {
      root.querySelector("#release-version")?.focus?.();
    } else if (action.dataset.action === "retry") {
      if (logState === "loading") return;
      logState = "loading";
      update();
      // Yield a rendering opportunity before the synchronous local-storage read.
      // Keep the control mounted and focusable; aria-disabled blocks repeats.
      const schedule = options.scheduleLogReload ?? ((read) => {
        if (globalThis.requestAnimationFrame) {
          globalThis.requestAnimationFrame(() => setTimeout(read, 0));
        } else setTimeout(read, 0);
      });
      schedule(() => {
        // Only repair focus if this action still owns it. A visitor may have
        // continued to filters, navigation, or the form during the wait.
        const ownsFocus = (root.activeElement ?? root.ownerDocument?.activeElement) === action;
        if (reload() && action.hidden && ownsFocus) root.querySelector("#releases-title")?.focus?.();
      });
    }
  });

  // A successfully recorded release joins the composed list in memory rather
  // than through a re-read of storage. initReleaseRecorder calls this only
  // after persistence succeeds, so history never contains a phantom record.
  // On an unread log the save itself proved the log readable again, so the
  // list is read back instead of joined to a list it never loaded.
  // Read the decision log again, for the linked-decisions control only. The
  // panel states the wait in place — the same Retry node, relabelled, never
  // replaced — so the button the reader pressed is still under their focus when
  // the answer lands. A retry that failed again says so and leaves focus alone;
  // one that loaded hands the control back and lands focus on the first
  // decision it can now offer, which is what the press was for.
  let recorder = null;
  const retryDecisions = () => {
    recorder?.setRetrying();
    if (!decisionLogReadable()) {
      recorder?.setFailed();
      return;
    }
    decisionsRead = true;
    const next = loadReleaseData(storage, seed);
    data.exampleDecisionIds = next.exampleDecisionIds;
    decisions = next.decisions;
    linkableDecisions = decisions;
    fillDecisionOptions(decisions);
    recorder?.setDecisions(decisions);
    // The list resolves its rows against these decisions too, so it is redrawn
    // from the picture the retry just restored rather than left describing the
    // one that was missing them.
    update();
    (root.querySelector(".decision-picker-check") ?? root.querySelector(".decision-picker-empty-action"))?.focus?.();
  };

  recorder = initReleaseRecorder(root, storage, {
    decisions: () => linkableDecisions,
    decisionState: decisionsRead ? "loaded" : "failed",
    onRetryDecisions: retryDecisions,
    // The decision the Decisions page just saved arrives ticked (#2371). Any id
    // this log does not hold is dropped silently rather than reported.
    selected: decisionToLink(locationRef?.search, linkableDecisions),
    onRecorded: (release) => {
      if (unread) {
        reload();
        return;
      }
      releases = [release, ...releases];
      update();
      // The record is in storage by the time this runs, so the demo guide can
      // re-read the store and move. Announced through the shared channel rather
      // than by calling the guide back directly: the notification says "this
      // root's records changed", which is the fact, and every surface that
      // counts them re-reads for itself.
      recordsChanged(root);
    },
  });

  // The deployment status band, booted once from the same composed log the list
  // renders. It reads `/healthz` and nothing else, so it cannot delay or fail
  // the list: the promise is guarded end to end, and a boot that somehow still
  // threw leaves the authored waiting line — the same one the front door ships
  // — rather than a blank panel.
  //
  // Not re-run when a release is recorded. The band answers a question about the
  // running deployment against the real record of it, and neither of those
  // changes because a visitor wrote a record of their own.
  //
  // A check that could not complete offers its own Retry, which runs this probe
  // again and nothing else. The button stays put while the retry is in flight —
  // it is under the reader's focus — and only a check that answered withdraws
  // it, handing focus to the check's region rather than to the page's top.
  const deploymentRetry = root.querySelector("#deployment-retry");
  let deploymentChecking = false;
  const checkDeployment = () => {
    deploymentChecking = true;
    return initDeploymentStatus(root, {
      release: deployedRelease,
      buildStamp,
      readHealth: options.readHealth,
      now: options.now,
      clipboard: options.clipboard,
    }).catch(() => null).then((verdict) => {
      deploymentChecking = false;
      if (!verdict || !deploymentRetry) return verdict;
      const answered = verdict.state !== "unknown";
      if (answered && (root.activeElement ?? root.ownerDocument?.activeElement) === deploymentRetry) {
        root.querySelector("#deployment-status")?.focus?.();
      }
      deploymentRetry.hidden = answered;
      return verdict;
    });
  };
  deploymentRetry?.addEventListener("click", () => {
    if (!deploymentChecking) checkDeployment();
  });
  checkDeployment();
  initRepositoryProof(root, options.repositoryProof === undefined ? undefined :
    () => typeof options.repositoryProof === "function" ? options.repositoryProof() : options.repositoryProof);

  update();
  // The home page's coverage link (#2907) lands here with the uncovered list
  // revealed: the reveal's own press, so focus and the narrowed log follow it.
  if (locationRef?.hash === "#coverage-gap-worklist") root.querySelector("#coverage-gap-toggle")?.click?.();
  const focusId = new URLSearchParams(locationRef?.search ?? "").get("focus");
  if (focusId) focusRelease(container, focusId, { expand: true });
  const documentElement = root.documentElement ?? globalThis.document?.documentElement;
  if (documentElement) documentElement.dataset.shiplogReleases = "ready";
}

// Guarded so this module can be imported by a test (or another page) without
// booting against a document that is not the releases page.
if (typeof document !== "undefined" && document.querySelector("#release-list")) {
  initReleasesPage();
}
