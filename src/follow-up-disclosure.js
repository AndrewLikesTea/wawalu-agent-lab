import { chooseFollowUpIntent } from "./ask-about-shiplog.js";

// #3264: Social, People, the post page and Prompt coach fold the footer's full
// follow-up form behind one disclosure button until a visitor asks for it.
//
// THE OPT-IN IS THE BUTTON. It is rendered only by the footer actions those four
// pages pass to siteFooterMarkup() (src/lab-shiplog-followup.js), so a page
// without it — index.html, evolution.html and every other footer — returns null
// here and behaves exactly as before. This module is not imported by
// site-footer-page.js, so the size-gated footer graph pays nothing for it.
//
// NO SCRIPT, NO FOLD. The button ships `hidden` with aria-expanded="true" over a
// panel that ships open, so a page whose script never ran shows the whole form
// and no control that does nothing. The response-time promise is the hint the
// button is described by, outside the panel, so it is read while folded.
//
// A BUTTON AND `hidden`, NOT A DETAILS ELEMENT: the panel holds the form's
// status and alert regions, and a folded region must really leave the
// accessibility tree and the tab order.

export const FOLLOW_UP_TOGGLE_ID = "site-footer-toggle";
export const FOLLOW_UP_TOGGLE_LABEL = "Shiplog follow-up";
export const FOLLOW_UP_PANEL_HREF = "#site-footer-panel";

const within = (node, panel) => {
  for (let at = node; at; at = at.parentNode) if (at === panel) return true;
  return false;
};

// An exact id match inside the panel, found by walking it: no selector is built
// from the fragment, so malformed fragments never become selectors.
function findIn(panel, id) {
  if (!id) return null;
  const stack = [panel];
  while (stack.length) {
    const node = stack.pop();
    if (node.getAttribute?.("id") === id) return node;
    stack.push(...(node.children ?? []));
  }
  return null;
}

const plainClick = (event) => !(event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

/**
 * Own disclosure and fragment navigation on opted-in pages. Other pages keep
 * their existing intent wiring. Returns a teardown, or null.
 */
export function initFollowUpDisclosure(root = document, view = globalThis.window) {
  const button = root.querySelector(`#${FOLLOW_UP_TOGGLE_ID}`);
  const panel = root.querySelector(FOLLOW_UP_PANEL_HREF);
  const form = root.querySelector("#site-footer-form");
  const heading = root.querySelector("#site-footer-title");
  if (!button || !panel || !form || !heading) return null;
  heading.setAttribute("tabindex", "-1");

  // Keep all follow-up context and shortcuts inside the same disclosure. Move
  // existing nodes once: their listeners, values and form lifecycle survive.
  const inner = panel.parentNode;
  const siblings = [...inner.children];
  const context = siblings.filter((node) => node !== panel
    && node !== root.querySelector("#ask-about-shiplog-actions")
    && node !== root.querySelector("#site-footer-request")
    && siblings.indexOf(node) < siblings.indexOf(panel));
  const shortcuts = [...root.querySelectorAll("[data-follow-up-intent]")];
  const shortcutRow = root.createElement("div");
  shortcutRow.className = "hero-actions";
  shortcutRow.append(...shortcuts);
  panel.prepend(...context, shortcutRow);
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-labelledby", heading.id);

  let returnFocus = button;
  function setOpen(open, focusTarget = null) {
    // Focus leaves the panel before it is hidden, so it lands on the control
    // that folded it rather than falling to the body. The initial fold moves
    // no focus: nothing was in the panel yet.
    if (!open && (focusTarget || within(root.activeElement, panel))) returnFocus.focus();
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Close Shiplog follow-up" : FOLLOW_UP_TOGGLE_LABEL;
    if (open && focusTarget) {
      focusTarget.focus?.({ preventScroll: true });
      focusTarget.scrollIntoView?.({ block: "start" });
    }
    return true;
  }

  // Explicit fragment destinations work on initial load, repeated activation,
  // hash navigation and history traversal. Unknown fragments do nothing.
  function reveal(hash) {
    let id;
    try { id = typeof hash === "string" && hash.startsWith("#") ? decodeURIComponent(hash.slice(1)) : ""; }
    catch { return false; }
    const target = findIn(panel, id);
    if (!target) return false;
    setOpen(true);
    if (form.hidden) {
      setOpen(true, root.querySelector("#site-footer-confirmation") || heading);
    } else if (target.getAttribute("name") === "intent") {
      const shiplog = root.querySelector("#site-footer-subject-shiplog");
      if (shiplog && !shiplog.checked) shiplog.click();
      chooseFollowUpIntent(root, `#${id}`);
    } else {
      const control = ["INPUT", "BUTTON", "SELECT", "TEXTAREA", "A"].includes(target.tagName);
      setOpen(true, control && !target.disabled && !target.closest("[hidden]") ? target : heading);
    }
    return true;
  }

  const teardowns = [];
  const listen = (node, type, handler) => {
    node.addEventListener(type, handler);
    teardowns.push(() => node.removeEventListener(type, handler));
  };

  listen(button, "click", () => {
    const open = panel.hidden;
    if (open) returnFocus = button;
    setOpen(open, open ? heading : button);
  });

  // Delegation also handles links created by the reading surface after init.
  listen(root, "click", (event) => {
    const link = event.target.closest?.("a");
    if (!link || !plainClick(event)) return;
    const href = link.getAttribute("href");
    if (!href?.startsWith("#") || !reveal(href)) return;
    if (!within(link, panel)) returnFocus = link;
    event.preventDefault();
    if (view?.location && view.location.hash !== href) {
      view.history?.pushState?.(view.history.state ?? null, "", href);
    }
  });

  const onHash = () => reveal(view?.location?.hash);
  if (view?.addEventListener) {
    listen(view, "hashchange", onHash);
    listen(view, "popstate", onHash);
  }

  button.hidden = false;
  if (!reveal(view?.location?.hash)) setOpen(false);
  return () => teardowns.forEach((teardown) => teardown());
}
