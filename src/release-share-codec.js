// One recorded release, carried inside a link (issue #3389).
//
// No DOM, no storage, no network: this module only turns a release and its
// linked decisions into a string and back. The page layers (release-share-view.js
// and release-page.js) decide when to call it.
//
// The string travels in the URL FRAGMENT (`/release.html#share=<payload>`), never
// the query string. A browser does not send the fragment in any request, so the
// record reaches the colleague's browser without ever being sent to the Shiplog
// server — there is no upload, no API route and no account behind this feature.

import { DECISION_STATUSES, canonicalDecisionStatus } from "./decision-status.js";
import { DECISION_ENTRY_LIMITS } from "./decision-entry.js";

export const SHARE_VERSION = 1;
export const SHARE_FRAGMENT_PREFIX = "#share=";

// Links this long still survive every mainstream browser, chat tool and mail
// client we know of (the practical floor is ~8000 characters of URL); 6000 for
// the payload leaves room for the origin and path. A record that does not fit
// is refused, never truncated: a shortened record would be a different record.
export const MAX_SHARE_CHARS = 6000;

const RELEASE_STATUSES = ["planned", "completed", "cancelled"];
const MAX_DECISIONS = 50;
const LIMITS = {
  releaseTitle: 240,
  title: DECISION_ENTRY_LIMITS.title,
  owner: DECISION_ENTRY_LIMITS.owner,
  summary: 2000,
  context: DECISION_ENTRY_LIMITS.context,
  status: 20,
};

const text = (value) => (typeof value === "string" ? value.trim() : "");
const firstText = (...values) => values.map(text).find((value) => value !== "") ?? "";

function toBase64Url(string) {
  let binary = "";
  for (const byte of new TextEncoder().encode(string)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded) {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return null;
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The allowlisted payload for one release; nothing else from storage goes in. */
export function sharedReleasePayload(release, decisions = []) {
  return {
    v: SHARE_VERSION,
    release: {
      title: firstText(release?.title, release?.version),
      status: RELEASE_STATUSES.includes(release?.status) ? release.status : "completed",
      owner: firstText(release?.owner, release?.author),
      summary: firstText(release?.description, release?.notes),
    },
    decisions: (Array.isArray(decisions) ? decisions : []).map((decision) => ({
      title: text(decision?.title),
      status: canonicalDecisionStatus(decision?.status),
      owner: firstText(decision?.owner, decision?.author),
      context: text(decision?.context),
    })),
  };
}

/** A base64url string, or null when the record will not fit in a link. */
export function encodeSharedRelease(release, decisions = []) {
  const payload = sharedReleasePayload(release, decisions);
  if (!validPayload(payload)) return null;
  const encoded = toBase64Url(JSON.stringify(payload));
  return encoded.length > MAX_SHARE_CHARS ? null : encoded;
}

const field = (value, limit, { required = false } = {}) =>
  typeof value === "string" && value.length <= limit && (!required || value.trim() !== "");

function validPayload(value) {
  if (value === null || typeof value !== "object" || value.v !== SHARE_VERSION) return false;
  const { release, decisions } = value;
  if (release === null || typeof release !== "object" || Array.isArray(release)) return false;
  if (!field(release.title, LIMITS.releaseTitle, { required: true })
    || !RELEASE_STATUSES.includes(release.status)
    || !field(release.owner, LIMITS.owner)
    || !field(release.summary, LIMITS.summary)) return false;
  if (!Array.isArray(decisions) || decisions.length > MAX_DECISIONS) return false;
  return decisions.every((decision) => decision !== null
    && typeof decision === "object"
    && !Array.isArray(decision)
    && field(decision.title, LIMITS.title, { required: true })
    && DECISION_STATUSES.includes(decision.status)
    && field(decision.owner, LIMITS.owner)
    && field(decision.context, LIMITS.context));
}

/**
 * The payload a link carries, or null. Never throws and never returns a partial
 * record: anything tampered, truncated, oversized or from another version is
 * refused whole, and only the allowlisted fields are copied out.
 */
export function decodeSharedRelease(encoded) {
  if (typeof encoded !== "string" || encoded === "" || encoded.length > MAX_SHARE_CHARS) return null;
  let value;
  try {
    const json = fromBase64Url(encoded);
    if (json === null) return null;
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!validPayload(value)) return null;
  const { title, status, owner, summary } = value.release;
  return {
    v: SHARE_VERSION,
    release: { title, status, owner, summary },
    decisions: value.decisions.map(({ title: t, status: s, owner: o, context }) => ({ title: t, status: s, owner: o, context })),
  };
}

/** The encoded payload from a location hash, or null when the hash is not a share. */
export function readShareFragment(hash) {
  return typeof hash === "string" && hash.startsWith(SHARE_FRAGMENT_PREFIX)
    ? hash.slice(SHARE_FRAGMENT_PREFIX.length)
    : null;
}

/** The absolute link a colleague opens: the release page plus the fragment. */
export function sharedReleaseUrl(origin, encoded) {
  try {
    return new URL(`/release.html${SHARE_FRAGMENT_PREFIX}${encoded}`, origin).href;
  } catch {
    return "";
  }
}
