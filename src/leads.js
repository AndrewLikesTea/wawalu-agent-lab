import { FOLLOW_UP_SCALE, isFollowUpIntent, isScaleValue, MAX_FOLLOW_UP_MESSAGE_LENGTH, MAX_FOLLOW_UP_NAME_LENGTH } from "./lead-capture.js";

export { MAX_FOLLOW_UP_MESSAGE_LENGTH, MAX_FOLLOW_UP_NAME_LENGTH };
/**
 * Team size and evaluation timeframe (#3328, migration 0016): optional, Shiplog
 * requests only, and each must be one of FOLLOW_UP_SCALE's listed values — the
 * same list the footer's selects are built from. Absent or null stores NULL.
 */
export const FOLLOW_UP_SCALE_KEYS = Object.freeze(Object.keys(FOLLOW_UP_SCALE));
/**
 * The two optional identity keys (#2995). Unlike `message`, every purpose may
 * send them: they are the footer form's, and no purpose is refused for them.
 */
export const FOLLOW_UP_IDENTITY_KEYS = Object.freeze(["name", "organization"]);
export const MAX_EMAIL_LENGTH = 254;
/**
 * The request types whose form offers a free-text message, and therefore the
 * only ones a `message` key may arrive on.
 *
 * It is a list rather than a flag on every follow-up type because the other
 * forms do not ship the field: a `message` sent for one of them is a key the
 * page cannot have produced, and the strict body check below refuses it rather
 * than storing text no surface invited. The five footer purposes are the ones
 * whose forms render the optional question (`askMessage` in src/site-footer.js);
 * until #2365 only Social was listed, so a question typed on coach, releases,
 * People or agents was refused as an unreadable request.
 *
 * `follow_up_homepage` joined in #3236: its form ships no message field, but
 * the completed-demo pilot link draws one (src/homepage-buyer-intent.js),
 * prefilled with an editable note. The key stays optional, so a plain homepage
 * request with no note is unchanged.
 */
export const FOLLOW_UP_MESSAGE_PURPOSES = Object.freeze([
  "follow_up_homepage", "follow_up_finops_example", "follow_up_coach", "follow_up_releases", "follow_up_social", "follow_up_people",
  "follow_up_agents",
]);
/**
 * The request types whose form asks what the visitor wants to discuss, and
 * therefore the only ones that must send an `intent` — and the only ones that
 * may. Exactly the footer forms that render the radio group.
 */
export const FOLLOW_UP_INTENT_PURPOSES = Object.freeze([
  "follow_up_coach", "follow_up_releases", "follow_up_social", "follow_up_people", "follow_up_agents",
]);
export const FOLLOW_UP_REQUEST_TYPES = Object.freeze([
  "follow_up_homepage",
  "follow_up_finops_example",
  "follow_up_coach",
  "follow_up_releases",
  "follow_up_social",
  "follow_up_people",
  "follow_up_agents",
]);
export const LEAD_PURPOSES = Object.freeze(["field_notes", "follow_up", ...FOLLOW_UP_REQUEST_TYPES]);
// Each entry is the page's name and the words the site already uses for that
// destination — the description DEMOS in src/site-footer.js gives it, copied
// rather than rewritten. A topic invented here would be a seventh description of
// a surface the footer, the home page, and the navigation already describe, and
// a visitor comparing the follow-up block against the footer above it would find
// two accounts of the same page.
// The individual post shares Social’s request type; its fixed topic identifies the surface, not a post.
// It names the page the way the others do: "post from Social" read as though
// the request were about the post, right after the invitation says it is not.
export const POST_FOLLOW_UP_TOPIC = "Social post page — one post from Social, at its own link";
export const FOLLOW_UP_TOPICS = Object.freeze({
  follow_up_homepage: "Homepage — record a decision and explore Shiplog",
  follow_up_finops_example: "Bundled AI FinOps example — lower-cost routing in Atlas Platform",
  follow_up_coach: "Prompt coach page — grade a prompt, then revise and grade again",
  // Releases sent this request type with no topic entry, so the request reached
  // the row with an empty topic column and the page had nothing true to name.
  // The purpose was already in the migration 0009 CHECK; only the topic was
  // missing, and a topic is a free column (migration 0010), so naming it here
  // costs no schema change. The words are the site's own for this surface —
  // DEMOS in src/site-footer.js describes Releases the same way.
  follow_up_releases: "Releases page — see every release and its linked decisions",
  follow_up_social: "Social page — read short posts about shipped work, or publish one",
  follow_up_people: "People page — pick a display name, see its image posts, newest first",
  // Agent observatory named an activity rather than what the page lets a reader
  // do, and it was the one entry that was not the footer's own words for its
  // destination. It is DEMOS's clause now, like every other row here.
  follow_up_agents: "Agent observatory page — watch a synthetic engineering team build and review work",
});
/**
 * The second subject on the pages that host a separate lab tool (#2877; Prompt
 * coach joined in #3110, so a coach question stops arriving as a Shiplog lead).
 * Their footer form asks whether the request is about Shiplog or about the tool
 * on the page; choosing the tool sends this topic instead of the page's, so the
 * stored row says which of the two the visitor asked about. Each string is also
 * the radio's label, rendered from the page's markup, so the form, the wire and
 * the row name the subject the same way. A tool request asks no intent: the
 * intent radios are the Shiplog questions.
 */
