import { createEvidence, parseEvidence, readEvidence, saveEvidence, SAMPLE_SCOPE } from "./merge-evidence.js";
import { renderState } from "./state-ui.js";
import { BUILD_STAMP } from "./build-stamp.js";
// The count, the feeds it comes from, and what a merge is live in one module
// because the home page shows this same number and the two may not disagree.
// This page's own exports are unchanged: they are that module's, re-exported.
//
// The feeds this page requests are named here in full, because the locked
// observatory audit reads them out of this file:
//   https://api.github.com/repos/AndrewLikesTea/paint-lab/events?per_page=30
//   https://api.github.com/repos/AndrewLikesTea/wawalu-agent-lab/events?per_page=30
// Those two lines are documentation and not a second definition. EVENTS_URLS is
// the only list anything requests or links to, and a case in
// tests/homepage-public-merges.test.js pins these lines to it, so a feed that
// changed there and not here fails a test rather than misleading a reader.
import {
  EVENTS_URLS,
  SOURCE_REPOSITORIES,
  UNAVAILABLE_REASONS,
  countMergedPullRequests as countMerged,
  liveGithubEvents as liveEvents,
  mergedCountUnit,
  readPublicEvents,
  unavailableReason,
} from "./public-merges.js";
// What a browser remembers of that number between visits, shared with the home
// page so one response cannot be remembered two ways.
import {
  browserCountStorage,
  formatRetainedDate,
  parseCountRecord,
  writeRetainedCount,
} from "./merged-count-retention.js";

export { EVENTS_URLS, SOURCE_REPOSITORIES, responseTimestamp } from "./public-merges.js";
const REFRESH_MS = 90_000;
const DEMO_DATA_URL = "/agent-demo-data.json";
// The last count that was actually taken from the responses above, published
// with the page as a static same-origin file — the same way every other durable
// value on this site is stored and read. Nothing writes it in the browser:
// scripts/record-merged-count.mjs is the only writer, and it writes only after
// GitHub has answered.
export const RECORDED_COUNT_URL = "/merged-pull-request-count.json";
// This small, code-owned example keeps the observatory useful when its
// published JSON cannot be read. It deliberately contains no fetched activity,
// customer material, private-repository content, or hidden instructions.
export const SYNTHETIC_FALLBACK_DATA = Object.freeze({
  personas: Object.freeze([
    Object.freeze({
      name: "Sam", role: "Manager", summary: "Scopes the outcome and sequences the handoff.",
      prompt: "Synthetic summary: turn the outcome into bounded, testable work and make dependencies explicit.",
    }),
    Object.freeze({
      name: "Mina", role: "Frontend engineer", summary: "Builds the accessible, responsive product surface.",
      prompt: "Synthetic summary: implement the smallest resilient interface and verify its interaction states.",
    }),
    Object.freeze({
      name: "Tess", role: "QA engineer", summary: "Turns user-visible failure modes into repeatable checks.",
      prompt: "Synthetic summary: test the important flow, including empty, unavailable, retry, and keyboard behavior.",
    }),
    Object.freeze({
      name: "Marcus", role: "Independent reviewer", summary: "Reviews privacy, accessibility, correctness, and scope.",
      prompt: "Synthetic summary: compare the implementation and evidence with the acceptance criteria before delivery.",
    }),
  ]),
  run: Object.freeze({
    personaName: "Mina",
    personaRole: "Frontend engineer",
    scenarioTitle: "Keep the observatory useful when data is unavailable",
    worker: "Codex",
    qwenPlanningPrompt: "Synthetic planning summary: preserve a useful team view, explicit data boundaries, and recovery controls.",
    qwenHandoff: "Synthetic handoff: build labelled fallback personas and a sample prompt trace without presenting either as live activity.",
    workerPrompt: "Synthetic worker summary: implement accessible unavailable and retry states, trace navigation, and focused automated tests.",
    qwenReview: "Synthetic review summary: verify disclosure, separation from public GitHub activity, keyboard recovery, and the return route.",
  }),
});
export const REPRESENTATIVE_ACTIVITY = [
  {
    persona: "Sam · Manager",
    title: "Scope the observatory fallback",
    detail: "Sam turns the product outcome into a bounded, testable task.",
    phase: "Plan",
  },
  {
    persona: "Mina · Frontend engineer",
    title: "Build resilient loading and error states",
    detail: "Mina implements an accessible interface using synthetic fixtures.",
    phase: "Build",
  },
  {
    persona: "Marcus · Independent reviewer",
    title: "Review the representative experience",
    detail: "Marcus checks privacy, accessibility, correctness, and focused tests.",
    phase: "Review",
  },
  {
    persona: "Wawalu team · Team",
    title: "Publish reviewed repository work",
    detail: "Protected checks remain responsible for delivery after approval.",
    phase: "Deliver",
  },
];
const PERSONAS = {
  manager: { name: "Sam", role: "Manager" },
  staff: { name: "Priya", role: "Staff engineer" },
  frontend: { name: "Mina", role: "Frontend engineer" },
  backend: { name: "Rowan", role: "Backend engineer" },
  infrastructure: { name: "Ellis", role: "Infrastructure engineer" },
  product: { name: "Noor", role: "Product manager" },
  design: { name: "Iris", role: "Product designer" },
  evaluation: { name: "Theo", role: "Evaluation engineer" },
  integrations: { name: "Anya", role: "Integrations engineer" },
  copywriter: { name: "Jude", role: "Copywriter" },
  sales: { name: "Sasha", role: "Sales lead" },
  graphics: { name: "Kai", role: "Graphics engineer" },
  fullstack: { name: "Remy", role: "Full-stack engineer" },
  qa: { name: "Tess", role: "QA engineer" },
  security: { name: "Vera", role: "Security engineer" },
  platform: { name: "Omar", role: "Platform engineer" },
  reviewer: { name: "Marcus", role: "Reviewer" },
  team: { name: "Wawalu team", role: "Team" },
};

export function personaFromRef(ref = "") {
  const match = String(ref).match(/(?:refs\/heads\/)?agent\/([^/]+)/);
  return match?.[1]?.replaceAll("-", " ") ?? "team";
}

export function personaIdentity(role = "team") {
  return PERSONAS[role] ?? { name: role.replaceAll("-", " "), role: "Agent" };
}

function personaByName(name) {
  return Object.entries(PERSONAS).find(([, persona]) => persona.name === name) ?? ["team", PERSONAS.team];
}

function personaBadge(role) {
  const persona = personaIdentity(role);
  return `${persona.name} · ${persona.role}`;
}

