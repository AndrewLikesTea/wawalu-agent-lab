import { PILOT_SCORECARD_CRITERIA } from "./shiplog-pilot-scorecard.js";
import { copyText } from "./share-link.js";

export const PILOT_RESULTS_KEY = "shiplog.pilot-results.v1";
export const RESULTS_DISCLOSURE = "Evaluator-provided pilot evidence, authored by the buyer. These entries are not Shiplog claims or endorsements. Data remains browser-local; it is not sent to Shiplog. Copying places this text on your clipboard for you to share. This evidence is separate from Shiplog’s repository-backed product-development proof, which documents work on Shiplog, not customer pilot outcomes.";
const blank = () => PILOT_SCORECARD_CRITERIA.map(() => ({ observation: "", basis: "" }));
const meaningful = (text) => /\S/u.test(text);

export function buildPilotResultsText(entries) {
  const rows = entries.flatMap((entry, i) => meaningful(entry.observation)
    ? [`${PILOT_SCORECARD_CRITERIA[i][0]}\nObservation: ${entry.observation.trim()}\nSample-size or timing basis: ${entry.basis.trim() || "Not provided by evaluator."}`] : []);
  return rows.length ? ["Buyer-authored pilot summary", RESULTS_DISCLOSURE, ...rows].join("\n\n") : "";
}

export function bindPilotResults(doc = globalThis.document, options = {}) {
  const get = (id) => doc.getElementById(id);
  const fields = get("pilot-results-fields");
  if (!fields) return false;
  const status = get("pilot-results-status");
  const summary = get("pilot-results-summary");
  const output = get("pilot-results-text");
  const copy = get("copy-pilot-results");
  const fallback = get("pilot-results-fallback");
  const manual = get("pilot-results-manual");
  let entries = blank();
  let storage;
  let revision = 0;
  let pending = false;
  try {
    storage = options.storage === undefined ? globalThis.localStorage : options.storage;
    if (!storage) throw new Error("Unavailable");
    const raw = storage.getItem(PILOT_RESULTS_KEY);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (saved?.version !== 1 || !Array.isArray(saved.entries) || saved.entries.length !== entries.length
        || !saved.entries.every((entry) => entry && [entry.observation, entry.basis].every((value) => typeof value === "string" && value.length <= 4000))) {
        throw new Error("Invalid saved results");
      }
      entries = saved.entries.map(({ observation, basis }) => ({ observation, basis }));
      status.textContent = "Pilot entries restored from this browser.";
    }
  } catch {
    status.textContent = "Saved pilot results could not be read. Fields start blank. New edits will attempt to save locally; clear removes the saved pilot results if storage permits.";
  }
  const controls = [];
  const bases = ["Timed tasks and timing method", "Counts and sample sizes", "Handoffs or questions counted and observation period", "Requirements checked and review period"];
  function render() {
    const text = buildPilotResultsText(entries);
    output.textContent = text;
    summary.hidden = !text;
    copy.disabled = !text;
    fallback.hidden = true;
    manual.value = "";
  }
  entries.forEach((entry, i) => {
    const group = doc.createElement("fieldset");
    const legend = doc.createElement("legend");
    legend.textContent = PILOT_SCORECARD_CRITERIA[i][0];
    group.append(legend);
    for (const key of ["observation", "basis"]) {
      const label = doc.createElement("label");
      const input = doc.createElement("textarea");
      const id = `pilot-result-${i}-${key}`;
      label.setAttribute("for", id);
      label.textContent = key === "observation" ? "Your observation" : `Sample-size or timing basis — ${bases[i]}`;
      input.setAttribute("id", id);
      input.setAttribute("rows", key === "observation" ? "3" : "2");
      input.setAttribute("maxlength", "4000");
      input.value = entry[key];
      input.addEventListener("input", () => {
        entries[i][key] = input.value;
        revision += 1;
        render();
        try {
          if (!storage) throw new Error("Unavailable");
          storage.setItem(PILOT_RESULTS_KEY, JSON.stringify({ version: 1, entries }));
          status.textContent = "Pilot entries saved in this browser. Reload restores them.";
        } catch {
          status.textContent = "Pilot entries could not be saved. Current edits are only on this page and may be lost on reload; older saved entries may return. Copy your summary before leaving.";
        }
      });
      controls.push(input);
      group.append(label, input);
    }
    fields.append(group);
  });
  get("clear-pilot-results").addEventListener("click", () => {
    entries = blank();
    controls.forEach((input) => { input.value = ""; });
    revision += 1;
    render();
    try {
      if (!storage) throw new Error("Unavailable");
      storage.removeItem(PILOT_RESULTS_KEY);
      status.textContent = "Pilot results cleared from this page and browser storage. Reload will start blank. Previously copied text is not erased.";
    } catch {
      status.textContent = "Fields and summary cleared on this page, but browser storage could not be cleared. Previously saved entries may return on reload. Previously copied text is not erased.";
    }
  });
  copy.addEventListener("click", async () => {
    const text = buildPilotResultsText(entries);
    if (!text || pending) return;
    const started = revision;
    pending = true;
    copy.setAttribute("aria-disabled", "true");
    status.textContent = "Copying pilot summary…";
    let copied = false;
    try { copied = await copyText(options.clipboard === undefined ? globalThis.navigator?.clipboard : options.clipboard, text); } catch { /* Access itself may be denied. */ }
    pending = false;
    copy.removeAttribute("aria-disabled");
    if (started !== revision) {
      status.textContent += copied ? " The earlier summary was copied; subsequent edits or clearing do not change your clipboard." : " The earlier copy attempt failed.";
      return;
    }
    status.textContent = copied ? "Pilot summary copied. Only share it when you choose." : "Could not copy. Select the summary in the manual copying box and use your device’s copy command.";
    fallback.hidden = copied;
    if (copied) manual.value = "";
    if (!copied) {
      fallback.hidden = false;
      manual.value = text;
      manual.focus();
      manual.select?.();
    }
  });
  get("pilot-results-controls").hidden = false;
  get("pilot-results-unavailable").hidden = true;
  render();
  return true;
}

if (typeof document !== "undefined") bindPilotResults();
