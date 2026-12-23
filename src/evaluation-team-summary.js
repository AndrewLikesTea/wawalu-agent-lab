// A SUMMARY A BUYER CAN FORWARD BEFORE TRYING THE DEMO (#3256).
// The text is authored in index.html, so it is on screen before any script and
// without any demo step. This module only adds the copy button, and the copy is
// read from those same nodes, so the clipboard cannot say something the page
// does not. The clipboard handling mirrors "Copy demo evidence": the button is
// drawn here because without this script there is nothing to copy with.

export const TEAM_SUMMARY_IDS = Object.freeze({
  text: "evaluation-team-summary-text",
  actions: "evaluation-team-summary-actions",
  copy: "evaluation-team-summary-copy",
  status: "evaluation-team-summary-status",
});

export const TEAM_SUMMARY_COPY_LABEL = "Copy summary";
export const TEAM_SUMMARY_MESSAGES = Object.freeze({
  copying: "Copying the evaluation summary…",
  copied: "Summary copied.",
  unavailable: "This browser does not allow copying from this page. Select the summary above and copy it by hand.",
  failed: "Could not copy the evaluation summary. Select the summary above and copy it by hand.",
});

const clean = (node) => (node.textContent ?? "").replace(/\s+/g, " ").trim();

/** Each listed destination as "label: absolute URL", resolved against this page (#3368). */
function linkLines(root, doc) {
  const loc = [doc.location, globalThis.location, globalThis.window?.location].find((l) => l?.origin) ?? {};
  const base = `${loc.origin ?? ""}${loc.pathname || "/"}`;
  const anchors = Array.from(root.querySelectorAll("li"), (li) => li.querySelector("a")).filter(Boolean);
  return anchors.map((a) => {
    let url = a.getAttribute("href") ?? "";
    try { url = new URL(url, base).href; } catch { /* keep the authored href */ }
    return `${clean(a)}: ${url}`;
  });
}

/** The copied plain text: the visible summary's heading, paragraphs and links, in order. */
export function teamSummaryText(doc = globalThis.document) {
  const root = doc?.getElementById(TEAM_SUMMARY_IDS.text);
  if (!root) return "";
  const blocks = Array.from(root.querySelectorAll("h3, p"), clean).filter(Boolean);
  const links = linkLines(root, doc);
  return [...blocks, ...(links.length ? [links.join("\n")] : [])].join("\n\n");
}

/** Resolve the message the status line should carry after one copy attempt. */
export async function copyTeamSummary(text, clipboard, secure = true) {
  if (!text) return TEAM_SUMMARY_MESSAGES.failed;
  if (!secure || typeof clipboard?.writeText !== "function") return TEAM_SUMMARY_MESSAGES.unavailable;
  try {
    await clipboard.writeText(text);
    return TEAM_SUMMARY_MESSAGES.copied;
  } catch {
    return TEAM_SUMMARY_MESSAGES.failed;
  }
}

export function bindTeamSummary(doc = globalThis.document, {
  clipboard = () => globalThis.navigator?.clipboard,
  secure = () => globalThis.isSecureContext !== false,
} = {}) {
  const actions = doc?.getElementById(TEAM_SUMMARY_IDS.actions);
  if (!actions || doc.getElementById(TEAM_SUMMARY_IDS.copy)) return null;
  const button = doc.createElement("button");
  button.type = "button";
  // Attributes, not properties: the test harness reflects none of them.
  button.setAttribute("id", TEAM_SUMMARY_IDS.copy);
  button.setAttribute("class", "share-button");
  button.setAttribute("aria-describedby", TEAM_SUMMARY_IDS.status);
  button.textContent = TEAM_SUMMARY_COPY_LABEL;
  // The polite status is drawn with the button, before any press, so the
  // first message lands in a live region that already exists.
  const status = doc.createElement("span");
  status.setAttribute("id", TEAM_SUMMARY_IDS.status);
  status.setAttribute("class", "share-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  actions.replaceChildren(button, status);

  // Only the newest press may speak, so a slow first copy cannot report
  // success after a refused second one.
  let press = 0;
  button.addEventListener("click", async () => {
    const current = ++press;
    status.textContent = TEAM_SUMMARY_MESSAGES.copying;
    let message;
    try {
      message = await copyTeamSummary(teamSummaryText(doc), clipboard(), secure());
    } catch {
      message = TEAM_SUMMARY_MESSAGES.failed;
    }
    if (current === press) status.textContent = message;
  });
  return button;
}

if (typeof document !== "undefined") bindTeamSummary();
