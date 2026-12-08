// Lightweight enough for the bootstrap failure path, without the page graph.
export const REPOSITORY_PROOF_CHECKING = "Repository verification pending: checking the bundled record against the recorded build. The running build has not been verified.";
export const REPOSITORY_PROOF_FAILED = "Repository verification failed or unavailable: the repository record could not be confirmed. The running build has not been verified. Try again.";
export const REPOSITORY_PROOF_LOADED = "Verified: the bundled repository decision matches the recorded build. This does not verify GitHub availability or the running build.";

export function setRepositoryProofState(root, state) {
  const section = root.querySelector("#repository-proof");
  if (!section) return;
  const retry = root.querySelector("#repository-proof-retry");
  const title = root.querySelector("#repository-proof-title");
  section.dataset.state = state;
  const status = root.querySelector("#repository-proof-status");
  const message = {
    checking: REPOSITORY_PROOF_CHECKING, verified: REPOSITORY_PROOF_LOADED, failed: REPOSITORY_PROOF_FAILED,
  }[state];
  if (status.textContent !== message) status.textContent = message;
  // Keep the retry in place during checking so keyboard focus is not lost.
  if (state === "verified" && root.activeElement === retry) title.focus();
  retry.hidden = state === "verified";
  retry.setAttribute("aria-disabled", String(state === "checking"));
}
