// Shared persistent receipt. Clipboard content is restricted to displayed fields.
export const CONFIRMATION_LEAD = "Request received. Submitted work email: ";
export const CONFIRMATION_DETAIL = "Only that work email was entered by you and sent. The Wawalu team may review the request and reply; a reply is not guaranteed.";
export const CONFIRMATION_MESSAGE_DETAIL = "Only that work email and the message you entered were entered by you and sent. The Wawalu team may review the request and reply; a reply is not guaranteed.";
export const CONFIRMATION_INTENT_DETAIL = "Your discussion choice has been saved. The Wawalu team may review the request and reply; a reply is not guaranteed.";
export const CONFIRMATION_INTENT_MESSAGE_DETAIL = "Your discussion choice and the message you entered have been saved. The Wawalu team may review the request and reply; a reply is not guaranteed.";
export const REPEAT_NOTE_DETAIL = "Your work email was already recorded. The original note was kept; the note in this submission did not replace it.";
export const TOPIC_LEAD ="Fixed page topic: ";
export const INTENT_LEAD = "What you want to discuss: ";
export const SUBJECT_LEAD = "Asked about: ";
export const REOPEN_LABEL = "Start another request";

function classBase(status) {
  const found = status.className.split(/\s+/).find((name) => name.endsWith("-status"));
  return found ? found.slice(0, -"-status".length) : "follow-up";
}

export function createFollowUpConfirmation({ form, status, submit, email, replyGuidance = "", onReopen = () => {} }) {
  const document = form.ownerDocument;
  const base = classBase(status);
  const prefix = form.id.replace(/-form$/, "");

  const region = document.createElement("div");
  region.className = `${base}-confirmation`;
  region.id = `${prefix}-confirmation`;
  region.setAttribute("role", "status");
  region.setAttribute("aria-live", "polite");
  region.setAttribute("tabindex", "-1");

  const lead = document.createElement("p");
  lead.className = `${base}-confirmation-lead`;
  const mark = document.createElement("span");
  mark.className = `${base}-confirmation-mark`;
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "✓";
  const address = document.createElement("strong");
  address.className = `${base}-confirmation-address`;
  lead.append(mark, CONFIRMATION_LEAD, address, ".");

  const detail = document.createElement("p");
  detail.className = `${base}-confirmation-detail`;
  const topic = document.createElement("strong");
  topic.className = `${base}-confirmation-topic`;
  const intent = document.createElement("strong");
  intent.className = topic.className;
  const subject = document.createElement("strong");
  subject.className = topic.className;
  const profile = document.createElement("strong");
  profile.className = topic.className;
  const explanation = document.createElement("span");
  detail.append(subject, topic, intent, profile, explanation);

  const again = document.createElement("button");
  again.className = `${base}-confirmation-again`;
  again.id = `${prefix}-again`;
  again.setAttribute("type", "button");
  again.textContent = REOPEN_LABEL;
  again.addEventListener("click", () => {
    reset();
    const kept = [...form.querySelectorAll("select")].map((s) => [s, s.value]);
    form.reset();
    for (const [s, v] of kept) s.value = v;
    onReopen();
    email.focus();
  });

  const reply = document.createElement("p");
  reply.className = `${base}-confirmation-detail`;
  reply.textContent = replyGuidance;
  reply.hidden = !replyGuidance;
  const copy = document.createElement("button");
  copy.id = `${prefix}-copy-receipt`;
  copy.className = again.className;
  copy.setAttribute("type", "button");
  copy.textContent = "Copy request receipt";
  const feedback = document.createElement("p");
  feedback.id = `${prefix}-copy-status`;
  feedback.className = detail.className;
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  const fallbackLabel = document.createElement("label");
  fallbackLabel.textContent = "Request receipt — select and copy manually";
  fallbackLabel.setAttribute("for", `${prefix}-receipt-text`);
  const fallback = document.createElement("textarea");
  fallback.id = `${prefix}-receipt-text`;
  fallback.setAttribute("readonly", "");
  fallback.setAttribute("rows", "8");
  fallbackLabel.hidden = fallback.hidden = true;
  let receipt = "";
  let revision = 0;
  let copying = false;
  copy.addEventListener("click", async () => {
    if (copying) return;
    copying = true;
    const current = revision;
    copy.setAttribute("aria-disabled", "true");
    feedback.textContent = "Copying receipt…";
    try {
      await globalThis.navigator.clipboard.writeText(receipt);
      if (current !== revision) return;
      feedback.textContent = "Receipt copied.";
      copy.textContent = "Copy receipt again";
      fallbackLabel.hidden = fallback.hidden = true;
    } catch {
      if (current !== revision) return;
      feedback.textContent = "Copying is unavailable or was denied. Select the receipt below and copy it manually, or try copying again.";
      fallbackLabel.hidden = fallback.hidden = false;
      fallback.value = receipt;
      fallback.focus();
      fallback.select?.();
    } finally {
      if (current === revision) {
        copying = false;
        copy.removeAttribute("aria-disabled");
      }
    }
  });
  region.append(lead, detail, reply, copy, feedback, fallbackLabel, fallback, again);

  let sent = false;

  function show(value, submittedTopic = "", messageProvided = false, storedIntent = "", asked = "", created = true, discussionIsLocal = false, answers = []) {
    revision += 1;
    copying = false;
    feedback.textContent = "";
    copy.textContent = "Copy request receipt";
    copy.removeAttribute("aria-disabled");
    fallbackLabel.hidden = fallback.hidden = true;
    address.textContent = value;
    subject.textContent = asked ? `${SUBJECT_LEAD}${asked}. ` : "";
    topic.textContent = submittedTopic ? `${TOPIC_LEAD}${submittedTopic}. ` : "";
    intent.textContent = storedIntent ? `${INTENT_LEAD}${storedIntent}${discussionIsLocal ? " (not sent with this request)" : ""}. ` : "";
    profile.textContent = answers.map((line) => `${line} `).join("");
    explanation.textContent = (storedIntent && !discussionIsLocal) || asked
      ? (messageProvided ? CONFIRMATION_INTENT_MESSAGE_DETAIL : CONFIRMATION_INTENT_DETAIL)
      : messageProvided ? CONFIRMATION_MESSAGE_DETAIL : CONFIRMATION_DETAIL;
    if (!created && messageProvided) explanation.textContent = REPEAT_NOTE_DETAIL;
    receipt = ["Request received.", `Submitted work email: ${address.textContent}`,
      subject.textContent.trim(), topic.textContent.trim(), intent.textContent.trim(), ...answers,
      reply.textContent].filter(Boolean).join("\n");
    if (!region.parentNode) form.parentNode.insertBefore(region, form);
    form.hidden = true;
    submit.disabled = true;
    submit.setAttribute("aria-disabled", "true");
    sent = true;
    // A reader may have closed the follow-up while the request was pending.
    // Store the receipt without pulling focus into that hidden disclosure.
    if (!region.closest("[hidden]")) region.focus();
  }

  function reset() {
    if (!sent) return;
    sent = false;
    revision += 1;
    region.remove();
    form.hidden = false;
    submit.disabled = false;
    submit.removeAttribute("aria-disabled");
  }

  return { show, reset, region, get sent() { return sent; } };
}