export const FOLLOW_UP_TOOL_TOPICS = Object.freeze({
  follow_up_coach: "Prompt coach (a separate lab tool)",
  follow_up_social: "Social (a separate lab tool)",
  follow_up_people: "People (a separate lab tool)",
  follow_up_agents: "Agent observatory (a separate lab tool)",
});
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The optional message, held to the number the field beside it prints.
 *
 * Absent, null, or blank is `{ message: null }` — an optional field left empty
 * is not a refusal, and the row simply carries no message. Anything that is not
 * a string, or a string past the limit, is `{ invalid: true }`: the endpoint
 * must not accept what the form forbids, and must not silently truncate either,
 * because a stored half-question is worse than a refused one.
 */
export function normalizeFollowUpMessage(value) {
  if (value === undefined || value === null) return { message: null };
  if (typeof value !== "string") return { invalid: true };
  const message = value.trim();
  if (!message) return { message: null };
  if (message.length > MAX_FOLLOW_UP_MESSAGE_LENGTH) return { invalid: true };
  return { message };
}

/**
 * An optional name or organization, trimmed. Absent, null, or blank is
 * `{ value: null }`, so the row stores NULL rather than an empty string. A
 * non-string, or a value past the input's maxlength, is `{ invalid: true }` —
 * refused rather than truncated, for the same reason the message is: the form
 * cannot send it, so arriving here means the two halves have drifted.
 */
export function normalizeFollowUpIdentity(value) {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== "string") return { invalid: true };
  const trimmed = value.trim();
  if (!trimmed) return { value: null };
  if (trimmed.length > MAX_FOLLOW_UP_NAME_LENGTH) return { invalid: true };
  return { value: trimmed };
}

export function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLocaleLowerCase("en-US");
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

function json(body, status, requestId, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
      ...headers,
    },
  });
}

// Both stores answer `{ created, intent }`: whether a row was inserted, and the
// intent the row holds once the write is done. A repeat request keeps its first
// message but, on a form that asks, takes the new intent and topic — the latest
// answer is the one the team needs, and the receipt names the stored value
// rather than the sent one. The topic moves with it because on the tool
// pages it is the subject chosen (FOLLOW_UP_TOOL_TOPICS); everywhere else a
// purpose has exactly one topic, so rewriting it changes nothing.
//
// `identity` is `{ name, organization }`, each a trimmed string or null. Like the
// message, a repeat request keeps the first row's.
export function createMemoryLeadStore() {
  const submissions = new Map();
  return {
    async capture(email, purpose, createdAt = null, topic = null, message = null, intent = null, identity = {}, scale = {}) {
      const key = `${purpose}:${email}`;
      const created = !submissions.has(key);
      if (created) {
        submissions.set(key, { topic, message, intent, name: identity.name ?? null, organization: identity.organization ?? null,
          ...Object.fromEntries(FOLLOW_UP_SCALE_KEYS.map((k) => [k, scale[k] ?? null])) });
      }
      else if (FOLLOW_UP_INTENT_PURPOSES.includes(purpose)) Object.assign(submissions.get(key), { topic, intent });
      const row = submissions.get(key);
      return { created, intent: row.intent, scale: Object.fromEntries(FOLLOW_UP_SCALE_KEYS.map((k) => [k, row[k]])) };
    },
    has: (email, purpose = "field_notes") => submissions.has(`${purpose}:${email}`),
    // What was stored, not merely that something was: a test that can only ask
    // "is this address here?" cannot tell a carried message from a dropped one.
    read: (email, purpose = "field_notes") => submissions.get(`${purpose}:${email}`) ?? null,
  };
}

