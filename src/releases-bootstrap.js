import { setRepositoryProofState } from "./repository-proof-state.js";
// Focus only an explicit check destination, before asynchronous data loading.
// The heading persists across verdict updates; those updates never refocus it.
export function bindDeploymentArrival(root, view = globalThis.window) {
  const heading = root.querySelector("#deployment-status-title");
  if (!heading || !view || heading.dataset.arrivalBound === "true") return;
  heading.dataset.arrivalBound = "true";
  const arrive = () => {
    if (view.location?.hash !== "#deployment-status-title") return;
    heading.focus();
  };
  view.addEventListener("hashchange", arrive);
  arrive();
}

// Keep arrival independent of record loading and resolve targets at navigation
// time, so a missing heading falls back to the section or main landmark.
const proofArrivalRoots = new WeakSet();
export function bindRepositoryProofArrival(root, view = globalThis.window) {
  if (!view || proofArrivalRoots.has(root)) return;
  proofArrivalRoots.add(root);
  const arrive = () => {
    if (!["#repository-proof", "#repository-proof-title"].includes(view.location?.hash)) return;
    const target = root.querySelector("#repository-proof-title")
      ?? root.querySelector("#repository-proof")
      ?? root.querySelector("#main-content");
    if (!target) return;
    target.setAttribute("tabindex", "-1");
    target.focus();
  };
  view.addEventListener("hashchange", arrive);
  arrive();
}

export async function bootReleases(root, load = () => import("./releases-page.js")) {
  bindDeploymentArrival(root);
  bindRepositoryProofArrival(root);
  try {
    await load();
  } catch {
    const proof = root.querySelector("#repository-proof");
    if (proof?.dataset.state === "checking") {
      setRepositoryProofState(root, "failed");
      const retry = root.querySelector("#repository-proof-retry");
      const retryLoad = () => {
        retry.removeEventListener("click", retryLoad);
        setRepositoryProofState(root, "checking");
        bootReleases(root, load);
      };
      retry.addEventListener("click", retryLoad);
    }
    const panel = root.querySelector("#shipped-build");
    if (!panel || panel.dataset.shippedBuild !== "loading") return;
    panel.dataset.shippedBuild = "failed";
    root.querySelector("#shipped-build-note").textContent = "The deployment record could not load. Reload this page to try again.";
  }
}

if (typeof document !== "undefined") bootReleases(document);
