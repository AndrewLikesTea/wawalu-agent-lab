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
export const FOLLOW_UP_TOGGLE_LABEL = "Write a follow-up request";
export const FOLLOW_UP_PANEL_HREF = "#site-footer-panel";

const within = (node, panel) => {
  for (let at = node; at; at = at.parentNode) if (at === panel) return true;
  return false;
};

// An exact id match inside the panel, found by walking it: no selector is built
// from the fragment, so a malformed or encoded one matches nothing and throws nothing.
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
 * Wire the fold. Call it before initAskAboutShiplogActions so that, for the
 * same click or hashchange, the panel is open before that module ticks a radio
 * and puts the visitor in the work-email field. Returns a teardown, or null.
 */
export function initFollowUpDisclosure(root = document, view = globalThis.window) {
  const button = root.querySelector(`#${FOLLOW_UP_TOGGLE_ID}`);
  const panel = root.querySelector(FOLLOW_UP_PANEL_HREF);
  const form = root.querySelector("#site-footer-form");
  const heading = root.querySelector("#site-footer-title");
  if (!button || !panel || !form || !heading) return null;
  const recovery = root.querySelector("#site-footer-recovery");
  heading.setAttribute("tabindex", "-1");

  // Sending, failed, sent, refused, or a recovery message showing: each one is
  // a live region or alert with something to say, so the panel stays open.
  const pinnedOpen = () => Boolean(form.dataset.state)
    || ["submitting", "failure", "success"].includes(form.dataset.requestState)
    || form.hidden || (recovery ? !recovery.hidden : false);

  function setOpen(open, focusTarget = null) {
    if (!open && pinnedOpen()) return false;
    // Focus leaves the panel before it is hidden, so it lands on the control
    // that folded it rather than falling to the body. The initial fold moves
    // no focus: nothing was in the panel yet.
    if (!open && (focusTarget || within(root.activeElement, panel))) button.focus();
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open && focusTarget) {
      focusTarget.focus?.({ preventScroll: true });
      focusTarget.scrollIntoView?.({ block: "start" });
    }
    return true;
  }

  // The fragment rule, on load and on every hashchange: the panel, or anything
  // inside it, opens it. Landing on the panel itself puts focus on the heading;
  // a field fragment is left to the browser and to the intent wiring.
  function reveal(hash) {
    const id = typeof hash === "string" && hash.startsWith("#") ? hash.slice(1) : "";
    const target = findIn(panel, id);
    if (!target) return false;
    const landing = target === panel || target === form;
    setOpen(true, landing ? heading : null);
    return true;
  }

  const teardowns = [];
  const listen = (node, type, handler) => {
    node.addEventListener(type, handler);
    teardowns.push(() => node.removeEventListener(type, handler));
  };

  listen(button, "click", () => {
    const open = panel.hidden;
    setOpen(open, open ? heading : button);
  });

  // Demonstration and pilot asks are Shiplog questions: the subject goes back
  // to Shiplog (which re-enables the topic radios) before the intent module
  // ticks the one the link names.
  for (const link of root.querySelectorAll("[data-follow-up-intent]")) {
    listen(link, "click", (event) => {
      if (!plainClick(event) || !findIn(panel, link.getAttribute("href")?.slice(1))) return;
      const shiplog = root.querySelector("#site-footer-subject-shiplog");
      if (shiplog && !shiplog.checked) shiplog.click();
      setOpen(true);
    });
  }

  // A plain in-page link to the panel opens it and lands on the heading. The
  // address is recorded the way the intent links record theirs.
  for (const link of root.querySelectorAll("a")) {
    if (link.getAttribute("href") !== FOLLOW_UP_PANEL_HREF) continue;
    listen(link, "click", (event) => {
      if (!plainClick(event)) return;
      event.preventDefault();
      if (view?.location && view.location.hash !== FOLLOW_UP_PANEL_HREF) {
        view.history?.pushState?.(view.history.state ?? null, "", FOLLOW_UP_PANEL_HREF);
      }
      setOpen(true, heading);
    });
  }

  const onHash = () => reveal(view?.location?.hash);
  if (view?.addEventListener) listen(view, "hashchange", onHash);

  button.hidden = false;
  if (!reveal(view?.location?.hash)) setOpen(false);
  return () => teardowns.forEach((teardown) => teardown());
}