/**
 * `ON CONFLICT DO NOTHING`, not `INSERT OR IGNORE`.
 *
 * The two look interchangeable and are not. `OR IGNORE` ignores every
 * constraint failure on the row, including a CHECK violation, and still reports
 * `changes = 0` — the same answer a genuine duplicate gives. So a purpose the
 * deployed table does not accept is dropped on the floor and handed back to the
 * browser as `created: false`, which every follow-up form renders as "that
 * address is already on our list". Nothing was written, and no caller can tell.
 *
 * That is not hypothetical: migration 0008 widened the purpose CHECK to the five
 * bounded `follow_up_<surface>` request types, and nothing in this repository
 * applies migrations — no workflow, no build step. Until an operator runs them,
 * every page that sends one of those types writes no row and claims capture.
 *
 * The `ON CONFLICT (email, purpose)` form ignores exactly the primary-key
 * conflict it means to ignore. Anything else raises, and `handleLeadRequest`
 * turns it into a truthful `storage_error` the visitor can act on.
 *
 * A request from a form that asks an intent is the one exception to "do
 * nothing": on conflict it saves the new intent and topic (null intent included,
 * when the visitor switched to asking about a separate tool) and reads the
 * intent back with `RETURNING`. An upsert changes
 * a row either way, so `changes` can no longer tell insert from conflict; the
 * lookup batched before it can, because a D1 batch is one transaction. Other
 * purposes keep the statement above untouched, so a database that has
 * not had migration 0014 applied still takes every other purpose.
 *
 * The same holds for migration 0015: `name` and `organization` are named in the
 * insert only when the visitor gave them, so a request with both left blank
 * writes exactly the statement it wrote before those columns existed.
 */
export function createD1LeadStore(db) {
  return {
    async capture(email, purpose, createdAt, topic = null, message = null, intent = null, identity = {}, scale = {}) {
      const given = FOLLOW_UP_IDENTITY_KEYS.filter((key) => identity[key] != null);
      const chosen = FOLLOW_UP_SCALE_KEYS.filter((key) => scale[key] != null);
      const columns = ["email", "purpose", "created_at", "topic", "message", ...given, ...chosen];
      const values = [email, purpose, createdAt, topic, message, ...given.map((key) => identity[key]), ...chosen.map((key) => scale[key])];
      const insert = (extra = []) => `INSERT INTO lead_submissions (${[...columns, ...extra].join(", ")})`
        + ` VALUES (${[...columns, ...extra].map(() => "?").join(", ")})`;
      // Read back only when a value was sent: a repeat keeps the first row's, and
      // the receipt names what the row holds. Unsent, no 0016 column is touched.
      const readBack = chosen.length ? [db.prepare(`SELECT ${FOLLOW_UP_SCALE_KEYS.join(", ")} FROM lead_submissions WHERE email = ? AND purpose = ?`).bind(email, purpose)] : [];
      const storedScale = (result) => (chosen.length ? Object.fromEntries(FOLLOW_UP_SCALE_KEYS.map((k) => [k, result?.results?.[0]?.[k] ?? null])) : null);
      if (!FOLLOW_UP_INTENT_PURPOSES.includes(purpose)) {
        const write = db.prepare(`${insert()} ON CONFLICT (email, purpose) DO NOTHING`).bind(...values);
        const [result, read] = chosen.length ? await db.batch([write, ...readBack]) : [await write.run()];
        return { created: Number(result.meta?.changes ?? 0) > 0, intent: null, scale: storedScale(read) };
      }
      const [existing, written, read] = await db.batch([
        db.prepare("SELECT 1 AS found FROM lead_submissions WHERE email = ? AND purpose = ?").bind(email, purpose),
        db.prepare(
          `${insert(["intent"])} ON CONFLICT (email, purpose) DO UPDATE SET intent = excluded.intent, topic = excluded.topic RETURNING intent`,
        ).bind(...values, intent),
        ...readBack,
      ]);
      return { created: (existing.results ?? []).length === 0, intent: written.results?.[0]?.intent ?? null, scale: storedScale(read) };
    },
  };
}

