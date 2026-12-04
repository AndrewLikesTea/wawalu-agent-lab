// Lightweight enough for the bootstrap failure path, without the page graph.
export const REPOSITORY_PROOF_CHECKING = "Checking repository record";
export const REPOSITORY_PROOF_FAILED = "Error: The repository record could not be confirmed. Try again.";
export const REPOSITORY_PROOF_LOADED = "Verified: one decision from the Shiplog repository and the recorded build that contains it.";

export function setRepositoryProofState(root, state) {
  const section = root.querySelector("#repository-proof");
  if (!section) return;
  const retry = root.querySelector("#repository-proof-retry");
  const title = root.querySelector("#repository-proof-title");
  section.dataset.state = state;
  if (state !== "verified") root.querySelector("#repository-proof-record").replaceChildren();
  root.querySelector("#repository-proof-status").textContent = {
    checking: REPOSITORY_PROOF_CHECKING, verified: REPOSITORY_PROOF_LOADED, failed: REPOSITORY_PROOF_FAILED,
  }[state];
  // Keep the retry in place during checking so keyboard focus is not lost.
  if (state === "verified" && root.activeElement === retry) title.focus();
  if (state !== "checking") retry.hidden = state !== "failed";
  retry.setAttribute("aria-disabled", String(state === "checking"));
}