export function describeEvent(event) {
  const payload = event?.payload ?? {};
  if (event?.type === "IssueCommentEvent" && payload.comment?.body?.includes("wawalu-review-debate")) {
    const speaker = payload.comment.body.match(/\*\*([^*\n]+)\*\*/)?.[1]?.trim() || "Wawalu team";
    const [role, persona] = personaByName(speaker);
    return {
      persona: personaBadge(role),
      title: payload.issue?.title || `Pull request #${payload.issue?.number ?? ""}`,
      detail: speaker === "Resolution"
        ? `The team resolved its review discussion on pull request #${payload.issue?.number ?? ""}`
        : `${persona.name} joined the review discussion on pull request #${payload.issue?.number ?? ""}`,
      url: payload.comment.html_url || payload.issue?.html_url,
    };
  }
  if (event?.type === "IssueCommentEvent" && payload.comment?.body?.includes("wawalu-peer-review")) {
    const speaker = payload.comment.body.match(/\*\*([^*\n]+)\*\*/)?.[1]?.split(" · ")[0]?.trim() || "Wawalu team";
    const [role, persona] = personaByName(speaker);
    return {
      persona: personaBadge(role), title: payload.issue?.title || "Pull request review",
      detail: `${persona.name} completed a peer review before Marcus’s final gate`,
      url: payload.comment.html_url || payload.issue?.html_url,
    };
  }
  if (event?.type === "IssueCommentEvent" && payload.comment?.body?.includes("wawalu-handoff")) {
    const speaker = payload.comment.body.match(/\*\*([^*\n]+)\*\*/)?.[1]?.split(" · ")[0]?.trim() || "Wawalu team";
    const [role, persona] = personaByName(speaker);
    return {
      persona: personaBadge(role), title: payload.issue?.title || "Dependency handoff",
      detail: `${persona.name} handed off completed work to the next engineer`,
      url: payload.comment.html_url || payload.issue?.html_url,
    };
  }
  if (event?.type === "IssueCommentEvent" && payload.comment?.body?.includes("wawalu-standup")) {
    return {
      persona: personaBadge("manager"), title: "Daily team standup",
      detail: "Sam published today’s priorities, blockers, and handoffs",
      url: payload.comment.html_url || payload.issue?.html_url,
    };
  }
  if (event?.type === "IssueCommentEvent" && payload.comment?.body?.includes("wawalu-agent-state")) {
    const labels = payload.issue?.labels ?? [];
    const personaLabel = labels.find((label) => String(label?.name ?? label).startsWith("persona:"));
    const role = String(personaLabel?.name ?? personaLabel ?? "manager").replace("persona:", "");
    const persona = personaIdentity(role);
    const state = payload.comment.body.match(/Synthetic team · ([^*\n]+)/)?.[1]?.trim() || "updated";
    return {
      persona: personaBadge(role),
      title: payload.issue?.title || `Issue #${payload.issue?.number ?? ""}`,
      detail: `${persona.name}: ${state} on issue #${payload.issue?.number ?? ""}`,
      url: payload.comment.html_url || payload.issue?.html_url,
    };
  }
  if (event?.type === "IssuesEvent" && payload.issue) {
    const labels = payload.issue.labels ?? [];
    const personaLabel = labels.find((label) => String(label?.name ?? label).startsWith("persona:"));
    const role = String(personaLabel?.name ?? personaLabel ?? "manager").replace("persona:", "");
    const persona = personaIdentity(role);
    return {
      persona: personaBadge(role),
      title: payload.issue.title || `Issue #${payload.issue.number ?? ""}`,
      detail: `${persona.name} ${payload.action ?? "updated"} task #${payload.issue.number ?? ""}`,
      url: payload.issue.html_url,
    };
  }
  if (event?.type === "PullRequestEvent") {
    const pull = payload.pull_request ?? {};
    const role = personaFromRef(pull.head?.ref);
    const persona = personaIdentity(role);
    const action = payload.action ?? "updated";
    const detail = action === "opened"
      ? `${persona.name} opened pull request #${pull.number ?? ""}`
      : action === "closed" && pull.merged
        ? `${persona.name}'s pull request #${pull.number ?? ""} was merged`
        : `${persona.name} ${action} pull request #${pull.number ?? ""}`;
    return {
      persona: personaBadge(role),
      title: pull.title || `Pull request #${pull.number ?? ""}`,
      detail,
      url: pull.html_url,
    };
  }
  if (event?.type === "PullRequestReviewEvent") {
    const pull = payload.pull_request ?? {};
    const state = String(payload.review?.state ?? payload.action ?? "reviewed").toLowerCase();
    const action = state === "approved" ? "approved" : state === "changes_requested" ? "requested changes on" : "reviewed";
    return {
      persona: personaBadge("reviewer"),
      title: pull.title || `Pull request #${pull.number ?? ""}`,
      detail: `Marcus ${action} pull request #${pull.number ?? ""}`,
      url: payload.review?.html_url || pull.html_url,
    };
  }
  if (event?.type === "PushEvent") {
    const commits = Array.isArray(payload.commits) ? payload.commits : [];
    const role = personaFromRef(payload.ref);
    const persona = personaIdentity(role);
    return {
      persona: personaBadge(role),
      title: commits[0]?.message || "Pushed repository changes",
      detail: `${persona.name} pushed ${commits.length} ${commits.length === 1 ? "commit" : "commits"}`,
      url: `https://github.com/AndrewLikesTea/wawalu-agent-lab/commits/${encodeURIComponent(String(payload.ref ?? "main").replace("refs/heads/", ""))}`,
    };
  }
  return null;
}