export async function handleLeadRequest(request, {
  store,
  requestId = globalThis.crypto?.randomUUID?.() ?? String(Date.now()),
  now = () => new Date().toISOString(),
} = {}) {
  if (request.method !== "POST") {
    return json({ error: { code: "method_not_allowed", message: "Method not allowed.", request_id: requestId } }, 405, requestId, { allow: "POST" });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: { code: "unsupported_media_type", message: "Content-Type must be application/json.", request_id: requestId } }, 415, requestId);
  }

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: { code: "invalid_json", message: "Request body must be valid JSON.", request_id: requestId } }, 400, requestId);
  }
  const isObject = input !== null && typeof input === "object" && !Array.isArray(input);
  const keys = isObject ? Object.keys(input) : [];
  const toolTopic = isObject && Object.hasOwn(FOLLOW_UP_TOOL_TOPICS, input.purpose)
    && input.topic === FOLLOW_UP_TOOL_TOPICS[input.purpose];
  const expectedTopic = isObject && input.purpose === "follow_up_social" && input.topic === POST_FOLLOW_UP_TOPIC
    ? POST_FOLLOW_UP_TOPIC
    : toolTopic ? input.topic : isObject ? FOLLOW_UP_TOPICS[input.purpose] : null;
  const expectedKeys = expectedTopic ? ["email", "purpose", "topic"] : ["email", "purpose"];
  // `message` may be present or absent, and only on a purpose whose form offers
  // the field; `intent` may arrive only where the form asks for it, and its
  // absence there is refused below as `invalid_intent`. Everything else is exact.
  // A request about a separate tool asks no intent, so it may send none.
  const asksIntent = isObject && FOLLOW_UP_INTENT_PURPOSES.includes(input.purpose) && !toolTopic;
  const allowedKeys = [
    ...expectedKeys,
    ...(isObject && FOLLOW_UP_MESSAGE_PURPOSES.includes(input.purpose) ? ["message"] : []),
    ...(asksIntent ? ["intent"] : []),
    ...FOLLOW_UP_IDENTITY_KEYS,
    ...(isObject && ["follow_up", ...FOLLOW_UP_REQUEST_TYPES].includes(input.purpose) && !toolTopic ? FOLLOW_UP_SCALE_KEYS : []),
  ];
  if (!isObject || !keys.every((key) => allowedKeys.includes(key)) || !expectedKeys.every((key) => keys.includes(key))) {
    return json({ error: { code: "invalid_request", message: "Body contains unsupported or missing fields.", request_id: requestId } }, 400, requestId);
  }
  const email = normalizeEmail(input.email);
  if (!email) {
    return json({ error: { code: "invalid_email", message: "Enter a valid email address.", request_id: requestId } }, 422, requestId);
  }
  if (!LEAD_PURPOSES.includes(input.purpose)) {
    return json({ error: { code: "invalid_purpose", message: "Purpose is not a supported request type.", request_id: requestId } }, 422, requestId);
  }
  if (expectedTopic && input.topic !== expectedTopic) {
    return json({ error: { code: "invalid_topic", message: "Topic does not match the request type.", request_id: requestId } }, 422, requestId);
  }
  const { message, invalid: unusableMessage } = normalizeFollowUpMessage(input.message);
  if (unusableMessage) {
    // The form beside the field counts against this same limit and refuses a
    // message before sending it, so one arriving here means the page and this
    // endpoint have drifted apart — a question a prospect typed is being
    // dropped, and nobody would know. Correlatable by request id, with the
    // length that was refused and never the text itself.
    console.warn("lead_follow_up_message_refused", {
      requestId,
      purpose: input.purpose,
      length: typeof input.message === "string" ? input.message.length : null,
      limit: MAX_FOLLOW_UP_MESSAGE_LENGTH,
    });
    return json({ error: { code: "invalid_message", message: `Your message must be ${MAX_FOLLOW_UP_MESSAGE_LENGTH} characters or fewer.`, request_id: requestId } }, 422, requestId);
  }

  if (asksIntent && !isFollowUpIntent(input.intent)) {
    return json({ error: { code: "invalid_intent", message: "Choose one of the listed things to discuss.", request_id: requestId } }, 422, requestId);
  }

  // The footer's inputs carry this same maxlength, so a refusal here is a
  // request the shipped form cannot make: `invalid_request`, not a new code.
  const identity = {};
  for (const key of FOLLOW_UP_IDENTITY_KEYS) {
    const { value, invalid } = normalizeFollowUpIdentity(input[key]);
    if (invalid) {
      return json({ error: { code: "invalid_request", message: `Name and organization must each be ${MAX_FOLLOW_UP_NAME_LENGTH} characters or fewer.`, request_id: requestId } }, 400, requestId);
    }
    identity[key] = value;
  }

  const scale = {};
  for (const key of FOLLOW_UP_SCALE_KEYS) {
    const value = input[key] ?? null;
    if (value !== null && !isScaleValue(key, value)) {
      return json({ error: { code: "invalid_request", message: "Team size and evaluation timeframe must be one of the listed choices.", request_id: requestId } }, 400, requestId);
    }
    if (value !== null) scale[key] = value;
  }

  try {
    const stored = await store.capture(email, input.purpose, now(), expectedTopic ?? null, message ?? null,
      asksIntent ? input.intent : null, identity, scale);
    // `intent` is what the row holds after the write, read back by the store.
    const body = { captured: true, created: stored.created, purpose: input.purpose };
    if (asksIntent) body.intent = isFollowUpIntent(stored.intent) ? stored.intent : null;
    if (Object.keys(scale).length) Object.assign(body, stored.scale);
    return json(body, stored.created ? 201 : 200, requestId);
  } catch {
    // Correlatable in platform logs without copying a driver message that may
    // contain connection or schema detail into the event.
    console.error("lead_capture_storage_error", { requestId, purpose: input.purpose });
    return json({ error: { code: "storage_error", message: "We couldn’t save your email. Please try again.", request_id: requestId } }, 500, requestId);
  }
}
