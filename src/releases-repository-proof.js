import { setRepositoryProofState } from "./repository-proof-state.js";
export { REPOSITORY_PROOF_FAILED, REPOSITORY_PROOF_LOADED } from "./repository-proof-state.js";
// One real Shiplog decision and the recorded build that contains it, beside the
// Releases page's invented decision-to-release story (#2908).
//
// Not a second fetcher: the pairing is the home page's repositoryReleasePair
// (app.js), run over the same canonical REPOSITORY_DECISIONS and over the
// historical build stamp the home page's "Last verified" block transcribes
// (docs/repository-proof.md). That stamp is public and immutable at
// LAST_VERIFIED_STAMP_COMMIT, so every value shown here can be checked there.
import { repositoryReleasePair } from "./app.js";
import { REPOSITORY_DECISIONS } from "./seed-records.js";

export const LAST_VERIFIED_STAMP_COMMIT = "a1dc0a2dd45b24f8c114dfabed2a31f095f75557";
export const LAST_VERIFIED_BUILD = Object.freeze({
  schemaVersion: 1,
  commitSha: "28b2398ff49c1026182305c85b8a2ed715069ab6",
  commitSubject: "Agent: Mina — Attribute the homepage history count and rows to example data or the visitor's own records (#2547)",
  builtAt: "2026-09-25T09:08:40.330Z",
});

export const REPOSITORY_PROOF_NOT_LIVE = "This describes a recorded build, not the deployment running now.";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const utcDay = (iso) => {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};
export const LAST_VERIFIED_ON = utcDay(LAST_VERIFIED_BUILD.builtAt);
export function repositoryProofPair(decisions = REPOSITORY_DECISIONS, stamp = LAST_VERIFIED_BUILD) {
  try {
    return repositoryReleasePair(decisions, stamp);
  } catch {
    return null;
  }
}

// The authored evidence is independent of this bundled-record consistency check.
// Never replace it (or its focused source links) when verification settles.
export function renderRepositoryProof(root, pair = repositoryProofPair()) {
  const expected = repositoryProofPair();
  const matches = pair && expected
    && pair.decision.title === expected.decision.title
    && pair.pullNumber === expected.pullNumber
    && pair.release.commitSha === expected.release.commitSha
    && pair.release.createdAt === expected.release.createdAt;
  setRepositoryProofState(root, matches ? "verified" : "failed");
}

// The initial pair is synchronous; retry yields to the event loop before repeating it.
export function initRepositoryProof(root, readPair = repositoryProofPair) {
  const retry = root.querySelector("#repository-proof-retry");
  const verify = () => {
    try { renderRepositoryProof(root, readPair()); }
    catch { setRepositoryProofState(root, "failed"); }
  };
  retry?.addEventListener("click", () => {
    if (root.querySelector("#repository-proof").dataset.state !== "failed") return;
    setRepositoryProofState(root, "checking");
    setTimeout(verify, 0);
  });
  verify();
}