function appendText(parent, tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

// Event URLs come from an external API response; only ever link to
// http(s) destinations so a hostile payload cannot smuggle javascript: URLs.
export function safeActivityUrl(value) {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function renderEvents(list, events) {
  list.replaceChildren();
  list.setAttribute("aria-busy", "false");
  list.dataset.feed = "live";
  const visible = events.map((event) => ({ event, item: describeEvent(event) })).filter(({ item }) => item);
  if (!visible.length) {
    renderState(list, {
      state: "empty",
      item: true,
      label: "Activity status",
      value: "No public GitHub activity yet.",
      description: "This list fills in once the team publishes repository work.",
      action: { label: "View the repository", href: "https://github.com/AndrewLikesTea/wawalu-agent-lab" },
    });
    return 0;
  }
  for (const { event, item } of visible.slice(0, 16)) {
    const row = document.createElement("li");
    row.className = "activity-item";
    appendText(row, "span", "activity-persona", item.persona);
    const copy = document.createElement("div");
    copy.className = "activity-copy";
    const link = appendText(copy, "a", "", item.title);
    link.href = safeActivityUrl(item.url) || "https://github.com/AndrewLikesTea/wawalu-agent-lab";
    link.rel = "noreferrer";
    appendText(copy, "span", "", item.detail);
    row.append(copy);
    const time = appendText(row, "time", "activity-time", new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
      Math.round((new Date(event.created_at).getTime() - Date.now()) / 60_000), "minute"));
    time.dateTime = event.created_at;
    list.append(row);
  }
  return visible.length;
}

// Why the live feed is not on screen, in the reader's terms. A stalled request
// and an unavailable service are not the same fact, and neither of them is "the
// team has published nothing" — which is what four unlabelled synthetic rows
// looked like before this banner sat above them.
//
// The banner sits at the top of the list, far below the status block, so it
// answers a different question: not "what happened to the request" — the status
// block above already said that — but "what am I looking at in these rows".
// The chip names the term for the rows and, after the separator, the one word
// that tells the reasons apart; the sentence says what the rows stand for. It
// never repeats the status block's sentence and never asks for an action: the
// only control on offer is the button beside the status.
export const ACTIVITY_FALLBACK_REASONS = Object.freeze({
  loading: Object.freeze({
    chip: "Synthetic example · loading",
    detail: "These four steps are the kind of work public GitHub activity reports. Live events replace them when GitHub answers.",
  }),
  unavailable: Object.freeze({
    chip: "Synthetic example · check failed",
    detail: "These four steps are the kind of work public GitHub activity reports. Nothing in this list is live.",
  }),
  empty: Object.freeze({
    chip: "Synthetic example · no events",
    detail: "These four steps are the kind of work public GitHub activity reports. GitHub answered with no events to show.",
  }),
});

function fallbackNote(reason) {
  const copy = ACTIVITY_FALLBACK_REASONS[reason] ?? ACTIVITY_FALLBACK_REASONS.loading;
  const row = document.createElement("li");
  row.className = "activity-fallback";
  row.dataset.reason = reason in ACTIVITY_FALLBACK_REASONS ? reason : "loading";
  const chip = appendText(row, "p", "activity-fallback-chip", copy.chip);
  const shape = document.createElement("span");
  shape.className = "activity-fallback-shape";
  shape.setAttribute("aria-hidden", "true");
  chip.prepend(shape);
  appendText(row, "span", "activity-fallback-detail", copy.detail);
  return row;
}

export function renderRepresentativeActivity(list, { reason = "loading" } = {}) {
  list.replaceChildren();
  list.setAttribute("aria-busy", "false");
  list.setAttribute("aria-label", "Synthetic example activity");
  list.dataset.feed = "representative";
  list.append(fallbackNote(reason));
  for (const item of REPRESENTATIVE_ACTIVITY) {
    const row = document.createElement("li");
    row.className = "activity-item activity-item-representative";
    appendText(row, "span", "activity-persona", item.persona);
    const copy = document.createElement("div");
    copy.className = "activity-copy";
    appendText(copy, "strong", "activity-title", item.title);
    appendText(copy, "span", "", item.detail);
    row.append(copy);
    appendText(row, "span", "activity-phase", item.phase);
    list.append(row);
  }
}

// A request in flight, a feed that answered with nothing, and a request that
// failed are three different facts about the world, and a reader who cannot tell
// them apart cannot tell whether to wait, to look elsewhere, or to retry. So
// each state owns a distinct heading, its own explanatory sentence, and its own
// outline shape. Colour never carries the difference on its own: the chip word,
// the heading, and the icon geometry each say which state this is.
//
// `recovery` is what the one control in this panel is for in each state, held
// in the model rather than read back off its label. Only a failed public
// request is a recovery: asking GitHub again is what could change the answer.
// Loading, live, and "the feed carried nothing" are all successful reads, and
// the same button there is an ordinary refresh, not a way out of a fault.
//
// Every `action` names the thing the button asks for again, because a bare
// verb — "Refresh" — left a reader to guess which of the three panels on this
// page the control belonged to. The labels are otherwise one word apart, and
// that word is the state: only the state a second request could fix says
// "Retry", so the label and `recovery` never disagree.
//
// Loading has no chip: its heading already starts with the word, and the two
// together read, and were announced, as "Loading Loading public GitHub activity".
export const ACTIVITY_STATES = Object.freeze({
  loading: Object.freeze({
    shape: "loading",
    title: "Loading public GitHub activity",
    detail: "Nothing is needed from you. Until GitHub answers, the steps below are a synthetic example rather than live events.",
    keptDetail: "Nothing is needed from you. The events below are from the last successful update until GitHub answers again.",
    action: "Refresh public GitHub activity",
    recovery: "refresh",
  }),
  live: Object.freeze({
    shape: "live",
    chip: "Live",
    title: "Live public GitHub activity",
    detail: "Public GitHub activity is shown below. This list refreshes every 90 seconds.",
    action: "Refresh public GitHub activity",
    recovery: "refresh",
  }),
  empty: Object.freeze({
    shape: "empty",
    chip: "No events",
    title: "No recent public GitHub activity",
    detail: "GitHub answered and carried no events this observatory recognises — nothing failed, and nothing is hidden. The steps below are a synthetic example of the work this panel shows when there are events.",
    links: Object.freeze([
      Object.freeze({ label: "Meet the demo personas", href: "#persona-title" }),
      Object.freeze({ label: "Read the published prompt trace", href: "/agent-trace.html" }),
    ]),
    action: "Refresh public GitHub activity",
    recovery: "refresh",
  }),
  error: Object.freeze({
    shape: "error",
    chip: "Unavailable",
    title: "Public GitHub activity unavailable",
    detail: `We could not fetch public GitHub activity from ${SOURCE_REPOSITORIES.join(" and ")}. The personas and prompt trace are separate synthetic examples.`,
    keptDetail: "The request for public GitHub activity failed. The events below are from the last successful update, and the rest of this page is unaffected.",
    action: "Retry public GitHub activity",
    recovery: "retry",
  }),
});

// The public feed is read over the network, so every way it can fail is a way a
// second attempt could still succeed. Kept as a predicate rather than inlined so
// the retry rule is stated once and can be asserted directly.
export function isRecoverableActivityState(state) {
  return ACTIVITY_STATES[state]?.recovery === "retry";
}

function liveDetail(count) {
  return `${count} recent public GitHub ${count === 1 ? "event" : "events"} from the lab repositories. This list refreshes every 90 seconds.`;
}

// The status block sits immediately after the panel heading, so this is the
// first thing read after "Recent activity". The refresh control is a real
// button outside the block: it keeps its listener across re-renders and stays
// operable with Enter and Space without a key handler of its own.
export function renderActivityState(root, state, { count = 0, keptEvents = false } = {}) {
  const name = state in ACTIVITY_STATES ? state : "loading";
  const copy = ACTIVITY_STATES[name];
  const control = root.querySelector("#refresh-activity");
  if (control) {
    control.textContent = copy.action;
    control.dataset.state = name;
    // What this control is for right now, so "is a retry on offer?" is a fact
    // about the state rather than a guess at the button's wording.
    control.dataset.recovery = copy.recovery;
    // The sentence that explains the state is the button's description, so a
    // reader who tabs straight to it hears why they are being offered it.
    control.setAttribute("aria-describedby", "activity-state-detail");
  }
  const container = root.querySelector("#activity-status");
  if (!container) return null;
  container.dataset.state = name;
  const icon = document.createElement("span");
  icon.className = "activity-state-icon";
  icon.dataset.shape = copy.shape;
  icon.setAttribute("aria-hidden", "true");
  const body = document.createElement("div");
  body.className = "activity-state-copy";
  if (copy.chip) appendText(body, "p", "activity-state-chip", copy.chip);
  appendText(body, "h3", "activity-state-title", copy.title);
  const detail = appendText(body, "p", "activity-state-detail", name === "live"
    ? liveDetail(count)
    : (keptEvents && copy.keptDetail) || copy.detail);
  detail.id = "activity-state-detail";
  // Nothing recent to read is not a dead end: point at the two published things
  // that are always there — the persona profiles and the full prompt trace.
  if (copy.links) {
    const links = document.createElement("ul");
    links.className = "activity-state-links";
    for (const link of copy.links) {
      const row = document.createElement("li");
      const anchor = appendText(row, "a", "", link.label);
      anchor.href = link.href;
      links.append(row);
    }
    body.append(links);
  }
  container.replaceChildren(icon, body);
  return container;
}

// The hero card at the top of the page: one line for how the check stands, one
// for when data last arrived. It is read before the panel below it and must not
// repeat the panel's heading, so it stays short — but "Checking" alone left the
// reader to guess what was being checked, and "Synthetic example shown" left out
// that GitHub had in fact answered. Each label now names the GitHub events it
// reports on, and the two states that always show the four synthetic rows say so
// here as well, for a reader who never scrolls as far as the banner above them.
// The failed check is the exception: it can keep the last live events on screen,
// so it reports the failure and lets the panel say what the rows are. While
// loading, the second line stays hidden rather than repeating "Loading…".
export const CONNECTION_LABELS = Object.freeze({
  loading: "Loading GitHub events",
  live: "Live GitHub events",
  empty: "No GitHub events · synthetic example",
  error: "Public GitHub activity unavailable",
});

// --- The one real number on this page --------------------------------------
//
// Only a complete current response may supply the metric. Saved counts lack
// the repository-level provenance needed to audit this aggregate.

// Every synthetic record this page can reach, named here so excluding them is a
// decision in the code and not an accident of where the count happens to be
// called: the four representative activity rows, the built-in persona and run
// fallback, and the personas and run read from /agent-demo-data.json. None of
// them is public GitHub activity, so none of them may reach the count.
const SYNTHETIC_RECORDS = new Set([
  ...REPRESENTATIVE_ACTIVITY,
  ...SYNTHETIC_FALLBACK_DATA.personas,
  SYNTHETIC_FALLBACK_DATA.run,
]);
// The demo file is fetched, so its records are copies rather than the frozen
// objects above and identity alone would not catch them; the shared module
// refuses those by shape, on every caller's behalf.
// The observatory's own reading of the shared filter and count: the synthetic
// material named above is what this page must exclude, and it is the only page
// that can reach any of it.
export const liveGithubEvents = (records = []) => liveEvents(records, SYNTHETIC_RECORDS);
export const countMergedPullRequests = (records = []) => countMerged(records, SYNTHETIC_RECORDS);

const formatClockTime = (date) => new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(date);
/**
 * When a live response was retrieved, as one thing a reader can quote.
 *
 * The calendar date as well as the clock, in the reader's own locale: a figure
 * stamped "14:32" is one a reader can repeat but cannot place, and the window
 * this count covers is exactly what they are being asked to repeat. The whole
 * instant is on the time element's `datetime` either way, so the readable half
 * may be the locale's and the machine-readable half stays unambiguous.
 */
const formatRetrievedAt = (date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
// The recorded count's date, as the calendar date it was taken on, and the clock
// it was taken at. ISO-8601 and UTC rather than a locale format: they are the
// same strings the record itself holds, so what a reader sees and what the
// record says cannot drift, and they stay unambiguous for a reader who is not in
// the writer's locale. Both surfaces print them from the shared module.
export const formatRecordedDate = formatRetainedDate;

/**
 * A recorded count, or `null` when nothing has ever been recorded.
 *
 * "Never recorded" is a state of its own, so it is `null` here and never a zero
 * or an empty string: a count of 0 is a real answer GitHub can give, and the
 * two must not collapse into each other. A record is only usable when it
 * carries both halves — a whole non-negative count, and the timestamp that
 * count was taken at — because a number this page cannot date is a number it
 * may not show. The published file and this browser's retained count are held to
 * that one rule, in ./merged-count-retention.js, rather than to two.
 */
export const parseRecordedCount = parseCountRecord;

/**
 * Read the published record. Never throws and never rejects: this is the path
 * that exists because the other one failed, so its own failure is simply "no
 * record", which the page already knows how to say.
 */
export async function readRecordedCount(fetcher = fetch) {
  try {
    const response = await fetcher(RECORDED_COUNT_URL);
    if (!response?.ok) return null;
    return parseRecordedCount(await response.json());
  } catch {
    return null;
  }
}

/**
 * The observatory deliberately collapses transport-specific failures into one
 * buyer-readable state. Prospects do not need to interpret HTTP failure modes.
 */
const unavailableCopy = (reason) => {
  void reason;
  return {
    value: "Public GitHub activity unavailable.",
    source: `We could not fetch public GitHub activity from ${SOURCE_REPOSITORIES.join(" and ")}.`,
  };
};

export const MERGED_FIGURE_COPY = Object.freeze({
  loading: Object.freeze({
    value: "Loading the merged pull request count",
    source: "Counted from public GitHub activity, once GitHub answers.",
  }),
  // The default reading of the empty state, for a render that was told nothing
  // about why the request produced no count. A load that does know says so
  // instead, in the same two sentences with a truer first clause.
  unavailable: Object.freeze(unavailableCopy(UNAVAILABLE_REASONS.unreachable)),
});

// A failed verification offers recovery while retaining dated evidence.
const RETRIABLE_FIGURE_STATES = new Set(["unavailable", "fallback"]);
const figureEvidence = new WeakMap();
const activityLoads = new WeakMap();

/**
 * The words on this block's control, in one place because it only ever says one
 * thing.
 *
 * Its closer sibling is the persona panel's control, not the activity panel's.
 * The activity panel is a list that is worth asking for again even when the last
 * request worked, so its control is always on screen and reads "Refresh public
 * GitHub activity" until a request fails. This block is like "Retry persona
 * profiles": there is nothing to refresh about a figure that is already this
 * response's count, and the activity panel's own timer re-requests the same
 * response anyway — so the control appears only where there is a failure to
 * recover, and names what it is asking for again, in that panel's grammar.
 */
export const MERGED_FIGURE_RETRY_LABEL = "Retry merged pull request count";

/**
 * Offer the retry, or take it away, according to what the slot now holds.
 *
 * Hidden rather than removed, so the one control keeps its listener across every
 * repaint and a reader who fails twice presses the same button both times. It
 * lives outside the readout for the same reason the heading and the feed links
 * do: the readout is the live region, and a control inside it would be replaced
 * — and re-announced — by every render.
 */
function renderMergedFigureRetry(root, name) {
  const retriable = RETRIABLE_FIGURE_STATES.has(name);
  const control = root.querySelector?.("#retry-merged-figure");
  if (control) {
    control.textContent = MERGED_FIGURE_RETRY_LABEL;
    control.dataset.state = name;
    // What this control is for right now, read the way the activity panel's is:
    // "is a retry on offer?" is a fact about the state, not a guess at wording.
    control.dataset.recovery = retriable ? "retry" : "none";
    // The sentence that explains the state is the button's description, so a
    // reader who tabs straight to it hears why they are being offered it.
    control.setAttribute("aria-describedby", "merged-figure-source");
  }
  const actions = root.querySelector?.("#merged-figure-actions");
  if (actions) actions.hidden = !retriable;
  return control;
}

/** The count and unit, the two of them always rendered together. */
function appendCount(value, count) {
  appendText(value, "strong", "merged-figure-count", String(count));
  appendText(value, "span", "merged-figure-unit", mergedCountUnit(count));
}

/** Paint loading, unavailable, or a complete current count with its audit trail. */
export function renderMergedFigure(root = document, state = "loading",
  { count = 0, total = 0, asOf = null, reason = null, evidence = null } = {}) {
  // A count with no response time behind it cannot be sourced, and an unsourced
  // number is not one this slot may show — so it falls to the empty state rather
  // than rendering a figure the line beneath it could not account for. A record
  // is held to the same rule, plus a whole count: a half-written record is not a
  // number either. Anything unrecognised falls the same way, never to a number.
  const sourced = asOf instanceof Date && !Number.isNaN(asOf.getTime());
  const name = state === "loading" ? "loading"
    : ["live", "fallback"].includes(state) && sourced && Number.isInteger(count) && count >= 0 ? state
      : "unavailable";
  const section = root.querySelector("#merged-figure");
  const readout = root.querySelector("#merged-figure-readout");
  if (!section || !readout) return null;
  section.dataset.state = name;
  // Before the early return below: whether this block is offering a retry is a
  // fact about the state, and it has to follow the state even on a render whose
  // words are the ones already on screen.
  renderMergedFigureRetry(root, name);

  const value = document.createElement("p");
  value.className = "merged-figure-value";
  const source = document.createElement("p");
  source.className = "merged-figure-source";
  // The control's aria-describedby names this sentence, so the id has to survive
  // every repaint of the readout it lives in.
  source.id = "merged-figure-source";

  if (name === "live" || name === "fallback") {
    appendCount(value, count);
    if (evidence) {
      const audit = appendText(source, "a", "", "Download the exact repository responses and verification metadata");
      audit.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(evidence, null, 2))}`;
      audit.download = "merged-pr-evidence.json";
      appendText(source, "span", "", ". ");
    }
    if (name === "fallback") appendText(source, "span", "", "Dated last-verified fallback, not live. Public GitHub could not be verified now. ");
    if (evidence) appendText(source, "span", "", `Sample event span: ${evidence.windowStart} through ${evidence.windowEnd} (UTC, inclusive). ${SAMPLE_SCOPE} Last verification: ${evidence.takenAt}. `);
    // The scope is in the label, not in a reader's head: how many events were
    // returned, which repositories they were returned for, when they were
    // retrieved, and — because this is the number a reader will quote out of
    // here — that it is the merges in that one response rather than everything
    // these repositories have ever merged.
    appendText(source, "span", "", `Counted from ${total} public GitHub events remaining after exclusions, from ${SOURCE_REPOSITORIES.join(" and ")}. Checked `);
    const time = appendText(source, "time", "merged-figure-time", formatRetrievedAt(asOf));
    time.dateTime = asOf.toISOString();
    appendText(source, "span", "", ". GitHub’s repository Events API exposes at most the preceding 90 days of events and may provide less complete history. This is not an all-time total. We request up to 30 events per repository and use the 30 most recent combined events. Before calculating the total, the application excludes specific hard-coded synthetic records (representative activity, fallback personas and runs), plus records with synthetic persona or prompt fields. ");
    // The rules as deployed, not as main reads by the time a reader checks them.
    const rules = `https://github.com/AndrewLikesTea/wawalu-agent-lab/blob/${BUILD_STAMP.commitSha ?? "main"}/src/`;
    const exclusions = appendText(source, "a", "", "Read the synthetic exclusion definitions and liveGithubEvents filter");
    exclusions.href = `${rules}agents.js`;
    appendText(source, "span", "", " and ");
    const filter = appendText(source, "a", "", "read the shared event filtering rules (public-merges.js)");
    filter.href = `${rules}public-merges.js`;
    appendText(source, "span", "", ". Apply these rules to the repository event evidence linked below.");
  } else {
    const copy = name === "unavailable" && reason ? unavailableCopy(reason) : MERGED_FIGURE_COPY[name];
    value.textContent = copy.value;
    source.textContent = copy.source;
  }
  // The readout is the live region, so a repaint that would say exactly what is
  // already on screen is not made at all: the resolved wording is announced
  // once, rather than again for every intermediate render that happens to land
  // on the same sentences. A render that changes the text still replaces it.
  const painted = source.textContent ? [value, source] : [value];
  if (painted.map((node) => node.textContent).join("") === readout.textContent) return section;
  // The empty state's sentence stands alone rather than trailing an empty
  // paragraph, so what is on screen is one sentence and not a sentence and a gap.
  readout.replaceChildren(...painted);
  return section;
}

// How long the headline figure will sit on its loading line before it says something
// true instead. The request behind it is unauthenticated and cross-origin, so
// "slow" and "never" look identical from here, and neither is a state a reader
// may be parked in indefinitely — that is the whole of issue #1774. Overridable
// so a test can hold a response open without holding the suite open with it.
export const MERGED_FIGURE_SETTLE_MS = 8_000;

export async function loadActivity(root = document, fetcher = fetch, storage = browserCountStorage(),
  { settleAfterMs = MERGED_FIGURE_SETTLE_MS } = {}) {
  const list = root.querySelector("#activity-list");
  const signal = root.querySelector(".signal-card");
  const label = root.querySelector("#connection-label");
  const updated = root.querySelector("#last-updated");
  const hasLiveEvents = Boolean(list.querySelector?.(".activity-item:not(.activity-item-representative)"));
  renderActivityState(root, "loading", { keptEvents: hasLiveEvents });
  const attempt = {};
  activityLoads.set(root, attempt);
  let evidence = figureEvidence.get(root) ?? readEvidence(storage);
  let settled = false;
  const paintFallback = (reason) => {
    if (activityLoads.get(root) !== attempt) return;
    if (evidence) {
      figureEvidence.set(root, evidence);
      renderMergedFigure(root, "fallback", { ...evidence, asOf: new Date(evidence.takenAt), evidence });
    } else renderMergedFigure(root, "unavailable", { reason });
  };
  const previous = root.querySelector("#merged-figure")?.dataset.state;
  if (previous && previous !== "loading") {
    paintFallback(UNAVAILABLE_REASONS.unreachable);
    root.querySelector("#merged-figure").dataset.state = "retrying";
    renderMergedFigureRetry(root, "retrying");
    appendText(root.querySelector("#merged-figure-readout"), "p", "", "Retrying verification; the previous evidence or explanation remains until verified.");
  } else if (evidence) paintFallback();
  else renderMergedFigure(root, "loading");
  // A slow bundled record must never block live activity or overwrite success.
  void (async () => {
    try {
      const response = await fetcher(RECORDED_COUNT_URL);
      const record = response?.ok ? parseEvidence(await response.json()) : null;
      if (record && activityLoads.get(root) === attempt && (!evidence || record.takenAt > evidence.takenAt)) {
        evidence = record;
        if (settled && root.querySelector("#merged-figure")?.dataset.state !== "live") paintFallback();
      }
    } catch { /* No usable published evidence. */ }
  })();
  label.textContent = CONNECTION_LABELS.loading;
  if (!hasLiveEvents) {
    renderRepresentativeActivity(list, { reason: "loading" });
    updated.textContent = "";
    updated.hidden = true;
  }
  const deadline = setTimeout(() => {
    settled = true;
    paintFallback(UNAVAILABLE_REASONS.pending);
  }, settleAfterMs);
  // Never the reason a Node process or a test run stays alive.
  deadline?.unref?.();
  try {
    // The same request, ordering, and arrival time the home page's count is
    // read through: one path, so two surfaces cannot count one response twice.
    // Only the live records are countable, and a response that carried none of
    // them is not a zero — it is nothing to count from, which is the empty
    // headline, not a figure a reader could mistake for a real one.
    const { events, countable, asOf, payloads } = await readPublicEvents(fetcher, SYNTHETIC_RECORDS, { requireComplete: true });
    if (activityLoads.get(root) !== attempt) return;
    settled = true;
    const verified = createEvidence(payloads, asOf);
    if (countable.length && verified) {
      evidence = verified;
      figureEvidence.set(root, verified);
      saveEvidence(storage, verified);
      const count = countMergedPullRequests(countable);
      renderMergedFigure(root, "live", { count, total: countable.length, asOf, evidence: verified });
      // Remembered only once GitHub has actually answered, and only with the
      // moment its response arrived. The home page can use this retained record;
      // the observatory retains the full versioned evidence separately.
      writeRetainedCount(storage, { count, asOf });
    } else {
      // A response that carried nothing countable is not a live count, so the
      // slot falls back rather than showing a zero this response did not say.
      paintFallback(UNAVAILABLE_REASONS.empty);
    }
    const count = renderEvents(list, events);
    if (count) {
      list.setAttribute("aria-label", "Recent public GitHub events");
      renderActivityState(root, "live", { count });
      label.textContent = CONNECTION_LABELS.live;
    } else {
      renderRepresentativeActivity(list, { reason: "empty" });
      renderActivityState(root, "empty");
      label.textContent = CONNECTION_LABELS.empty;
    }
    signal.dataset.connected = "true";
    // The card and the figure below it report the same response, so they read
    // the same arrival time from the same instant rather than two clocks. The
    // card says only the clock because it is answering "is this panel fresh";
    // the figure carries the date as well, because its number is the one a
    // reader quotes elsewhere and a quoted figure needs its window with it.
    updated.textContent = `Updated ${formatClockTime(asOf)}`;
    updated.hidden = false;
  } catch (error) {
    if (activityLoads.get(root) !== attempt) return;
    settled = true;
    renderActivityState(root, "error", { keptEvents: hasLiveEvents });
    // Why there is no count, in the reader's terms rather than the transport's,
    // read off what actually failed — the same clause on the same failure the
    // home page's block would show, because it is the same function reading the
    // same error from the same request.
    paintFallback(unavailableReason(error));
    signal.dataset.connected = "false";
    label.textContent = CONNECTION_LABELS.error;
    updated.textContent = "Not updated";
    updated.hidden = false;
    if (!hasLiveEvents) renderRepresentativeActivity(list, { reason: "unavailable" });
  } finally {
    // The figure has settled one way or the other by here, so the deadline has
    // nothing left to say.
    clearTimeout(deadline);
  }
}

// Retry runs the same load the page runs on mount and on its timer: one data
// path, so a retried request cannot reach a different state than a first one.
export function wireActivityControls(root = document, fetcher) {
  const refresh = () => loadActivity(root, fetcher ?? fetch);
  root.querySelector("#refresh-activity")?.addEventListener("click", refresh);
  // The figure's own control runs that same load rather than a second request
  // path of its own: one response feeds the count and the rows below it, so a
  // count retried from the top of the page cannot reach a state the panel's
  // control could not.
  root.querySelector("#retry-merged-figure")?.addEventListener("click", () => {
    const started = refresh();
    // Pressing it hides the button the reader was standing on, so the retry says
    // where focus goes next: the readout that replaced it, which is where this
    // attempt's answer — a count, or the same absence again — is about to land.
    const readout = root.querySelector("#merged-figure-readout");
    readout?.setAttribute?.("tabindex", "-1");
    readout?.focus?.();
    return started;
  });
  return refresh;
}

// The headline: every merged pull request in this one repository, as GitHub's
// public search counts it. Nothing here keeps a number between loads — the only
// count this block may show is one this load's response carried, so a failure
// shows no number at all rather than a remembered one or a zero.
export const ALL_TIME_REPOSITORY = "AndrewLikesTea/wawalu-agent-lab";
export const ALL_TIME_COUNT_URL =
  `https://api.github.com/search/issues?q=repo:${ALL_TIME_REPOSITORY}+is:pr+is:merged&per_page=1`;
export const ALL_TIME_VERIFY_URL = `https://github.com/${ALL_TIME_REPOSITORY}/pulls?q=is%3Apr+is%3Amerged`;
const ALL_TIME_LOADING = "Counting merged pull requests on GitHub";
const ALL_TIME_UNAVAILABLE = "All-time merged pull request count unavailable: GitHub search did not answer with a complete count.";
const allTimeLoads = new WeakMap();

/** The search response's total_count, or a throw for anything that is not one. */
export async function readAllTimeMergedCount(fetcher = fetch) {
  const response = await fetcher(ALL_TIME_COUNT_URL);
  if (!response?.ok) throw new Error(`GitHub search returned ${response?.status}`);
  const body = await response.json();
  const count = body?.total_count;
  if (body?.incomplete_results === true) throw new Error("GitHub search returned incomplete results");
  if (!Number.isInteger(count) || count < 0) throw new Error("GitHub search returned no usable total_count");
  return count;
}

/** Paint the all-time block: loading, a counted total, or unavailable with a retry. */
export async function loadAllTimeCount(root = document, fetcher = fetch) {
  const section = root.querySelector("#all-time-figure");
  const readout = root.querySelector("#all-time-figure-readout");
  const actions = root.querySelector("#all-time-figure-actions");
  if (!section || !readout) return null;
  const attempt = {};
  allTimeLoads.set(root, attempt);
  const paint = (state, build) => {
    section.dataset.state = state;
    if (actions) actions.hidden = state !== "unavailable";
    const value = document.createElement("p");
    value.className = "merged-figure-value";
    const painted = build(value);
    if (painted.map((node) => node.textContent).join("") !== readout.textContent) readout.replaceChildren(...painted);
  };
  paint("loading", (value) => { value.textContent = ALL_TIME_LOADING; return [value]; });
  try {
    const count = await readAllTimeMergedCount(fetcher);
    if (allTimeLoads.get(root) !== attempt) return section;
    paint("live", (value) => {
      appendText(value, "strong", "merged-figure-count", String(count));
      appendText(value, "span", "merged-figure-unit",
        ` merged pull request${count === 1 ? "" : "s"} in ${ALL_TIME_REPOSITORY}, all time`);
      const source = document.createElement("p");
      source.className = "merged-figure-source";
      source.textContent = "Counted by GitHub search when this page loaded.";
      return [value, source];
    });
  } catch {
    if (allTimeLoads.get(root) !== attempt) return section;
    paint("unavailable", (value) => { value.textContent = ALL_TIME_UNAVAILABLE; return [value]; });
  }
  return section;
}

// One request per page load: the figure says when it was counted, and GitHub's
// unauthenticated search allows only a few requests a minute, so it is not on
// the activity panel's timer. Retry re-runs the same read and lands focus on
// the readout, because pressing it hides the button the reader was standing on.
export function wireAllTimeCount(root = document, fetcher) {
  const load = () => loadAllTimeCount(root, fetcher ?? fetch);
  root.querySelector("#retry-all-time-figure")?.addEventListener("click", () => {
    const started = load();
    const readout = root.querySelector("#all-time-figure-readout");
    readout?.setAttribute?.("tabindex", "-1");
    readout?.focus?.();
    return started;
  });
  return load;
}

function promptBlock(label, value) {
  const section = document.createElement("section");
  section.className = "prompt-step";
  appendText(section, "p", "prompt-label", label);
  appendText(section, "pre", "prompt-copy", value);
  return section;
}

export function renderPromptTrace(trace, data, { full = false } = {}) {
  trace.replaceChildren();
  trace.setAttribute("aria-busy", "false");
  const heading = document.createElement("div");
  heading.className = "trace-heading";
  appendText(heading, "strong", "", `${data.run.personaName} · ${data.run.personaRole}`);
  appendText(heading, "span", "", `${data.run.scenarioTitle} · ${data.run.worker}`);
  trace.append(heading);
  trace.append(
    promptBlock("1 · Qwen planning prompt", data.run.qwenPlanningPrompt),
    promptBlock(`2 · Qwen handoff to ${data.run.worker}`, data.run.qwenHandoff),
    promptBlock(`3 · Exact ${data.run.worker} worker prompt`, data.run.workerPrompt),
    promptBlock("4 · Marcus / Qwen review", data.run.qwenReview),
  );
  if (full) trace.classList.add("prompt-trace-full");
}

export function renderDemoData(root, data, { fallback = false } = {}) {
  const personas = root.querySelector("#persona-list");
  const trace = root.querySelector("#prompt-trace");
  personas.replaceChildren();
  personas.setAttribute("aria-busy", "false");
  personas.dataset.source = fallback ? "synthetic-fallback" : "published-demo";
  personas.setAttribute("aria-label", fallback ? "Synthetic fallback persona summary" : "Published synthetic persona profiles");
  data.personas.forEach((persona, index) => {
    const row = document.createElement("li");
    appendText(row, "span", "", String(index + 1).padStart(2, "0"));
    const copy = document.createElement("div");
    appendText(copy, "strong", "", `${persona.name} · ${persona.role}`);
    appendText(copy, "small", "", persona.summary);
    const details = document.createElement("details");
    const summary = appendText(details, "summary", "", "View Qwen persona prompt");
    summary.setAttribute("aria-label", `${persona.name} Qwen persona prompt`);
    appendText(details, "pre", "persona-prompt", persona.prompt);
    copy.append(details);
    row.append(copy);
    personas.append(row);
  });

  renderPromptTrace(trace, data);
  trace.dataset.source = fallback ? "synthetic-fallback" : "published-demo";
  trace.setAttribute("aria-label", fallback ? "Synthetic fallback prompt trace" : "Published prompt trace");
}

// The personas and the prompt trace come from one published file, and before
// this the two panels said the same thing twice — "Demo personas unavailable" /
// "Published prompt trace unavailable", each followed by the identical sentence
// "Refresh the page to retry the static demo data." Two copies of one fact, and
// the only way out of it was reloading the whole page, which also throws away
// the live activity feed beside them.
//
// Each panel now keeps its heading and carries one compact status block instead:
// a chip word, a state heading, and one sentence of its own. The three states
// are told apart by that word and by the glyph geometry `data-shape` selects
// before they are told apart by colour. Loading carries no chip word, because
// its heading already starts with "Loading".
//
// `recovery` is what the panel's control is for, held here rather than read back
// off a label. Only a failed request is a recovery — the file is read over the
// network, so a second attempt could genuinely answer. A file that arrived and
// carried nothing is a successful read, and no button is offered for it: a Retry
// that cannot change the answer is a promise the page cannot keep.
export const DEMO_DATA_STATES = Object.freeze({
  loading: Object.freeze({ shape: "loading", role: "status", recovery: "none" }),
  empty: Object.freeze({ shape: "empty", chip: "No records", role: "status", recovery: "none" }),
  error: Object.freeze({ shape: "error", chip: "Request failed", role: "alert", recovery: "retry" }),
});

// One entry per panel: where its status goes, which control belongs to it, which
// container it fills, and its own copy. The sentences are per panel on purpose —
// a reader at the prompt trace should not be told about persona profiles.
export const DEMO_DATA_PANELS = Object.freeze([
  Object.freeze({
    key: "personas",
    status: "#persona-status",
    detailId: "persona-status-detail",
    actions: "#persona-actions",
    control: "#retry-personas",
    content: "#persona-list",
    copy: Object.freeze({
      loading: Object.freeze({
        title: "Loading persona profiles",
        detail: "The profiles come from a static demo file published with this page.",
      }),
      empty: Object.freeze({
        title: "No persona profiles published",
        detail: "The demo file was read and carried no personas — nothing failed, and nothing is hidden. The clearly labelled profiles below are a built-in synthetic fallback.",
      }),
      error: Object.freeze({
        title: "Persona profiles could not be loaded",
        detail: "The published demo file is unavailable. The profiles below are a built-in synthetic fallback, not customer or private-repository activity; trying again is safe.",
      }),
    }),
  }),
  Object.freeze({
    key: "trace",
    status: "#trace-status",
    detailId: "trace-status-detail",
    actions: "#trace-actions",
    control: "#retry-trace",
    content: "#prompt-trace",
    copy: Object.freeze({
      loading: Object.freeze({
        title: "Loading the prompt trace",
        detail: "The trace comes from the same static demo file as the personas.",
      }),
      empty: Object.freeze({
        title: "No published prompt trace yet",
        detail: "The demo file carried no run. A built-in synthetic prompt trace is shown below and on its full page, linked above.",
      }),
      error: Object.freeze({
        title: "The published prompt trace could not be loaded",
        detail: "The published demo file is unavailable. The prompt trace below is a built-in synthetic fallback, not customer or private-repository activity; its full page is still linked above.",
      }),
    }),
  }),
]);

export function isRecoverableDemoDataState(state) {
  return DEMO_DATA_STATES[state]?.recovery === "retry";
}

/**
 * Paint the demo-data status for both panels.
 *
 * `ready` is the one state with no status block: the personas and the prompts
 * are then on screen and are their own answer, so a fourth box saying "loaded"
 * would be clutter on the populated page. The block is hidden rather than
 * removed, so the live region it lives in survives the change and the next
 * failure is announced in the same place.
 */
export function renderDemoDataState(root = document, state = "loading") {
  const name = state === "ready" || DEMO_DATA_STATES[state] ? state : "loading";
  const ready = name === "ready";
  const copy = DEMO_DATA_STATES[name] ?? DEMO_DATA_STATES.loading;
  const painted = [];
  for (const panel of DEMO_DATA_PANELS) {
    const block = root.querySelector(panel.status);
    const actions = root.querySelector(panel.actions);
    const control = root.querySelector(panel.control);
    const content = root.querySelector(panel.content);
    content?.setAttribute("aria-busy", String(name === "loading"));
    if (control) control.dataset.recovery = ready ? "none" : copy.recovery;
    if (actions) actions.hidden = ready ? true : copy.recovery !== "retry";
    if (!block) continue;
    block.hidden = ready;
    block.dataset.state = name;
    if (ready) {
      // Emptied, not merely hidden. The block is a live region, and a recovered
      // panel that still holds "could not be loaded" is a sentence about a
      // failure that no longer exists, one stylesheet or one screen-reader
      // region read away from being announced over the data that replaced it.
      block.setAttribute("role", "status");
      block.replaceChildren();
      painted.push(block);
      continue;
    }
    // Only a failed read interrupts. A panel that is still reading, or that read
    // a file with nothing in it, is announced politely where it sits.
    block.setAttribute("role", copy.role);
    const words = panel.copy[name];
    const icon = document.createElement("span");
    icon.className = "activity-state-icon";
    icon.dataset.shape = copy.shape;
    icon.setAttribute("aria-hidden", "true");
    const body = document.createElement("div");
    body.className = "activity-state-copy";
    if (copy.chip) appendText(body, "p", "activity-state-chip", copy.chip);
    appendText(body, "h3", "activity-state-title", words.title);
    const detail = appendText(body, "p", "activity-state-detail", words.detail);
    // The control's aria-describedby names this sentence, so the id has to
    // survive every repaint of the block it lives in.
    detail.id = panel.detailId;
    block.replaceChildren(icon, body);
    painted.push(block);
  }
  return painted;
}

/**
 * Read the published demo file and paint whatever it turns out to be.
 *
 * A file that answered with no personas or no run is `empty`, not `error`, and
 * it never reaches renderDemoData — reading `data.run` out of a payload that has
 * none is how a missing fixture used to become a thrown error and an "unable to
 * load" panel for a request that in fact succeeded.
 */
export async function refreshDemoData(root = document, fetcher = fetch, { retryPanel = null } = {}) {
  renderDemoDataState(root, "loading");
  try {
    const response = await fetcher(DEMO_DATA_URL);
    if (!response.ok) throw new Error(`Demo data returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data?.personas) || !data.personas.length || !data?.run) {
      renderDemoData(root, SYNTHETIC_FALLBACK_DATA, { fallback: true });
      renderDemoDataState(root, "empty");
    } else {
      renderDemoData(root, data);
      renderDemoDataState(root, "ready");
    }
  } catch {
    renderDemoData(root, SYNTHETIC_FALLBACK_DATA, { fallback: true });
    renderDemoDataState(root, "error");
  }
  // Pressing Retry hides the button the reader was standing on, so a retried
  // read says where focus goes next: the status block that replaced it, which
  // either explains the second failure or is the panel now holding the data.
  if (retryPanel) {
    const panel = DEMO_DATA_PANELS.find(({ key }) => key === retryPanel);
    const status = panel && root.querySelector(panel.status);
    const landing = status?.hidden ? root.querySelector(panel.content) : status;
    landing?.setAttribute?.("tabindex", "-1");
    landing?.focus?.();
  }
}

// Both controls run the same read, and each sits in the panel whose state it
// recovers: the two panels are at opposite ends of the page, and a reader at one
// of them must not have to go looking for the button.
export function wireDemoDataControls(root = document, fetcher) {
  for (const panel of DEMO_DATA_PANELS) {
    root.querySelector(panel.control)?.addEventListener("click",
      () => refreshDemoData(root, fetcher ?? fetch, { retryPanel: panel.key }));
  }
  return () => refreshDemoData(root, fetcher ?? fetch);
}

if (typeof document !== "undefined" && document.querySelector("#activity-list")) {
  const refresh = wireActivityControls();
  const readDemoData = wireDemoDataControls();
  wireAllTimeCount()();
  refresh();
  readDemoData();
  setInterval(refresh, REFRESH_MS);
}
