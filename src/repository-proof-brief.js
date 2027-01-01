import { REPOSITORY_DECISIONS } from "./seed-records.js";

// The same canonical record cited by docs/repository-proof.md and both pages.
const decision = REPOSITORY_DECISIONS.find(({ id }) => id === "shiplog-pr-2547");
export const REPOSITORY_PROOF_BRIEF = [
  `Decision: ${decision.title}.`,
  `Why: ${decision.context}`,
  `Public source: https://github.com/AndrewLikesTea/wawalu-agent-lab/pull/${decision.repository.pullRequest}`,
  "Limitation: This is Shiplog's repository record—not a customer result, testimonial, benchmark, or claim about the currently deployed build.",
].join("\n\n");

export function initRepositoryProofBrief(root, options = {}) {
  const host = root.querySelector("#repository-proof-brief");
  if (!host || host.dataset.initialized) return;
  host.dataset.initialized = "true";
  const doc = host.ownerDocument;
  // Releases uses a reader-facing caption for this historical decision.
  // Keep its copied text and denied-clipboard fallback aligned with the card.
  const caption = root.querySelector("#repository-proof-record")?.querySelector("dd")?.textContent;
  const brief = caption ? REPOSITORY_PROOF_BRIEF.replace(decision.title, () => caption) : REPOSITORY_PROOF_BRIEF;
  const button = doc.createElement("button");
  button.id = "repository-proof-brief-copy";
  button.type = "button";
  button.className = "secondary-button";
  button.textContent = "Copy proof brief";
  const status = doc.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  const fallback = doc.createElement("div");
  fallback.hidden = true;
  const label = doc.createElement("label");
  label.setAttribute("for", "repository-proof-brief-text");
  label.textContent = "Proof brief for manual copying";
  const instructions = doc.createElement("p");
  instructions.id = "repository-proof-brief-instructions";
  instructions.textContent = "Select the complete text below and copy it using your device’s copy command (Ctrl+C or Command+C on a keyboard). You can also try Copy proof brief again.";
  const text = doc.createElement("textarea");
  text.id = "repository-proof-brief-text";
  text.setAttribute("readonly", "");
  text.setAttribute("aria-describedby", instructions.id);
  text.value = brief;
  text.rows = 12;
  fallback.append(label, instructions, text);
  host.append(button, status, fallback);
  let copying = false;
  button.addEventListener("click", async () => {
    if (copying) return;
    copying = true;
    button.setAttribute("aria-disabled", "true");
    status.textContent = "Copying proof brief…";
    try {
      // Resolve browser APIs only upon activation, including potentially denied getters.
      const clipboard = options.clipboard === undefined ? globalThis.navigator?.clipboard : options.clipboard;
      if (typeof clipboard?.writeText !== "function") throw new Error("Clipboard unavailable");
      await clipboard.writeText(brief);
      status.textContent = "Proof brief copied. You can paste it into your message.";
      // Keep an already revealed fallback in place, including any keyboard focus.
    } catch {
      fallback.hidden = false;
      status.textContent = "Could not copy the proof brief. Select and copy the complete text below.";
    } finally {
      copying = false;
      button.setAttribute("aria-disabled", "false");
    }
  });
}
