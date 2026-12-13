// Social feed view component (demo only).
//
// Structured like releases.js and app.js: a pure, DOM-free core (validation,
// normalization, ordering, character-budget math, focus math) that is unit
// tested without a browser, plus a thin rendering layer that turns posts into
// accessible DOM. Data sourcing (the durable API) lives in social-page.js
// so this module stays reusable and testable in isolation.
//
// Demo-only, by design (PRODUCT.md): posts come from the shared demo backend.
// No customer data, cookies, credentials,
// or internal APIs are read or written, and — like the rest of Shiplog — every
// field is written through textContent / text nodes, never HTML strings, so a
// post body can never execute markup.
//
// Posts may carry an image, which renders as a <figure> tile with the post body
// as its <figcaption>. Images are optional and never load-bearing: an absent,
// rejected, or broken image degrades to a caption-only card. Sources are
// restricted to same-origin asset paths — see normalizeImage.

// The author-name rules live in social-identity.js, which is also what the
// profile view reads, and are re-exported here so this module stays the feed's
// single import. One owner, so the byline the feed accepts and the byline the
// profile remembers cannot drift apart.
import { DEFAULT_AUTHOR, MAX_AUTHOR_LENGTH, readStoredAuthor, rememberAuthor } from "./social-identity.js";
import { imageDescription, renderDescriptionNote, renderImageDescriptionText, renderImageUnavailable } from "./image-description.js";
import {
  COMPOSE_POST_LABEL, OPEN_POST_LABEL, peopleImagePostsLabel, postDetailHref, postIdentitySuffix, profileHref,
  FEED_AUTHOR_PARAM, requestedFeedAuthor,
} from "./social-links.js";
import { postPermalink, renderPostCopyControl } from "./post-share.js";
import { mountPostReport, renderReportButton } from "./post-report.js";
import { renderFeedStatus, feedPhase, feedPresence, filtersAvailable, retryFocus, setFilterAvailability } from "./feed-status.js";

export { DEFAULT_AUTHOR, MAX_AUTHOR_LENGTH };

// A single, classic short-post budget. Enforced in three places that must agree:
// the textarea `maxlength`, the live counter, and createPost's validation.
export const MAX_POST_LENGTH = 280;
export const MAX_IMAGE_ALT_LENGTH = 200;

// Normalize + validate a post from raw form values. Body is required and must
// fit the budget; author is optional and falls back to DEFAULT_AUTHOR. Throws
// on an empty or over-budget body so bad state never reaches storage.
export function createPost(values, options = {}) {
  const body = String(values.body ?? "").trim();
  const author = String(values.author ?? "").trim() || DEFAULT_AUTHOR;

  if (!body) {
    // Surfaced in the composer's notice, so it names the field the way the
    // field's own label does: "Post", not a second word for it. "Blank" and not
    // "required", because the browser's own required check has already passed by
    // the time this fires — the only body that reaches here is whitespace, and a
    // reader who typed spaces is not missing a field, they are holding an empty
    // one. Shaped like the over-budget refusal below, the way the two composer
    // refusals downpage are shaped like each other.
    throw new TypeError("A post cannot be blank.");
  }
  if (body.length > MAX_POST_LENGTH) {
    throw new TypeError(`A post must be ${MAX_POST_LENGTH} characters or fewer.`);
  }
  if (author.length > MAX_AUTHOR_LENGTH) {
    // Surfaced in the composer's notice, so it names the field the way the
    // field's own label does: "Display name", not a second word for it.
    throw new TypeError(`A display name must be ${MAX_AUTHOR_LENGTH} characters or fewer.`);
  }

  return {
    id: options.id ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    author,
    body,
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
}

// The id of the composer's image-description error, referenced from the
// description input's aria-describedby while the error is showing.
export const IMAGE_DESCRIPTION_ERROR_ID = "post-image-alt-error";

// …and the post field's, which works the same way: the id joins the textarea's
// aria-describedby only while there is a sentence to point at.
export const POST_BODY_ERROR_ID = "post-body-error";

// What the composer says about a post that is over the budget, and the only
// place it is said. Both numbers, because neither is enough on its own: the
// counter beside the field already counts down to a negative, which tells a
// reader how far over they are and never what the limit was, and the hint above
// states the limit and never how long the post is. It opens with the field's own
// label ("Your post"), so the sentence is self-describing wherever it is read —
// out of the accessibility tree, out of a find-in-page hit, out of a colourless
// screen — and nothing in it depends on the counter going red.
export function overLengthPostMessage(length, max = MAX_POST_LENGTH) {
  return `Your post is ${length} characters — ${length - max} over the ${max} limit.`;
}

// Submit-time validation of the image description, deliberately independent of
// the textarea's `maxlength`: the attribute stops a key press, this stops a
// value that arrived any other way — a paste, a Paint handoff, a restored
// draft — and it is the check that actually decides whether a post is created.
// Nothing is required of a post that carries no image.
export function imageDescriptionProblem(value, { attached = false } = {}) {
  if (!attached) return null;
  const text = String(value ?? "").trim();
  if (!text) {
    // Says what the description is for in the terms the field's own help uses:
    // it is published with the post as visible text. A refusal that named only
    // the screen-reader audience would be the alt-only framing the field
    // stopped using, and neither promises the text is read aloud (#2976).
    return "Add a description of the image before posting: it is published as text with your post, so people who cannot see the image still know what it shows.";
  }
  if (text.length > MAX_IMAGE_ALT_LENGTH) {
    return `An image description must be ${MAX_IMAGE_ALT_LENGTH} characters or fewer. Remove ${text.length - MAX_IMAGE_ALT_LENGTH}.`;
  }
  return null;
}

// Reverse chronological order (newest first). Never mutates the input; ties fall
// back to input order via JS sort stability.
export function sortPostsNewestFirst(posts) {
  return [...posts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export const TIME_RANGES = Object.freeze({ hour: 60 * 60 * 1000, day: 24 * 60 * 60 * 1000, week: 7 * 24 * 60 * 60 * 1000 });

// Whether one post survives the two feed filters. Factored out of filterPosts
// because the composer's publish confirmation has to answer "is the post I just
// published on screen?" and there must be exactly one answer to that: the feed
// renders from this predicate and the confirmation asks this predicate. A second
// copy of the rule would drift, and the drift would show as a confirmation
// promising a card that is not there.
export function postMatchesFilters(post, { author = "all", range = "all", now = Date.now() } = {}) {
  if (author && author !== "all" && post?.author !== author) return false;
  const cutoff = TIME_RANGES[range] ? now - TIME_RANGES[range] : null;
  return cutoff === null || Date.parse(post?.createdAt) >= cutoff;
}

export function filterPosts(posts, { author = "all", range = "all", now = Date.now() } = {}) {
  return sortPostsNewestFirst(posts).filter((post) => postMatchesFilters(post, { author, range, now }));
}

// The one way this page words the two filters, so the heading, the sentence
// above the cards, and the no-match panel name a narrowed feed identically.
// The time clause is the time menu's own option text, read back off the control;
// the name clause is "by Ari", which is how People already words the same fact
// ("Showing 3 image posts by Ari") — one phrasing for one concept, both pages.
function filterClauses({ range = "", author = "" } = {}) {
  return [author ? `by ${author}` : "", range].filter(Boolean).join(" ");
}

// The heading above the post list. It read "All posts" in every state, so a
// reader who narrowed the feed to one display name, or to the past hour, still
// met a heading claiming every post was below it — and the heading is the
// accessible name of the whole feed panel, so that claim was also what a screen
// reader announced on entering the region.
//
// A noun phrase, not a sentence — it is a heading, and the summary below it is
// where the full sentence lives. It no longer says "All": the summary is now the
// page's one statement of how many of how many posts are showing, so a heading
// claiming "all" of anything beside it was a second, weaker telling of the same
// count.
//
// `shown` is the length of the array the cards are rendered from, never a second
// filter pass, which is what keeps the stated count and the visible cards the
// same number.
//
// It names the feed "Social feed" (#2698), the one name this site uses for it
// everywhere a page refers to it — the post page's route out and People's
// sentence about what it leaves out say the same two words. "Post feed" was a
// third name for the surface the nav calls Social, so a reader who arrived from
// either of those pages met a heading that matched neither.
export const DEFAULT_FEED_HEADING = "Social feed";

export function feedHeading({ shown = 0, range = "", author = "" } = {}) {
  const clauses = filterClauses({ range, author });
  const counted = shown === 0 ? "No posts" : `${shown} ${shown === 1 ? "post" : "posts"}`;
  return `${DEFAULT_FEED_HEADING}: ${clauses ? `${counted} ${clauses}` : counted}`;
}

// The sentence above the post list: how many posts are on screen, out of how
// many the feed holds, and which filters produced that number. Pure so the
// wording is tested without a browser; the caller supplies `range` and `author`
// as the *rendered* option text of the two filter controls, so the sentence and
// the closed menus cannot drift apart.
//
// `shown` is the length of the array the cards are rendered from — never a
// second filter pass — which is what keeps the stated count and the visible
// cards the same number, and `total` is the unfiltered feed, so a narrowed feed
// says what it is narrowed *from*. Without that denominator "Showing 2 posts"
// and "Showing all 2 posts" are the same sentence to a reader who cannot see
// the menus above it.
//
// It also carries the ordering, which is why the eyebrow that used to sit above
// the heading ("Post order: newest first") is gone: the page states the order
// once, in the sentence that already states the count, and the feed list points
// its aria-describedby here.
//
// An empty feed returns "", filtered or not, because neither empty screen is
// this sentence's to state. A never-posted feed is the empty panel's news, and a
// feed the filters emptied is the no-match panel's — and that panel is #feed-state,
// which is `role="status"`, so it is announced where it stands. This element is
// polite too, so composing the same two sentences here printed the dead end twice
// and read it out twice: "No posts by Ari from the past hour. Select Clear
// filters to see all 9 posts." above the panel saying exactly that, with the
// heading making it three. One state, one telling, and it is the telling that
// carries the control back out.
export function feedSummarySentence({ shown = 0, total = shown, range = "", author = "", examples = 0 } = {}) {
  const clauses = filterClauses({ range, author });

  if (shown === 0) return "";
  const counted = clauses
    ? `${shownPostsCount({ shown, total, filtering: true })} ${clauses}`
    : shownPostsCount({ shown });
  return `Showing ${counted}${examplePostsClause(shown, examples)}, newest first.`;
}

// The two words a post carries when it is invented, and the only place they are
// written. "The example posts" is already this site's name for its sample
// content — src/social.html, src/profile.html and src/post.html all say it — so
// one of them is an "Example post" and nothing here coins a second vocabulary.
export const EXAMPLE_POST_LABEL = "Example post";

// The one `source` a post a visitor published carries. The API stamps it
// server-side on every human write (src/social-posts-api.js) and nothing else
// writes it, so "not this value" is the whole test — and a record that reaches a
// renderer carrying no source at all is the static seed, which is invented.
// Defaulting an unknown source to "example" is the safe direction: the failure
// it prevents is a made-up post that reads as somebody's real one.
export const VISITOR_POST_SOURCE = "shiplog-web";

// What publishing makes public, in one wording for the three pages that show a
// published post: Social, People and the shared post page (#2734). Each page
// authors the two sentences into its own markup so they paint before any script
// runs, and tests/published-post-reach.test.js compares the bytes rather than
// the sense — a paraphrase on any one page is a reader reconciling three
// tellings of the same fact.
//
// Two sentences, because they answer two questions and one page can only answer
// one of them. Who can read it, and on what: this used to be said three ways —
// "anyone can read an image post you publish" on People, "anyone can read a
// post a visitor publishes" on the permalink, and "anyone who opens Social can
// read it, on any device or browser" inside Social's storage block — each in
// its own page's noun and point of view, which is three wordings of one fact a
// reader has no way to tell apart.
export const PUBLISHED_POST_REACH = "Anyone can read a published post, on any device or browser.";
// And whether it can be taken back. Social's composer and People's helper
// already stated this in the same bytes (#2484, #2648); it now also stands on
// the permalink, which is the page a forwarded link lands a reader on and the
// one place the question is asked about a post somebody else published.
//
// The reporting clause is not in it. It used to close the sentence as "and
// anyone can select Report post on it", which is true beside Social's composer
// and People's route into it and true of exactly one of the permalink's four
// states: src/post-page.js draws that button only on a loaded post. So the
// clause stayed on the two pages where it holds unconditionally, as its own
// sentence, and this one says the part that is true of a published post
// everywhere.
export const PUBLISHED_POST_TERMS = "A published post is public and cannot be edited or deleted by the person who published it.";

export function isExamplePost(post) {
  return post?.source !== VISITOR_POST_SOURCE;
}

export function countExamplePosts(posts) {
  return (posts ?? []).filter((post) => isExamplePost(post)).length;
}

// How many of the posts on screen are invented, as a clause inside the sentence
// that already states how many there are. One clause rather than a second
// sentence, because the summary line is the page's one statement of what the
// load produced and the order it is in — a second sentence beside it would be a
// second place to keep "newest first" out of.
//
// Three shapes and no fourth: none (say nothing — the blanket caveat above the
// feed already covers a screen with no invented posts on it), all of them, and a
// mixed screen. The nouns agree with the figures they follow, so no state of
// this feed can read "1 posts" or "all example post".
export function examplePostsClause(shown = 0, examples = 0) {
  if (examples <= 0) return "";
  if (examples >= shown) return examples === 1 ? ", an example post" : ", all example posts";
  return `, including ${examples} example post${examples === 1 ? "" : "s"}`;
}

// How many posts are showing, in the one shape this page states it in — and the
// only place that shape is decided. Unfiltered there is nothing to be shown out
// of, so it is the single total; with either filter set it is "3 of 12 posts",
// the number on screen first and what it was narrowed from behind it.
//
// The noun is written once and agrees with the figure it follows: the total when
// there is a denominator ("1 of 1 post", "1 of 12 posts"), the shown count when
// there is not ("1 post"). It used to read "1 posts of 12" beside the heading —
// the same fact in a second word order, with the plural fixed — because the
// heading's count and this sentence's count were spelled in two different files'
// worth of string building. Both call sites now spell it here.
export function shownPostsCount({ shown = 0, total = shown, filtering = false } = {}) {
  const noun = (count) => (count === 1 ? "post" : "posts");
  return filtering ? `${shown} of ${total} ${noun(total)}` : `${shown} ${noun(shown)}`;
}

// The two sentences of the no-match dead end, and the only place they are said:
// the panel below the feed. A filter combination that matches
// nothing used to render the never-posted panel — "No posts on Social yet." —
// which told a reader the feed was empty when in fact it was full and their own
// two menus were hiding it. These say the opposite, in the menus' own words:
// what excluded the posts, and how many are waiting behind the filters.
//
// Plain sentences, not a colon and a list of set filters: "No posts match these
// filters: Ari · from the past hour." asked a reader to parse a field before
// they could read the news. The clauses are the same ones the heading and the
// summary use, so the three cannot drift apart.
//
// The way out names the control by the exact words on it — CLEAR_FILTERS_LABEL
// is what the button renders — rather than describing the act ("clear the
// filters"), so a reader can look for the thing they were just told to press.
export function noMatchMessage({ range = "", author = "" } = {}) {
  const clauses = filterClauses({ range, author });
  return clauses ? `No posts ${clauses}.` : "No posts match these filters.";
}

export function noMatchGuidance(total = 0) {
  return `The current filters produced zero matches. Select ${CLEAR_FILTERS_LABEL} to see all ${total} ${total === 1 ? "post" : "posts"}.`;
}

export const CLEAR_FILTERS_LABEL = "Clear filters";

// The filter row's own line, and the only place its three shapes are decided.
// The row used to state its condition twice in two vocabularies and leave a gap
// between them: a sentence appeared while the menus were shut and vanished the
// moment they worked, so a settled feed's controls said nothing at all about
// what they were set to and a reader had to infer "nothing is filtered" from a
// fill on a button. Dimming is the signal a low-vision reader is least likely to
// get, and a menu is closed over its own answer.
//
// Three shapes, mutually exclusive:
//   shut     — the wait, for BOTH menus at once (FEED_FILTERS_UNAVAILABLE_HINT).
//   open     — nothing set, said plainly, which is also exactly when Clear
//              filters has nothing to do and is `disabled`.
//   open     — the filters that are set, named in the menus' own option text.
//
// The clauses come from filterClauses, the same function the heading, the
// summary and the no-match panel word a narrowed feed with, and the caller reads
// them off the rendered options — so this line cannot name a display name or a
// time range in words the control beside it does not use.
//
// No count and no ordering: the summary sentence below the toolbar owns both,
// and this line is deliberately outside the list panel so that it can only ever
// describe the controls it sits with.
export const NO_FILTERS_APPLIED = "No filters applied.";

// THE WAIT, SAID ONCE FOR THE WHOLE ROW (#2611). The row used to answer "when
// can I use this?" twice, a line apart and in near-identical words: "Filter
// posts by display name becomes available when posts finish loading." directly
// above "Filter posts by posting time becomes available when posts finish
// loading." Two sentences, one fact, and a reader who had read the first
// learned nothing from the second except that they had to read it.
//
// So one sentence names both menus. It is a claim about the CONTROLS, not about
// their contents, which is what keeps it true of both: the display-name menu is
// empty until posts land and the time menu ships its four windows in the
// markup, but both carry `disabled` until the fetch answers, and both stop
// carrying it at the same moment. That distinction is why #2001 struck the time
// menu out of the old sentence — it promised a reader CHOICES they could
// already read — and saying the filter becomes available rather than its
// options do is the same rule kept, for both menus at once.
//
// It names each menu in that menu's own label ("Filter posts by display name",
// "Published"), so a reader matches the sentence to the controls above it
// without translating. And it waits in the status region's word — "loading",
// FEED_LOADING_LINE below — so the row and the feed spell one open fetch one way.
//
// What the time ranges measure is no longer part of this: it is true whether or
// not the menu is operable, so it stays on the time menu's own line in every
// state (timeFilterHintLine).
export const FEED_FILTERS_UNAVAILABLE_HINT =
  "The display-name and Published filters become available when posts finish loading.";

export function filterStatusLine({ available = true, range = "", author = "" } = {}) {
  if (!available) return FEED_FILTERS_UNAVAILABLE_HINT;
  const clauses = filterClauses({ range, author });
  return clauses ? `Filtered to posts ${clauses}.` : NO_FILTERS_APPLIED;
}

// The time menu's own line, and the only thing it says (#2562, #2611). The row
// said which filters were set and why they were shut, and left the one thing a
// reader cannot work out from a closed menu unsaid: what a window measures.
// "From the past 24 hours" can be read as yesterday, as the calendar day, or as
// the 24 hours before the moment it is chosen, and only the last one is true.
//
// One shape, not two. This line used to carry a second availability sentence
// while the fetch was open — the display-name line's sentence with this menu's
// label in it — which put two near-identical waits one line apart at the foot
// of the row. The wait is now the row's, said once by the line above
// (FEED_FILTERS_UNAVAILABLE_HINT), and this line answers the question that one
// does not: what a window is counted from. That answer is true of a shut menu
// and of a working one, which is why it no longer has a loading shape and why
// the menu points at it from the markup in every state.
//
// It says "published", the label's word, and quotes one option exactly as the
// menu spells it, because a description that paraphrases the thing it describes
// asks a reader to match two wordings. It used to say "publication-time window"
// (#2993), a phrase no card or control uses. The example is the week with a
// clock time in it: a concrete moment shows the range ends now, not at
// midnight, which is the misreading a calendar-shaped range invites.
export const TIME_FILTER_WINDOW_HINT =
  "Each range counts back from the moment you choose it: “From the past 7 days” at 3 p.m. on a Friday shows posts published since 3 p.m. the Friday before.";

export function timeFilterHintLine() {
  return TIME_FILTER_WINDOW_HINT;
}

// ---------------------------------------------------------------------------
// The publish confirmation's words. Pure, so the sentence a reader hears after
// publishing is tested without a browser.
//
// The confirmation names the post rather than saying "post published": a reader
// who publishes twice in a row, or who publishes while a filter is on, needs to
// know WHICH post landed. Its own words are the only name a post has, so they
// are the name, quoted and shortened to a scannable opening, not repeated whole.
// ---------------------------------------------------------------------------
const MAX_CONFIRMED_CAPTION = 60;

export function publishedPostLabel({ body = "", author = "" } = {}) {
  const caption = String(body ?? "").trim().replace(/\s+/g, " ");
  const short = caption.length > MAX_CONFIRMED_CAPTION
    ? `${caption.slice(0, MAX_CONFIRMED_CAPTION - 1).trimEnd()}…`
    : caption;
  return `Published “${short}” as ${author}.`;
}

// Three live states, three words, each carried by the label rather than by the
// wash behind it: blue on this site is already both a series hue and the
// selection accent, so a state told in colour alone is told in a colour that
// means three other things. The chips are the shipped detail-state chips — a
// filled wash, as the design system requires of a state that is happening now,
// and no new custom property or palette entry.
export const PUBLISH_STATE_WORDS = Object.freeze({
  pending: "Publishing",
  filtered: "Hidden by filters",
  failed: "Not published",
});
export const FILTERED_OUT_NOTE = "Your current filters hide this post from the feed below.";
export const REVEAL_CONTROL_LABEL = "Clear filters and show this post";
export const NO_IMAGE_NOTE = "This post carries no image, so it appears on Social only.";

// The one thing the receipt says when it cannot say the usual thing. A publish
// that landed is still news, so the confirmation keeps its opening sentence and
// only drops what it cannot back: without a usable id there is no address for
// this one post, and the feed below is where it is. Nothing is offered in the
// link's place — no empty href, no "#", no control that would copy a URL with no
// post in it — because a link that goes nowhere costs a reader more than the
// sentence that says there is no link.
export const PERMALINK_UNAVAILABLE_NOTE = "This post has no link of its own to open, so find it in the feed below.";
export const PUBLISH_FAILED_NOTE = "Your post, image, and image description are still in the composer, exactly as you left them.";

// #2370. The composer validates in page code (the form is `novalidate`): an
// empty post is refused with this sentence, every refusal is listed under the
// summary title, and a publish that lands after the draft was edited says the
// edits were kept instead of emptying them.
export const BLANK_POST_MESSAGE = "Your post is empty. Write something to publish.";
export const ERROR_SUMMARY_TITLE = "Your post was not published";
export const DRAFT_KEPT_NOTE = "What you changed after pressing Publish post is still in the composer.";

// …and the sentence that says what to do with them. Said only where it is true:
// a publish the server refused can be sent again unchanged, so this names the
// control that sends it. The composer's own refusals — a blank post, a
// missing image description — do not get it, because pressing the same button
// again without fixing the field would fail the same way.
export const PUBLISH_RETRY_NOTE = "Use Retry publishing post to send the same post again.";
export const PUBLISH_RETRY_LABEL = "Retry publishing post";

// #2577. The state between the press and the outcome. The button relabels itself
// to "Publishing…", but that is a label change on the element the reader's own
// focus is already sitting on, and assistive technology announces those
// inconsistently — so the attempt is stated in words too, in the region both
// outcomes are stated in. It says the one thing a reader pressing again wants to
// know: the second press costs nothing, because the handler drops it.
export const PUBLISH_IN_PROGRESS_NOTE = "Your post is on its way to Social. Pressing Publish post again sends nothing while this one is out, and your draft stays in the composer until it lands.";

// The label said "(required with an image)" and nothing said what the
// requirement does, so the one refusal that is entirely this page's own — the
// browser has no opinion about this field — happened without being announced.
// Written in the post hint's sentence, clause for clause: what stops, what is
// asked of you, and that nothing is published. The two now read alike, so a
// reader who has met one already knows the shape of the other.
//
// Only the empty case reaches the notice. An over-long description has been
// announcing itself the whole time it was being typed — the field's own counter
// is a live region counting down past zero — so repeating it here would be the
// second telling of news the reader already has.
export const IMAGE_DESCRIPTION_REFUSAL_NOTE = "Publish post stops on an empty image description — this form asks you to describe the image, and nothing is published.";

export function normalizeApiPosts(payload) {
  if (!Array.isArray(payload?.posts)) return [];
  return payload.posts.flatMap((post) => {
    if (!post || typeof post.id !== "string" || !post.id.trim()
      || typeof post.author_id !== "string" || !post.author_id.trim()
      || typeof post.agent_name !== "string" || !post.agent_name.trim()
      || typeof post.title !== "string" || !post.title.trim()
      || typeof post.content !== "string" || !post.content.trim() || post.content.length > 10000
      || typeof post.created_at !== "string" || Number.isNaN(Date.parse(post.created_at))) return [];
    const normalized = {
      id: post?.id,
      author: post?.agent_name,
      title: post?.title,
      body: post?.content,
      createdAt: post?.created_at,
    };
    return [normalized];
  });
}

export function normalizeSocialApiPosts(payload) {
  if (!Array.isArray(payload?.posts)) return [];
  return payload.posts.flatMap((post) => {
    if (!post || typeof post.id !== "string" || !post.id.trim()
      || typeof post.author !== "string" || !post.author.trim() || post.author.length > MAX_AUTHOR_LENGTH
      || typeof post.content !== "string" || !post.content.trim() || post.content.length > MAX_POST_LENGTH
      || typeof post.timestamp !== "string" || Number.isNaN(Date.parse(post.timestamp))
      || typeof post.source !== "string" || !post.source.trim()) return [];
    const normalized = { id: post.id, author: post.author, body: post.content, createdAt: post.timestamp, source: post.source };
    // An image is optional and *never* load-bearing: a post whose image fails
    // validation still renders as a caption-only card rather than disappearing.
    const image = normalizeImage(readImageFields(post));
    if (image) normalized.image = image;
    return [normalized];
  });
}

// The durable API is text-only today (migrations/0003_social_posts.sql). These
// readers accept both the nested `image` object the demo seed uses and the flat
// `image_*` columns the API would most likely grow, so the feed can display
// image posts the moment either shape starts arriving.
function readImageFields(post) {
  if (post.image && typeof post.image === "object") return post.image;
  return { src: post.image_url, alt: post.image_alt, width: post.image_width, height: post.image_height };
}

// Only same-origin, root-relative asset paths are renderable. The site ships
// `img-src 'self' data:` (src/_headers), so a remote URL would be blocked at
// load time anyway — and accepting one would let a post turn every reader's
// browser into a third-party request. Rejecting here keeps the failure visible
// in one place instead of as a silent console error per card.
export function normalizeImage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const src = typeof raw.src === "string" ? raw.src.trim() : "";
  const alt = typeof raw.alt === "string" ? raw.alt.trim() : "";
  // A post can carry a described image and no source to fetch: a row whose blob
  // expired, a write that stored the description and lost the upload. Dropping
  // the whole field here used to render that post as a plain text post, which
  // deletes the one thing still true about it — somebody published a picture,
  // described it, and the picture is not there. So the claim survives with an
  // empty `src`, and every renderer draws the unavailable block instead of an
  // <img> (see renderMedia below, src/profile.js, src/post-detail.js).
  //
  // The description is what makes it a claim. A row with no source and no
  // description says nothing an empty frame could honestly stand for, and the
  // flat-column reader above hands this function `{src: undefined, ...}` for
  // every text-only post in the feed — so without that test, every text post on
  // Social would claim a missing image. Dimensions are dropped: there is no
  // image to reserve a box for.
  if (!src) return alt ? { src: "", alt } : null;
  if (!isSameOriginAssetPath(src)) return alt ? { src: "", alt } : null;

  const image = { src, alt };
  // Intrinsic dimensions are optional but reserve layout space when present, so
  // a slow image cannot shove the caption below it down the page.
  const width = positiveInteger(raw.width);
  const height = positiveInteger(raw.height);
  if (width && height) Object.assign(image, { width, height });
  return image;
}

function positiveInteger(value) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isInteger(number) && number > 0 && number <= 20000 ? number : null;
}

// A single leading slash, then a conservative path alphabet. This rejects
// protocol-relative "//host/x.png", any scheme (http:, data:, javascript:),
// backslashes, whitespace, control characters, and "../" traversal.
function isSameOriginAssetPath(value) {
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("..")) return false;
  return /^\/[A-Za-z0-9._~\-/]+$/.test(value);
}

// Character-budget state for the live counter. `remaining` can go negative so
// the UI can warn before createPost/maxlength would hard-stop the input.
export function counterState(text, max = MAX_POST_LENGTH) {
  const length = String(text ?? "").length;
  const remaining = max - length;
  return {
    length,
    remaining,
    empty: length === 0,
    over: remaining < 0,
    // "Near" the limit: last ~10% of the budget, so the counter can escalate
    // visually before the user hits the wall.
    near: remaining >= 0 && remaining <= Math.ceil(max * 0.1),
  };
}

// ---------------------------------------------------------------------------
// Rendering layer. Everything below touches the DOM and runs in the browser;
// the pure core above is what the unit tests cover. Text is always written via
// textContent / text nodes (never HTML strings) — no user-generated HTML.
// ---------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// One drawing for every refusal the composer shows beside a field — the post
// that is too long, the image description that is empty, the file this field
// will not take. Text plus a mark, never a colour on its own: the ⚠ is the
// message's first character and the band down its edge is a border, not a tint.
// The mark is hidden from assistive tech, because the sentence beside it already
// says what is wrong. Exported so src/social-page.js, which owns the file
// picker, draws its refusal identically rather than growing a second shape for
// the same thing.
export function renderFieldError(node, message) {
  const mark = el("span", "field-error-mark", "⚠");
  mark.setAttribute("aria-hidden", "true");
  node.replaceChildren(mark, el("span", "field-error-text", message));
  node.hidden = false;
}

function formatDateTime(iso) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

// Two-letter initials for the avatar chip. Purely decorative (aria-hidden); the
// author name is always announced from the byline text.
function initials(author) {
  const parts = author.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length >= 2
    ? parts[0][0] + parts[parts.length - 1][0]
    : (parts[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "?";
}

// The image tile. Three visual states, driven by one data attribute so CSS owns
// the appearance and JS only owns the transition:
//   loading → a reserved, shimmering placeholder (no layout shift on arrival)
//   ready   → the image
//   error   → an inline "image unavailable" note; the caption still carries the
//             post, so a dead asset degrades the card instead of breaking it.
//
// A post that carries a description and no source reaches `error` without ever
// passing through `loading`: there is nothing to request, so there is nothing to
// wait for, and a shimmer promising an arrival would be a lie told on every
// render. It is the same node and the same words as a source that died — the
// block below is built once, before the branch, so the two states cannot differ.
function renderMedia(image, description) {
  const frame = el("div", "post-media");

  // When the image dies, its description is the only thing left that says what
  // was there — so the fallback keeps it rather than discarding it with the
  // element. It takes `description.alt`, not the raw `image.alt`: a legacy row
  // written before descriptions were required used to fall through to a bare
  // "Image unavailable." with nothing under it, and the shared read-path
  // fallback has a real sentence for that case.
  //
  // Both paragraphs take .media-fallback-text, the class this frame already owns
  // for text standing in for a picture (src/styles.css, src/social-states.css):
  // no new rule, and the sentence wraps and clamps the way the description does.
  const fallback = renderImageUnavailable("post-media-fallback", description.alt, {
    textClassName: "media-fallback-text",
    lineClassName: "media-fallback-text",
  });

  if (!image.src) {
    frame.dataset.state = "error";
    frame.append(fallback);
    return frame;
  }

  frame.dataset.state = "loading";

  const img = document.createElement("img");
  img.className = "post-image";
  // A supplied alt always wins. A post that carries none is a row written
  // before a description was required, and it still gets a real alt from the
  // shared read-path fallback (src/image-description.js) — never alt="", which
  // would quietly file the image as decoration.
  img.alt = description.alt;
  img.loading = "lazy";
  img.decoding = "async";
  if (image.width && image.height) {
    img.width = image.width;
    img.height = image.height;
  }

  fallback.hidden = true;

  const settle = (state) => {
    // Failure is terminal: a queued load must not hide the textual fallback.
    if (frame.dataset.state === "error") return;
    frame.dataset.state = state;
    fallback.hidden = state !== "error";
    if (state === "error") img.remove();
  };
  img.addEventListener("load", () => settle("ready"), { once: true });
  img.addEventListener("error", () => settle("error"), { once: true });
  // A cached image can already be decoded before the listeners above attach.
  // Attach first so a cached failure can remove the image permanently.
  frame.append(img, fallback);
  img.src = image.src;
  if (img.complete) settle(img.naturalWidth > 0 ? "ready" : "error");
  return frame;
}

// The image and the description the poster wrote, as figure and figcaption.
// The description is announced once, through alt: the visible figcaption is the
// identical string, so the shared helper draws it aria-hidden rather than tied
// to the image with aria-describedby, which read the sentence twice. Only where the poster wrote
// one — imageDescription() synthesizes an alt for a legacy row, and that row
// keeps the missing-description note instead of a caption claiming otherwise.
function renderPostFigure(image, description, index) {
  const figure = el("figure", "post-figure");
  figure.append(renderMedia(image, description));
  if (description.missing) {
    figure.append(renderDescriptionNote());
    return figure;
  }
  const caption = renderImageDescriptionText(description.alt, {
    tagName: "figcaption",
    className: "post-image-description",
    labelClassName: "post-image-description-label",
    textClassName: "post-image-description-text",
  });
  caption.id = `post-${index}-image-description`;
  figure.append(caption);
  return figure;
}

function renderPostCard(post, { index, onReport = null }) {
  const item = el("li");
  const article = el("article", "post-card");
  article.dataset.postId = post.id;

  const header = el("header", "post-head");
  const avatar = el("span", "post-avatar", initials(post.author));
  avatar.setAttribute("aria-hidden", "true");

  // Every byline is a shareable route to that exact display name on People.
  const image = normalizeImage(post.image);
  const byline = el("div", "post-byline");
  const author = el("a", image ? "post-author detail-author-link" : "post-name detail-author-link", post.author);
  author.href = profileHref(post.author);
  // Ids are minted from the render index, never from post.id — a post id is
  // arbitrary text and must not be spliced into an id/IDREF list.
  author.id = `post-${index}-author`;
  byline.append(author);
  // Formatted once and read three times: by the time element below, by this
  // card's two controls' accessible names. A second call would be a second
  // chance for the words a reader hears to drift from the words on the card.
  const when = formatDateTime(post.createdAt);
  const time = el("time", "post-date", when);
  time.dateTime = post.createdAt;
  byline.append(time);
  // Which posts are invented, said on the post rather than only in the caveat
  // above the feed. Two words, in the badge shape this site already marks an
  // example record with (.badge-example — Decisions and Releases print it), and
  // only on a post that is one: a post a visitor published carries no marker at
  // all, because an empty or hidden one beside real content is a distinction a
  // reader cannot see. It sits in the byline, after the time and before the
  // post content, so it travels with the post's provenance rather than with
  // the card's actions — and it never joins the card's accessible name.
  if (isExamplePost(post)) byline.append(el("span", "badge badge-example", EXAMPLE_POST_LABEL));

  header.append(avatar, byline);
  // One reading order on every surface (#2814): who posted and when, what they
  // wrote, the image, its description, then the card's actions. DOM order, so a
  // keyboard or screen-reader reader meets the hierarchy a sighted one sees.
  article.append(header);
  if (post.title) article.append(el("h3", "post-title", post.title));
  const textId = `post-${index}-text`;
  const body = el("p", image ? "post-caption" : "post-body", post.body);
  body.id = textId;
  article.append(body);
  if (image) {
    article.classList.add("post-card-media");
    article.append(renderPostFigure(image, imageDescription({ ...post, image }), index));
    // Keep the descriptive onward link after the image in natural Tab order.
    const people = el("a", "post-people", peopleImagePostsLabel(post.author));
    people.href = profileHref(post.author);
    article.append(people);
  }
  // The card's own way into the post, last in the card so the action follows the
  // picture and the words it acts on. A plain anchor in the link shape the
  // Releases index already uses for the same job — a row that summarises a
  // record, and one named link out of it to that record's own page.
  //
  // Named by the action, not by the post: every card prints the same two words,
  // and the sentence in the hero prints them too, so a reader who is told to
  // "Select Open post" is looking for the words that are actually on screen.
  // The post it opens is said by aria-describedby rather than by folding the
  // body into the link's name — the card's text is already on the page and
  // reading it twice into one accessible name is how a name stops being one.
  //
  // Which post it opens is in the name too, after those two words and only for
  // the ear: a feed of twelve cards used to offer twelve controls named "Open
  // post" and nothing else, so a reader moving control to control heard one
  // choice repeated and had to leave the list to tell them apart. The hidden
  // half says who published the post and when — the card's own byline, the same
  // formatted string the time element above prints — so the name identifies the
  // post without the body being read into it a second time. Hidden in the shared
  // .visually-hidden utility (src/styles.css), never with `hidden` or
  // aria-hidden, both of which would take the words back out of the name.
  const open = el("a", "release-detail-link", OPEN_POST_LABEL);
  open.href = postDetailHref(post.id, post.author);
  open.setAttribute("aria-describedby", textId);
  const identity = postIdentitySuffix(post.author, when);
  if (identity) open.append(el("span", "visually-hidden", identity));
  article.append(open);
  // After Open post, because it asks about the post the reader has just read
  // (src/post-report.js). Drawn only where a page mounted the report panel, so
  // no card offers a button that opens nothing.
  if (onReport) article.append(renderReportButton(post, when, onReport));
  item.append(article);
  return item;
}

// Placeholder cards for the first load. They reserve the real card hierarchy —
// author and time, post text, an optional image, then the post action — rather
// than turning every pending record into the same large grey rectangle. There
// are no links or controls in here, and no card claims to be a particular post:
// how many are drawn is a layout choice, not a count this page has fetched.
//
// Still out of the accessibility tree. #feed-status announces the state in one
// sentence, and three placeholders reading themselves out after it would be the
// same news three more times — plus a post count that is not yet a fact. The
// post permalink's skeleton (src/post-detail.js) waits the same way.
function renderSkeleton(container, count = 3) {
  const list = el("ol", "post-grid post-grid-skeleton");
  list.setAttribute("role", "list");
  list.setAttribute("aria-hidden", "true");
  list.setAttribute("inert", "");
  for (let index = 0; index < count; index += 1) {
    const item = el("li");
    const card = el("div", "post-card post-card-skeleton");
    const head = el("div", "post-head skeleton-post-head");
    const byline = el("div", "post-byline skeleton-byline");
    byline.append(el("div", "skeleton-line skeleton-line-author skeleton-line-short"),
      el("div", "skeleton-line skeleton-line-date skeleton-line-short"));
    // The avatar keeps .post-avatar's 38px circle and does not also take
    // .skeleton-line, whose 13px height wins on source order and would shrink
    // the reserved head row to a quarter of the height the real card needs.
    head.append(el("div", "post-avatar skeleton-avatar"), byline);
    const copy = el("div", "skeleton-copy");
    copy.dataset.loadingRegion = "text";
    copy.append(el("div", "skeleton-line"), el("div", "skeleton-line"),
      el("div", "skeleton-line skeleton-line-short"));
    const action = el("div", "skeleton-line skeleton-line-short skeleton-line-action");
    if (index % 2 === 0) {
      card.classList.add("post-card-media");
      const media = el("div", "skeleton-media");
      media.dataset.loadingRegion = "image";
      head.dataset.loadingRegion = "metadata";
      action.dataset.loadingRegion = "action";
      card.append(head, copy, media, action);
    } else {
      head.dataset.loadingRegion = "metadata";
      action.dataset.loadingRegion = "action";
      card.append(head, copy, action);
    }
    item.append(card);
    list.append(item);
  }
  container.append(list);
}

// Every one of these states names Social. "No posts yet" on its own could be any
// list on the site; a reader who arrived from the nav needs the empty screen to
// confirm which of the two feeds they are looking at.
//
// A `noMatch` is passed only when filters are hiding posts, so its absence is
// what "the feed itself is empty" means. The two are different news, say
// different words, and get different actions: nothing published yet invites a
// first post; a filtered-out feed is already full, so it names what excluded the
// posts and hands over the one control that brings them back.
//
// THE ONE INVITATION, AND WHAT IT IS FOR (#2506). This is the only state on the
// page that offers publishing in words, because it is the only state where
// publishing is what the screen is missing. So it says what publishing DOES
// rather than repeating the label on the button below it: "Write a post, or
// create an image in Paint first." was the button's own words followed by a
// second step, which told a reader what to press twice over and what they would
// get never. A first-time visitor reading an empty feed needs to know that a
// post they write lands here and stays public — Social's posts are durable and
// shared, not drafts kept in this browser — and that is the fact the sentence
// now carries.
//
// Paint is not named here any more. The hero offers it and the composer offers
// it beside the field an image is attached to, which is where it is actually
// needed; naming it in the empty panel made this a two-step instruction in the
// one place a reader has only one thing to do.
const NO_POSTS_GUIDANCE = "Publish the first post and it appears here for anyone who visits.";

// One wait, one sentence — on this page. Social used to describe it twice at
// once: a visible line ("Loading posts…") beside a live region that said
// something else ("Connecting to the Social feed…"). A reader saw two claims and
// a screen reader heard two; neither was more true than the other. The waiting
// feed now uses one short status in the static markup and the panel that replaces
// it. src/social.html carries it for the frame before hydration, so a change here
// is a change in two files.
//
// AND ONE CLAIM (#2506). The sentence used to run on into "Select Write a post."
// — an invitation standing in the one state where the page cannot yet say
// whether there is anything to invite anyone into, and the same invitation
// NO_POSTS_GUIDANCE above makes properly once the fetch has answered. A reader
// who met the empty feed therefore read the offer twice, and a reader whose
// feed turned out to be full read it for no reason at all. A wait states the
// wait. The offer belongs to the empty state, where it can also say what
// publishing gets you.
//
// The verb is the one the filter row waits with (FEED_FILTERS_UNAVAILABLE_HINT
// above) and the one People waits with, so the two lines a loading Social shows
// describe one fetch in one word.
//
// People is not one of them. It waits on the same fetch but shows one display
// name's image posts, so it says that instead (loadingSummaryText,
// src/profile.js); this sentence stays Social's.
export const FEED_LOADING_LINE = "Posts are loading.";

// The connection line under the filters, on Social and on People, from one
// source so the same fact never gets two phrasings. `noun` is the only
// difference between the pages: Social shows posts, People shows one display
// name's image posts.
//
// What each state says is what the reader gets, or what to do about not getting
// it. "Live updates" is gone from all three: it named a mechanism and left a
// first-time visitor to guess what the mechanism did for them, and while the
// first fetch was open "Connecting to live updates…" ran as a second in-progress
// line beside the one that already said the feed was loading
// (FEED_LOADING_LINE here, loadingSummaryText in src/profile.js). So the
// connecting sentence states the promise instead and says nothing about the
// load; "live" is settled and takes no ellipsis; "degraded" is one sentence
// carrying both the consequence and the action, for a first failure and a
// dropped connection alike, because a reader who cannot get new posts needs the
// same thing either way.
//
// The two pages carry the connecting sentence in their static markup for the
// frame before hydration (src/social.html, src/profile.html), so a change here
// is a change in three files.
export function connectionStatusLine(state, noun = "posts") {
  if (state === "live") return `New ${noun} appear here without reloading the page.`;
  if (state === "degraded") return `New ${noun} will not appear here, so reload the page to see the latest.`;
  return `New ${noun} will appear here on their own.`;
}

// Posts always win over a pending or failed refresh: one failed ten-second poll
// must not blank a feed the reader could already see. Social adds one rule to
// the shared machine: an answered, empty response under active filters still
// offers Clear filters. Every Social render and its chrome use this decision.
export function socialFeedPhase({ state = "ready", ...counts } = {}) {
  if (state === "ready" && counts.visible === 0 && counts.filtering) return "filtered-empty";
  return feedPhase({ state, ...counts });
}

export function renderPosts(container, posts, options = {}) {
  const { noMatch = null, state = "ready", statusRegion = container, onRetry = null, onPublish = null, onReport = null } = options;
  const ordered = sortPostsNewestFirst(posts);
  container.replaceChildren();
  container.setAttribute("aria-busy", state === "loading" && ordered.length === 0 ? "true" : "false");
  if (statusRegion !== container && state === "error") {
    renderFeedStatus(statusRegion, {
      state: "error", label: "Social feed update failed",
      text: "Showing the posts already loaded.",
      detail: "Your filters and anything in the composer are unchanged. Retry loading newer posts.",
      actionLabel: "Retry loading Social posts", onAction: onRetry,
    });
  } else if (statusRegion !== container) {
    statusRegion.replaceChildren();
    statusRegion.hidden = false;
  }

  // One decision, taken by the Social machine, so the status region below and
  // the count, filters, and connection line in mountSocialFeed cannot disagree
  // about which of the five states this render is in.
  const phase = socialFeedPhase({
    state,
    total: noMatch ? noMatch.total : ordered.length,
    visible: ordered.length,
    filtering: Boolean(noMatch),
  });

  if (phase !== "loaded") {
    if (phase === "loading") {
      renderSkeleton(container);
      renderFeedStatus(statusRegion, {
        state: "loading", label: "Social feed loading", text: FEED_LOADING_LINE,
        append: statusRegion === container,
        // src/social.html's #feed-state is itself `role="status"`, polite and
        // atomic, and it is the node this panel is drawn into. It already says
        // the wait; a panel that claimed the role again would nest one live
        // region inside another and announce one open fetch twice.
        quiet: statusRegion !== container,
      });
      return;
    }
    if (phase === "failed") {
      const panel = renderFeedStatus(statusRegion, {
        state: "error",
        label: "Social feed error",
        text: "Social posts could not be loaded.",
        detail: "Your filters and anything in the composer are unchanged. Retry loading the feed.",
        actionLabel: "Retry loading Social posts",
        onAction: onRetry,
        append: statusRegion === container,
      });
      panel.classList.add("empty-state", "empty-state-error");
    } else if (phase === "filtered-empty") {
      // The filtered dead end. Its own words, its own label, and — unlike every
      // other state on this page — its own control, because this is the one
      // empty screen the reader can undo from where they are standing. A real
      // <button> (the shared status builds one whenever an action can run),
      // after the message in DOM order, so Tab from the message reaches it.
      const panel = renderFeedStatus(statusRegion, {
        state: "filtered", heading: true,
        label: "Social filter result",
        text: noMatchMessage(noMatch),
        detail: noMatchGuidance(noMatch.total),
        actionLabel: CLEAR_FILTERS_LABEL,
        onAction: noMatch.onClear,
        append: statusRegion === container,
      });
      panel.classList.add("empty-state", "empty-state-filtered");
    } else {
      const panel = renderFeedStatus(statusRegion, {
        state: "empty", heading: true,
        label: "Social feed status",
        text: "No posts on Social yet.",
        detail: NO_POSTS_GUIDANCE,
        actionLabel: COMPOSE_POST_LABEL,
        onAction: onPublish,
        append: statusRegion === container,
      });
      panel.classList.add("empty-state");
    }
    return;
  }

  // A failed refresh keeps its Retry panel beside the posts it left on screen.
  if (statusRegion !== container && state !== "error") {
    statusRegion.replaceChildren();
    statusRegion.hidden = true;
  }

  // `role="list"` is explicit because the grid removes list-style, which drops
  // list semantics in some Safari/VoiceOver combinations.
  const list = el("ol", "post-grid");
  list.setAttribute("role", "list");
  ordered.forEach((post, index) => {
    list.append(renderPostCard(post, { index, onReport }));
  });
  container.append(list);
}

// The composer's image-description field: its requirement marker, its remaining
// -character counter, and its refusal state. It lives here rather than in the
// page wiring because the refusal is what decides whether a post is created,
// and that decision is testable without a file picker or a FileReader.
//
// The counter is the post field's counter — same counterState math, same
// "Characters remaining:" wording, same near/over classes — pointed at a
// different budget. There is deliberately no second mechanism.
//
// It also says what Publish post is still waiting for (#2294): while an image
// is attached and this field is empty, the step is written beside the button
// and named by its aria-describedby, and both go when either stops being true.
// Empty post content is also named here. These requirements describe the press
// without disabling it; submit still focuses the first invalid field.
export const PUBLISH_REASON_ID = "post-publish-reason";
export const PUBLISH_REASON = "Fill in the required image description before you publish.";

export function mountImageDescription(root) {
  const input = root.querySelector("#post-image-alt");
  const marker = root.querySelector("#post-image-alt-required");
  const errorNode = root.querySelector("#post-image-alt-error");
  const counter = root.querySelector("#post-image-alt-counter");
  const submit = root.querySelector("#post-submit");
  const reason = root.querySelector(`#${PUBLISH_REASON_ID}`);
  const body = root.querySelector("#post-body");
  // The description the field carries when nothing is wrong. The error id is
  // added to it only while the error is showing: a hidden node named by
  // aria-describedby is still read, so leaving it there permanently would
  // announce a failure that has not happened.
  const described = input?.getAttribute("aria-describedby") ?? "";
  let attached = false;

  const updateCounter = () => {
    if (!counter || !input) return;
    const state = counterState(input.value, MAX_IMAGE_ALT_LENGTH);
    counter.textContent = `${state.remaining}`;
    counter.classList.toggle("over", state.over);
    counter.classList.toggle("near", state.near);
  };

  const clearError = () => {
    if (!input || !errorNode) return;
    input.removeAttribute("aria-invalid");
    input.removeAttribute("autofocus");
    input.setAttribute("aria-describedby", described);
    errorNode.replaceChildren();
    errorNode.hidden = true;
  };

  const showError = (message) => {
    if (!input || !errorNode) return;
    renderFieldError(errorNode, message);
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", `${described} ${IMAGE_DESCRIPTION_ERROR_ID}`.trim());
    // Submit owns focus; no persistent autofocus to steal it on reopen.
  };

  // Token by token, so whatever else names Publish post is left in place.
  const updateReason = () => {
    if (!submit || !reason) return;
    const waiting = attached && !String(input?.value ?? "").trim();
    const missingBody = !String(body?.value ?? "").trim();
    const message = [missingBody ? "Write the required post content before you publish." : "", waiting ? PUBLISH_REASON : ""].filter(Boolean).join(" ");
    if (reason.textContent !== message) reason.textContent = message;
    reason.hidden = !message;
    const others = (submit.getAttribute("aria-describedby") ?? "").split(/\s+/)
      .filter((token) => token && token !== PUBLISH_REASON_ID);
    submit.setAttribute("aria-describedby", (message ? [PUBLISH_REASON_ID, ...others] : others).join(" "));
  };

  body?.addEventListener("input", updateReason);
  input?.addEventListener("input", () => {
    updateCounter();
    updateReason();
    // Clear the refusal the moment the reason for it is gone. A field that
    // stays marked invalid while it holds a valid value is a lie.
    if (input.getAttribute("aria-invalid") === "true" && !imageDescriptionProblem(input.value, { attached })) clearError();
  });

  updateCounter();
  updateReason();
  return {
    // There is nothing to describe until an image is attached, so the marker
    // arrives with the image and leaves with it.
    setAttached(next) {
      attached = Boolean(next);
      if (marker) marker.hidden = !attached;
      // aria-required rather than `required`: the native attribute would hand
      // the refusal to the browser's own bubble, which cannot mark the field,
      // associate the message, or say what to do about it.
      input?.setAttribute("aria-required", String(attached));
      if (!attached) clearError();
      updateCounter();
      updateReason();
    },
    // `required` overrides the marker's state at submit time, where the truth is
    // whether the composer actually handed over an image.
    validate(required) {
      const problem = imageDescriptionProblem(input?.value, {
        attached: required === undefined ? attached : Boolean(required),
      });
      if (problem) showError(problem);
      else clearError();
      updateReason();
      return problem;
    },
    clear() {
      if (input) input.value = "";
      clearError();
      updateCounter();
      updateReason();
    },
  };
}

// The composer uses a native modal dialog, retaining the disclosure API:
// a trigger carries `aria-expanded`, the closed panel carries `hidden`,
// Escape dismisses the panel, and focus returns to the
// actual opener on close. Closing during an in-flight publish is allowed: the
// publish is settled against a snapshot of the draft (mountSocialFeed), so the
// panel no longer has to be held open for the completion to land safely.
//
// Why the panel is `hidden` rather than moved with CSS: the point of the reorder
// is that the feed comes first in the order a keyboard reader and a screen
// reader travel, and a visually-repositioned form still stands between the
// heading and the first post in both of those. `hidden` also takes the four
// composer fields out of the tab sequence until somebody asks for them.
//
// Focus is the half that makes it usable, so it is stated once here and holds
// for every route: open puts focus on the panel's heading (#2370), because
// revealing a form and leaving focus on the trigger above it strands the reader
// at the exact moment they asked for the form, and the heading announces which
// form it is before the first field; close puts it back on the trigger, because
// anything else drops them at the top of the document, above everything they
// have already read.
//
// A publish that succeeds deliberately does NOT close the panel. The receipt —
// #social-notice, with the permalink and the People link — is inside it, and
// src/social.js already moves focus there; collapsing the composer would hide
// the announcement the reader was just sent to.
//
// What a close costs a half-written post is nothing, and that is a contract
// rather than an accident of the implementation (#1832): the panel is revealed
// and hidden, never re-created, so the post, the byline, the image and its
// description are still in the fields — and the counters still count down from
// them — when it comes back. close() must therefore never empty a field. The
// only reset is the one the success path in mountSocialFeed performs, on a
// publish that actually landed, and a failed publish leaves the draft where the
// reader left it. Nothing is written down: this is memory for this tab, so the
// panel's own state is the whole mechanism and there is no second store to keep
// in step with it, no storage promise to answer for, and no draft waiting on a
// shared machine after the visitor closes the tab. The sentence after Close in
// src/social.html is this paragraph, said to the visitor.
// The tags that are a tab stop by being themselves, with no tabindex involved.
// `summary` is deliberately absent: the composer authors no disclosure inside
// itself, and counting a stray summary as a stop would invent an entry in the
// ring that no reader can reach.
const COMPOSER_STOP_TAGS = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA"]);

// One node's answer to "is this a tab stop?", asked the way a browser asks it
// and not the way this project's test harness does — the harness reflects no
// properties, so the two disagree about a `type` set in script, and the page is
// the half that has to be right.
function isComposerStop(node) {
  const tabIndex = node.getAttribute("tabindex");
  if (tabIndex !== null && Number(tabIndex) < 0) return false;
  if (!COMPOSER_STOP_TAGS.has(node.tagName) && !(tabIndex !== null && Number(tabIndex) >= 0)) return false;
  // A disabled control is skipped by Tab. Publish post is disabled while a
  // rejected file is still selected, so this is a state the ring really enters.
  if (node.disabled) return false;
  if (node.getAttribute("tabindex") === "-1") return false;
  // The panel's two script-focused nodes — the heading and the error summary —
  // are reached by open() and by a refused publish, never by Tab. The rule above
  // is what keeps them out of the ring while leaving them focusable.
  if (node.tagName === "A" && !node.getAttribute("href")) return false;
  if (node.tagName === "INPUT" && node.getAttribute("type") === "hidden") return false;
  return true;
}

/**
 * Every tab stop inside `panel`, in document order.
 *
 * Walked rather than selected: `querySelectorAll("*")` is unavailable in this
 * project's harness, a comma selector group matches nothing in one of them, and
 * a descendant selector throws — so a selector-based list would silently answer
 * "no stops" and a containment test written on it would pass against nothing.
 *
 * A `hidden` subtree is not descended into, which is the whole reason Remove
 * image is absent from the ring until an image is actually attached: it lives
 * inside #compose-media, which ships hidden.
 */
export function composerFocusables(panel) {
  const stops = [];
  // The panel's own `hidden` is the composer being closed, and a closed composer
  // contains nothing. Checked here rather than left to the caller's guard so the
  // answer is true about the panel, not about who happened to ask.
  if (!panel || panel.hidden) return stops;
  const walk = (node) => {
    for (const child of node.children ?? []) {
      // Text nodes arrive in `children` carrying a truthy tagName, so the
      // attribute reader — not the tag name — is what tells an element from a
      // run of text.
      if (typeof child.getAttribute !== "function") continue;
      if (child.hidden) continue;
      if (isComposerStop(child)) stops.push(child);
      walk(child);
    }
  };
  walk(panel);
  return stops;
}

/**
 * Where Tab should land, given the composer's stops and where focus is now, or
 * `null` when the browser's own Tab already lands inside the composer and this
 * should not interfere.
 *
 * Separated from the event so the wrap decision is testable as a decision. The
 * harness's pressTab silently restarts at stop 0 rather than modelling a ring,
 * so a containment claim proved only by tabbing is a claim about the harness.
 *
 * `active` off the list covers the two nodes script focuses and Tab cannot
 * reach — the heading open() lands on, and the error summary a refused publish
 * lands on. Forward from there is the first stop, which is what a browser would
 * have done anyway; backward is the last, which is the direction that would
 * otherwise walk straight out of the panel and into the page behind it.
 */
export function nextContainedStop(stops, active, shift = false) {
  if (stops.length === 0) return null;
  const index = stops.indexOf(active);
  if (index === -1) return shift ? stops[stops.length - 1] : stops[0];
  if (shift) return index === 0 ? stops[stops.length - 1] : null;
  return index === stops.length - 1 ? stops[0] : null;
}

export function mountComposerDisclosure(root) {
  const trigger = root.querySelector("#post-compose-open");
  const panel = root.querySelector("#post-compose-panel");
  const title = root.querySelector("#post-form-title");
  const cancel = root.querySelector("#post-compose-cancel");
  const closed = { open() {}, close() {}, get isOpen() { return false; } };
  if (!trigger || !panel) return closed;

  // `focus: false` is for the two arrivals that already own where the reader
  // lands — a Paint handoff, and a cold load on the composer's own fragment.
  const isWithin = (node, ancestor) => {
    for (let current = node; current; current = current.parentNode) {
      if (current === ancestor) return true;
    }
    return false;
  };
  let opener = trigger;
  const open = ({ focus = true, opener: origin } = {}) => {
    if (panel.hidden) {
      const active = root.ownerDocument?.activeElement ?? root.activeElement;
      opener = origin ?? (active && active !== panel && !isWithin(active, panel) &&
        active.tagName !== "BODY" ? active : trigger);
    }
    if (panel.isConnected === false) return;
    panel.hidden = false;
    if (typeof panel.showModal === "function" && !panel.open) panel.showModal();
    trigger.setAttribute("aria-expanded", "true");
    if (focus) {
      const target = title && title.getAttribute("tabindex") !== null ? title : null;
      (target ?? root.querySelector("#post-body") ?? composerFocusables(panel)[0])?.focus();
    }
  };
  const close = () => {
    if (panel.hidden) return;
    if (typeof panel.close === "function" && panel.open) panel.close();
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (opener && isWithin(opener, root.ownerDocument ?? root)) opener.focus();
    else if (isWithin(trigger, root.ownerDocument ?? root)) trigger.focus();
  };

  panel.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });

  trigger.addEventListener("click", () => (panel.hidden ? open({ opener: trigger }) : close()));
  cancel?.addEventListener("click", close);
  panel.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    // Scoped twice over, because Escape belongs to the page everywhere else:
    // the listener is on the panel, so a press anywhere outside it is never
    // seen here, and `panel.hidden` refuses the press a script-focused node
    // inside a collapsed panel could still deliver. Without the second half a
    // stray Escape would call close() on an already-closed composer and yank
    // focus to the trigger from wherever the reader actually was.
    if (event.key === "Escape") {
      if (panel.hidden) return;
      event.preventDefault();
      close();
      return;
    }
    // Tab and Shift+Tab cycle within the open composer. The list is recomputed
    // on every press rather than cached at open: Remove image arrives with an
    // image, Publish post leaves the ring while a rejected file disables it, and
    // the receipt's permalink appears inside the panel after a publish lands —
    // so a list taken once at open would be wrong by the second field.
    //
    // Native showModal makes the background inert; retain explicit wrapping
    // for the heading, summary, and dynamically appearing image/receipt controls.
    if (event.key !== "Tab" || panel.hidden) return;
    const doc = root.ownerDocument ?? root;
    const next = nextContainedStop(composerFocusables(panel), doc.activeElement, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  });

  return { open, close, get isOpen() { return !panel.hidden; } };
}

// Wire the interactive behaviour: compose submission, the live character
// counter, and the two feed filters. Nothing here binds a key over the feed —
// it is a list of ordinary links, so Tab and the arrow keys stay the browser's.
// Returns a small API so the page can seed and re-render with fresh data.
export function mountSocialFeed(root, options = {}) {
  const feed = root.querySelector("#post-feed");
  const feedState = root.querySelector("#feed-state");
  const form = root.querySelector("#post-form");
  const bodyInput = root.querySelector("#post-body");
  const authorInput = root.querySelector("#post-author");
  const descriptionInput = root.querySelector("#post-image-alt");
  const counter = root.querySelector("#post-counter");
  const bodyError = root.querySelector("#post-body-error");
  const notice = root.querySelector("#social-notice");
  const submit = root.querySelector("#post-submit") ?? form?.querySelector("button[type=submit]");
  const submitLabel = submit?.querySelector(".submit-label");
  const count = root.querySelector("#post-count");
  const heading = root.querySelector("#feed-title");
  const summary = root.querySelector("#feed-summary");
  const nameFilter = root.querySelector("#post-name-filter");
  const timeFilter = root.querySelector("#post-time-filter");
  const clearFilters = root.querySelector("#post-filter-clear");
  const errorSummary = root.querySelector("#post-error-summary");
  const validationStatus = root.querySelector("#post-validation-status");
  const announcer = root.querySelector("#feed-announcer");
  // Bumped by every edit to the draft: typing in any field, and an image being
  // attached, replaced or removed (the media half reports those through
  // setAttached). A publish remembers the revision it was sent from, and its
  // completion clears only a draft that is still that revision (#2370).
  let draftRevision = 0;
  const fieldDescription = options.description ?? mountImageDescription(root);
  const description = {
    ...fieldDescription,
    setAttached(next) {
      draftRevision += 1;
      fieldDescription.setAttached(next);
    },
  };
  form?.addEventListener("input", () => { draftRevision += 1; });
  // One state owns the request guard and the rendered composer contract.
  let publishState = "idle";
  let publishedRevision = null;
  const setPublishState = (state) => {
    publishState = state;
    if (form) form.dataset.publishState = state;
  };
  setPublishState("idle");
  const composer = mountComposerDisclosure(root);
  const report = mountPostReport(root, { send: options.sendReport });

  // The two lines that may only speak once a fetch has answered. The count is a
  // number the page has not got yet, and the connection line is a promise about
  // posts nobody has seen; both used to sit on screen beside "Loading the Social
  // feed…", so a waiting reader met three sentences about one wait. They leave
  // the document while the feed is loading and come back with the answer.
  const countPresence = feedPresence(count);
  // The connection line ships empty and `hidden` (src/social.html) so that the
  // frame before this module runs states one thing — that the feed is loading.
  // Everything about the line from here is decided in code: this drops the
  // attribute once, and presence below decides which states carry it at all.
  const connection = root.querySelector(".feed-connection");
  connection?.removeAttribute("hidden");
  const connectionPresence = feedPresence(connection);
  const connectionText = root.querySelector("#feed-status");

  let posts = options.posts ?? [];
  let state = options.state ?? "ready";

  // Retry lives inside #feed-state, so pressing it destroys the control the
  // reader is standing on. THE DOCUMENTED LANDING FOR THIS REGION IS
  // #feed-summary: it is the line that says what the load produced ("Showing 3
  // posts, newest first."), it is authored in the markup, it is on the page in
  // every state, and — unlike #feed-state, which is emptied and hidden the
  // moment cards paint — nothing ever takes it away, so focus put there is
  // still somewhere a Tab later.
  const retryLanding = retryFocus(feedState ?? feed, summary ?? heading);
  const retryFeed = options.onRetry
    ? () => { retryLanding.armed(); return options.onRetry(); }
    : null;

  // The address is the sole display-name state, including after history navigation.
  const pageLocation = options.location ?? globalThis.window?.location;
  const writeAuthor = (author) => {
    const params = new URLSearchParams(pageLocation?.search ?? "");
    if (author) params.set(FEED_AUTHOR_PARAM, author);
    else params.delete(FEED_AUTHOR_PARAM);
    // An unchanged address (Clear filters with no name set) adds no history entry.
    if (requestedFeedAuthor(pageLocation?.search) === author) return;
    const query = params.toString();
    const url = `${pageLocation?.pathname || "/social.html"}${query ? `?${query}` : ""}${pageLocation?.hash ?? ""}`;
    globalThis.window?.history?.pushState(null, "", url);
  };

  // The words a filter is currently showing, read back off the control itself
  // rather than kept as a second copy in this file. "From the past hour" is
  // sentence-initial in the menu and mid-sentence in the summary, so only its
  // first letter changes.
  const selectedText = (select) => {
    const option = [...(select?.options ?? [])].find((item) => item.value === select.value);
    return (option?.textContent ?? "").trim();
  };
  const midSentence = (text) => (text ? text[0].toLowerCase() + text.slice(1) : "");

  const render = () => {
    const author = requestedFeedAuthor(pageLocation?.search);
    const visible = filterPosts(author ? posts.filter((post) => post.author === author) : posts, { range: timeFilter?.value });
    const filtering = Boolean(author) || timeFilter?.value !== "all";
    const named = {
      range: timeFilter && timeFilter.value !== "all" ? midSentence(selectedText(timeFilter)) : "",
      author,
    };
    // Active filters remain recoverable even when a refresh returns no posts.
    const noMatch = filtering && visible.length === 0
      ? { ...named, total: posts.length, onClear: recoverFromNoMatch }
      : null;
    renderPosts(feed, visible, {
      state, noMatch, statusRegion: feedState ?? feed, onRetry: retryFeed,
      onPublish: (event) => composer.open({ opener: event?.currentTarget }),
      onReport: report ? (post, button) => report.open(post, button) : null,
    });
    // The same machine renderPosts just branched on, so the count, the filters
    // and the connection line are describing the state the status region drew.
    const phase = socialFeedPhase({ state, total: posts.length, visible: visible.length, filtering });
    // Absent, not hidden: a `hidden` placeholder is still text in the
    // accessibility tree, and the point is that a page with no answer yet makes
    // no claim at all.
    countPresence.present(phase !== "loading");
    // The promise goes with it, and it speaks only in the two states that have
    // a feed for new posts to arrive in: one with posts, and one waiting for its
    // first. It leaves while a fetch is open, because the status region is
    // already reporting that wait and a promise beside it is a second thing to
    // read. It leaves when the filters have emptied the feed, because "New posts
    // will appear here on their own." over a panel saying nothing matches
    // answers "why is this empty?" with the wrong reason and tells a reader to
    // wait when the fix is one control away. And it leaves when the load failed,
    // where the panel below is the one message and its Retry is the one action:
    // a second line saying to reload the page instead is a rival instruction.
    const connected = phase === "loaded" || phase === "empty";
    connectionPresence.present(connected);
    // The connecting sentence, written here rather than authored in the markup,
    // because the markup frame is the loading frame. Only into a line that has
    // no words yet, so the settled sentence social-page.js writes over it
    // survives the next filter change.
    if (connected && connectionText && !connectionText.textContent) {
      connectionText.textContent = connectionStatusLine("connecting");
    }
    // Nothing to filter yet, so the menus and their reset say so with the one
    // attribute that also takes them out of the tab order — plus the words for
    // why, next to the controls, since a greyed fill is not a signal every
    // reader gets. Focus is not dropped either: the shared helper moves a reader
    // standing on a menu to the status region that just changed under them. On
    // the failed feed this is also what puts Retry next in the tab order after
    // the message, with nothing moved in the markup to do it.
    //
    // The sentence is the row's state in every phase now, not only in the shut
    // ones: it is authored in the markup, it never leaves, and only its text
    // changes, so the words are there to be read whether or not a reader can see
    // which button is greyed. A failed load keeps the waiting sentence rather
    // than falling back to "No filters applied." — no filters are applied, but
    // saying so on a screen with no feed behind it reads as a working row, and
    // the honest fact is the one the controls are actually in: they are shut,
    // and they open when posts load, which is what Retry is there to do.
    const filtersOpen = filtersAvailable(phase);
    setFilterAvailability(filtersOpen, {
      controls: [nameFilter, timeFilter, clearFilters],
      statusRegion: feedState ?? feed,
      hintHost: root.querySelector(".social-toolbar"),
      hintId: "post-filter-hint",
      hintText: filterStatusLine({ available: filtersOpen, ...named }),
      hintPersists: true,
    });
    // The time menu's line, written the same way and in the same call order. It
    // says one thing in every state — what a time range is counted
    // from — so the wait above it is the row's only wait and is said once (#2611).
    // No controls and no status region here: the menus were disabled by the call
    // above, this one only owns words, and running the focus rescue twice would
    // move a reader the first call had already placed. The menu points at this
    // line in the markup rather than being pointed at it here, because unlike
    // the line above it this description is true in every state.
    setFilterAvailability(filtersOpen, {
      hintHost: root.querySelector(".social-toolbar"),
      hintId: "post-time-filter-hint",
      hintText: timeFilterHintLine(),
      hintPersists: true,
    });
    // And the reset follows what that sentence says. With both menus on "all"
    // there is nothing to clear, so the button is not a control a reader can
    // spend a Tab and a press on to no effect; it stays in the document and in
    // the accessibility tree as a named button either way, because a control
    // that disappears when it is inapplicable is a row that changes shape under
    // a reader. Focus is not dropped with it: pressing it is the one way to
    // arrive here standing on it, and the next named control in the row — the
    // display-name menu — is where that reader is put.
    if (clearFilters && filtersOpen && !filtering) {
      const standingOnIt = document.activeElement === clearFilters;
      clearFilters.disabled = true;
      if (standingOnIt) nameFilter?.focus();
    }
    // The count answers "how many posts are there", which this page can only
    // answer once a fetch has come back. While one is open there is no count
    // line at all — it used to wait out the fetch as "Counting posts…", a third
    // description of the one wait the status region was already reporting. A
    // failed load names itself rather than printing a zero that reads as an
    // empty feed. Every other state resolves to a literal number, and it is the
    // length of the array the cards were just rendered from, so the figure is
    // the count of posts on screen under whatever filters are set — and it is
    // spelled by the same function the summary sentence below spells its count
    // with, so the two lines on this screen cannot state one count in two shapes.
    if (count && phase !== "loading") {
      if (phase === "failed") count.textContent = "Unavailable";
      else count.textContent = shownPostsCount({ shown: visible.length, total: posts.length, filtering });
    }

    // The same `visible` array the cards were just rendered from, so the count
    // the heading and the sentence state is the count of cards below them by
    // construction. Until a fetch has answered there is nothing to count, and
    // the connection status and the count already say which of loading and
    // failed is true.
    const answered = posts.length > 0 || state === "ready";
    // `examples` counts the same `visible` array, so the figure in the sentence
    // is the number of badges on screen under whatever filters are set — never a
    // count of the whole feed standing next to a narrowed one.
    const showing = { shown: visible.length, total: posts.length, ...named, examples: countExamplePosts(visible) };

    // The heading is not its own live region: the count beside it is already
    // announced on every filter change, and a second polite region here would
    // read the same news twice. Nothing folds it away either — it names the
    // panel it heads.
    //
    // It states a count only in the three phases that have an answer for the
    // view on screen, and names the panel in the two that do not — which is the
    // rule the count beside it already follows ("Unavailable" when the load
    // failed, absent while one is open). `answered` alone was not that rule: it
    // asks whether any post has ever arrived, so a reader sitting on the
    // filtered dead end when the connection dropped, or pressing its Retry, met
    // "Post feed: No posts by Ari from the past hour" over "Social posts could
    // not be loaded." — the verdict on their filters and the admission the page
    // could not reach the feed, together, with the count between them saying it
    // did not know. The verdict is only true of posts the page has in hand, and
    // in those two phases it has stopped vouching for them, so the heading goes
    // back to naming its panel until the next answer lands. It is also the
    // panel's accessible name, so this is what the region announced on entry.
    const vouched = answered && phase !== "loading" && phase !== "failed";
    if (heading) heading.textContent = vouched ? feedHeading(showing) : DEFAULT_FEED_HEADING;

    // Only the text is replaced. The element itself is the live region and it
    // ships with the page, so an update is one announcement — and it is never
    // hidden, because a region that is `hidden` at the moment its text arrives
    // announces unreliably, if at all. Before a fetch answers the sentence is
    // empty rather than a zero: "Showing 0 posts" is a claim, and the page has
    // not looked yet.
    if (summary) summary.textContent = vouched ? feedSummarySentence(showing) : "";

    // Last, once every node this render touches holds its final words: a reader
    // who pressed Retry is placed on the new Retry if the attempt failed again,
    // and otherwise on the summary line above, which now says what came back.
    retryLanding.settle(state);
  };

  const renderNames = () => {
    if (!nameFilter) return;
    const author = requestedFeedAuthor(pageLocation?.search);
    const authors = [...new Set([...posts.map((post) => post.author), ...(author ? [author] : [])])].sort((a, b) => a.localeCompare(b));
    // A literal display name "all" must remain selectable as an exact name.
    nameFilter.replaceChildren(new Option("All display names", authors.includes("all") ? "" : "all"), ...authors.map((name) => new Option(name, name)));
    nameFilter.value = author || (authors.includes("all") ? "" : "all");
  };

  // The post field's refusal, wired exactly as the image description's is: the
  // sentence lives in the slot that follows the field, the id joins the field's
  // aria-describedby only while the sentence is there, and aria-invalid arrives
  // and leaves with it. A field left marked invalid while it holds a valid value
  // is a lie, so there is one place that says so and one place that takes it
  // back.
  //
  // The description read here is the one the markup ships, so restoring it is a
  // restore and not a re-authoring of the hint and counter ids.
  const bodyDescribed = bodyInput?.getAttribute("aria-describedby") ?? "";

  const clearBodyError = () => {
    if (!bodyInput || !bodyError) return;
    bodyInput.removeAttribute("aria-invalid");
    bodyInput.setAttribute("aria-describedby", bodyDescribed);
    bodyError.replaceChildren();
    bodyError.hidden = true;
  };

  const showBodyError = (message) => {
    if (!bodyInput || !bodyError) return;
    renderFieldError(bodyError, message);
    bodyInput.setAttribute("aria-invalid", "true");
    bodyInput.setAttribute("aria-describedby", `${bodyDescribed} ${POST_BODY_ERROR_ID}`.trim());
  };

  const updateCounter = () => {
    if (!counter || !bodyInput) return;
    const state = counterState(bodyInput.value);
    counter.textContent = `${state.remaining}`;
    counter.classList.toggle("over", state.over);
    counter.classList.toggle("near", state.near);
    // The counter turning red and the button looking spent are the two halves of
    // this state a reader may never get. The sentence is the state, drawn beside
    // the field, arriving as the post crosses the budget and leaving as it comes
    // back under — the same moment the counter's own class flips, from the same
    // measurement, so the two cannot disagree about which side of 280 the post
    // is on.
    if (state.over) showBodyError(overLengthPostMessage(state.length));
    else clearBodyError();
  };

  const extraErrors = new Map();
  const setExtraError = (fieldId, message) => {
    const input = root.querySelector(`#${fieldId}`);
    const error = root.querySelector(`#${fieldId}-error`);
    if (!input || !error) return;
    if (message) {
      if (!extraErrors.has(fieldId)) extraErrors.set(fieldId, input.getAttribute("aria-describedby") ?? "");
      renderFieldError(error, message);
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", `${extraErrors.get(fieldId)} ${fieldId}-error`.trim());
    } else if (extraErrors.has(fieldId)) {
      input.removeAttribute("aria-invalid");
      input.setAttribute("aria-describedby", extraErrors.get(fieldId));
      error.hidden = true;
      error.replaceChildren();
      extraErrors.delete(fieldId);
    }
  };
  authorInput?.addEventListener("input", () => {
    if (String(authorInput.value).trim().length <= MAX_AUTHOR_LENGTH) setExtraError("post-author", "");
  });

  // The one list of everything a Publish post press was refused for, in field
  // order, each item naming its field. Empty and hidden whenever nothing is.
  const renderErrorSummary = (problems) => {
    if (validationStatus) {
      const message = problems.length ? `${ERROR_SUMMARY_TITLE}. Check ${problems.length} ${problems.length === 1 ? "field" : "fields"}.` : "";
      if (validationStatus.textContent !== message) validationStatus.textContent = message;
    }
    if (!errorSummary) return;
    errorSummary.hidden = problems.length === 0;
    if (problems.length === 0) {
      errorSummary.replaceChildren();
      return;
    }
    const title = el("h3", "", ERROR_SUMMARY_TITLE);
    title.id = "post-error-summary-title";
    const list = el("ul", "");
    for (const { label, message } of problems) {
      list.append(el("li", "", message.startsWith(label) ? message : `${label}: ${message}`));
    }
    errorSummary.replaceChildren(title, list);
  };

  // The one reset on this page. Both Clear filters controls — the one in the
  // toolbar and the one inside the no-match panel — run this and then decide
  // where focus goes, so the two can restore the feed differently only by
  // accident of where the reader was standing, never by holding two copies of
  // what "clear" means.
  const clearBothFilters = () => {
    writeAuthor("");
    renderNames();
    if (timeFilter) timeFilter.value = "all";
    render();
  };

  // Recovery from the no-match panel. The control that runs this is inside the
  // panel that this render replaces with the restored list, so focus is moved
  // explicitly: leaving it on a removed node drops a keyboard reader to
  // document.body and back to the top of the page. It lands on the first
  // restored post — the thing the reader asked for — and falls back to the list
  // heading, which is the panel's own accessible name and always present.
  // Where focus lands when the page puts a reader on a card: its first stop.
  // Only an image post has a People link, so a text post hands focus to the one
  // stop it does have — the card's way into the post — rather than to a span,
  // which in a browser drops the reader on <body> and back to the top of the page.
  const cardFocusTarget = (card) =>
    card?.querySelector(".post-people") ?? card?.querySelector(".release-detail-link") ?? null;

  const recoverFromNoMatch = () => {
    clearBothFilters();
    (cardFocusTarget(feed.querySelector(".post-card")) ?? heading)?.focus();
  };

  const focusPostCard = (id) => {
    const card = [...feed.querySelectorAll(".post-card")].find((item) => item.dataset.postId === id);
    cardFocusTarget(card)?.focus();
    card?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    return Boolean(card);
  };

  // A live state, drawn the way the design system draws live states: a filled
  // wash whose label carries the word, never a wash on its own.
  const outcomeShape = (kind) => {
    const shape = el("span", `publish-shape publish-shape-${kind}`);
    shape.setAttribute("aria-hidden", "true");
    return shape;
  };
  const stateChip = (word, variant) => {
    const chip = el("span", `detail-state-chip ${variant}`, word);
    if (variant !== "detail-state-chip-missing") {
      chip.append(outcomeShape(variant === "detail-state-chip-error" ? "error" : "pending"));
    }
    return chip;
  };

  // What a reader gets back for pressing Publish. Everything in it is derived
  // from the post the API actually returned — the permalink is built from that
  // row's id, never reconstructed from the caption or the clock — and whether
  // the post is on screen is decided by the same predicate the feed just
  // rendered from, so the confirmation cannot promise a card that is not there.
  //
  // Deliberately not folded into a <details>: this is the announcement, and a
  // live region behind a closed disclosure is silent.
  const showConfirmation = (saved, { hasImage, focus = true, draftKept = false }) => {
    if (!notice) return;
    const author = requestedFeedAuthor(pageLocation?.search);
    const hiddenByFilters = Boolean(author && saved.author !== author) || !postMatchesFilters(saved, { range: timeFilter?.value });

    // The address of the post that was just created, built by the one helper
    // /post.html's own copy control builds it with (src/post-share.js) — so the
    // link this receipt offers and the link the permalink page copies are the
    // same address for the same row, and neither can drift from the other.
    //
    // Whether there is a link at all is decided from this value and not from a
    // thrown error: a publish that came back without a usable id succeeded, and
    // the reader is told so. It is the *only* gate — the link and the copy
    // control stand or fall together, because a control that copies an address
    // the receipt would not link to is a link by another name.
    const permalinkUrl = postPermalink(saved?.id, pageLocation?.origin);

    notice.replaceChildren(outcomeShape("success"), el("span", "publish-status", publishedPostLabel(saved)), document.createTextNode(" This post is public. Anyone can read it. Display names are not verified, and more than one publisher can use the same one."));
    if (permalinkUrl) {
      const permalink = document.createElement("a");
      // Relative, and carrying the display name the post was published under:
      // that is provenance /post.html reads while its own lookup is in flight,
      // so the byline is named from the first paint. The copy control below
      // hands over the canonical address instead, without it.
      permalink.href = postDetailHref(saved.id, saved.author);
      permalink.textContent = "Open the post’s permalink";
      notice.append(permalink, document.createTextNode(". "));
    } else {
      notice.append(document.createTextNode(`${PERMALINK_UNAVAILABLE_NOTE} `));
    }

    if (hasImage) {
      // An image post is the only kind People shows, so that link is offered
      // exactly when there is something at the other end of it.
      const people = document.createElement("a");
      people.href = profileHref(saved.author);
      people.textContent = peopleImagePostsLabel(saved.author);
      notice.append(people, document.createTextNode("."));
    } else {
      notice.append(document.createTextNode(NO_IMAGE_NOTE));
    }
    if (draftKept) notice.append(document.createTextNode(` ${DRAFT_KEPT_NOTE}`));

    if (hiddenByFilters) {
      notice.append(
        document.createTextNode(" "),
        stateChip(PUBLISH_STATE_WORDS.filtered, "detail-state-chip-missing"),
        document.createTextNode(` ${FILTERED_OUT_NOTE} `),
      );
      const reveal = el("button", "text-button", REVEAL_CONTROL_LABEL);
      reveal.type = "button";
      reveal.addEventListener("click", () => {
        clearBothFilters();
        // Re-stated without the notice that is no longer true, then focus goes
        // to the card the reader asked to see — not back to this control, which
        // this render is about to remove.
        showConfirmation(saved, { hasImage, focus: false, draftKept });
        focusPostCard(saved.id);
      });
      notice.append(reveal);
    }

    // Last, after every sentence: the reader meets what happened, then the one
    // thing there is to do with it. It is the site's shipped copy control —
    // same words, same success and failure lines, same .share-control treatment
    // — because the address it copies is the same address /post.html copies,
    // and a second wording here would be a second promise about one act. A span
    // rather than a div: this receipt is a <p>.
    //
    // Handing the link over here is the whole point of the receipt: without it
    // a visitor who has just published has to find their own post in the feed
    // and open it to reach the control that was always on the other page.
    if (permalinkUrl) {
      notice.append(document.createTextNode(" "), renderPostCopyControl(permalinkUrl, {
        id: "publish-copy",
        alwaysShowUrl: true,
        tag: "span",
        clipboard: options.clipboard,
      }));
    }

    setPublishState("success");
    notice.classList.add("is-success");
    notice.hidden = false;
    // Focusable only by script: the announcement is where a screen-reader user
    // is put when it arrives, and it must not become a tab stop afterwards.
    notice.setAttribute("tabindex", "-1");
    if (focus) notice.focus();
  };

  // `focus` is false for the refusals the error summary has already taken focus
  // for, and true for a request that comes back with an error while the reader
  // is still where they pressed Publish post. Success lands them on this region
  // under the same condition; failure lands them on the same one, next to the
  // Retry it just grew. A reader who closed the panel or moved on keeps their
  // place (#2370).
  const showFailure = (message, { retry = false, focus = false } = {}) => {
    setPublishState("failure");
    if (!notice) return;
    notice.classList.remove("is-success");
    notice.replaceChildren(
      stateChip(PUBLISH_STATE_WORDS.failed, "detail-state-chip-error"),
      document.createTextNode(` ${message} ${PUBLISH_FAILED_NOTE}${retry ? ` ${PUBLISH_RETRY_NOTE}` : ""}`),
    );
    if (retry) {
      const retryButton = el("button", "feed-status-action", PUBLISH_RETRY_LABEL);
      retryButton.type = "button";
      retryButton.addEventListener("click", () => {
        if (publishState !== "failure" || retryButton.parentNode !== notice) return;
        // Pending replaces this button. Keep focus on a persistent control so
        // completion can return it to the receipt without losing it to body.
        submit?.focus();
        submit?.click();
      });
      notice.append(document.createTextNode(" "), retryButton);
    }
    notice.hidden = false;
    // Same -1 the confirmation uses: a place focus can be put, never a tab stop.
    notice.setAttribute("tabindex", "-1");
    if (focus) notice.focus();
  };

  // The outcome of the *last* press is not the state of this one. Overwritten as
  // a publish starts, so a retry never runs under a region still reading "Not
  // published" — that would tell the reader two states at once — and the attempt
  // in flight is never left unsaid either (#2577). Before this, the region was
  // emptied here and the relabelled button was the only evidence a request was
  // out; a label change under the reader's own focus is not a reliable
  // announcement, and a reader who had tabbed away from the button had nothing.
  //
  // This region is `role="status" aria-live="polite" aria-atomic="true"` and is
  // named in the submit button's own aria-describedby, so the sentence arrives
  // politely, whole, and attached to the control that started it.
  //
  // No focus move: the reader is standing where they pressed, and a live region
  // speaks without being visited. Focus moves only when the outcome lands.
  const showPending = () => {
    if (!notice) return;
    notice.classList.remove("is-success");
    notice.replaceChildren(
      stateChip(PUBLISH_STATE_WORDS.pending, "detail-state-chip-pending"),
      document.createTextNode(` ${PUBLISH_IN_PROGRESS_NOTE}`),
    );
    notice.hidden = false;
    notice.setAttribute("tabindex", "-1");
  };

  // Pending from the moment a request leaves until it comes back; the whole
  // guard against a second request: the button, Enter in a single-line field and
  // the post field's Cmd/Ctrl+Enter shortcut all reach the handler that reads it.
  // No native disabling (#2370): aria-disabled communicates the guard while
  // the button keeps focus. Close stays usable, and the "Publishing…" label is the status a reader finds
  // on the button, including after closing and reopening the composer. The
  // attribute is not the guard — `publishState` is — so a disabled button would buy
  // nothing and cost the reader their place. The words for the same state live in
  // the status region above (showPending); this is the label half of one state.
  const setSubmitting = (submitting) => {
    if (submitting) setPublishState("pending");
    if (!submit) return;
    submit.setAttribute("aria-busy", String(submitting));
    submit.setAttribute("aria-disabled", String(submitting));
    if (submitLabel) submitLabel.textContent = submitting ? "Publishing…" : "Publish post";
  };

  if (bodyInput) {
    bodyInput.addEventListener("input", updateCounter);
    // Keyboard affordance: Cmd/Ctrl+Enter submits from the textarea, where a bare
    // Enter must stay a newline. (A single-line input would submit on Enter
    // natively; the message is multi-line, so we provide the explicit shortcut.)
    bodyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
  }

  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      // One press, one post. A submit that arrives while one is already in
      // flight is dropped here rather than queued: the composer still holds the
      // same draft, so queuing it would publish the same post twice.
      if (publishState === "pending" || publishedRevision === draftRevision) return;

      let media = null;
      let mediaProblem = "";
      try {
        media = options.getMedia?.() ?? null;
      } catch (error) {
        mediaProblem = error?.message || "Choose a supported image, or select Remove image.";
      }

      // Every refusal is decided here, not by the browser: the form is
      // `novalidate`. Each problem is marked on its own field (aria-invalid and
      // the error slot after it), listed by field in the summary above the
      // fields, and focus goes to the first invalid field. A field that is fine again loses
      // its mark on this press. `maxlength` is not the length guard: it stops a
      // key press, not a paste, a restored draft, or a handoff.
      const problems = [];
      const budget = counterState(bodyInput?.value);
      const bodyProblem = !String(bodyInput?.value ?? "").trim() ? BLANK_POST_MESSAGE
        : budget.over ? overLengthPostMessage(budget.length) : "";
      if (bodyProblem) {
        showBodyError(bodyProblem);
        problems.push({ label: "Your post", message: bodyProblem, field: bodyInput });
      } else {
        clearBodyError();
      }
      setExtraError("post-image", mediaProblem);
      if (mediaProblem) problems.push({ label: "Image", message: mediaProblem, field: root.querySelector("#post-image") });
      const descriptionProblem = description.validate(Boolean(media));
      if (descriptionProblem) problems.push({ label: "Image description", message: descriptionProblem, field: descriptionInput });
      const authorProblem = String(authorInput?.value ?? "").trim().length > MAX_AUTHOR_LENGTH
        ? `A display name must be ${MAX_AUTHOR_LENGTH} characters or fewer.` : "";
      setExtraError("post-author", authorProblem);
      if (authorProblem) problems.push({ label: "Display name", message: authorProblem, field: authorInput });
      renderErrorSummary(problems);
      if (problems.length > 0) {
        setPublishState("failure");
        problems[0].field?.focus();
        return;
      }

      let post;
      try {
        post = createPost({ author: authorInput?.value, body: bodyInput?.value });
      } catch (error) {
        // The checks above catch the blank and the over-long post, so what
        // reaches this notice is a display name over its limit. The fallback is
        // the belt: an error that arrives with no message still says what happened.
        // Not "Publish a post within the limit": that read as an instruction to
        // press a control, and the two this page carries — Write a post, which
        // opens the composer, and Publish post, which the reader has just
        // pressed — are both the wrong answer to a display name over its limit.
        // This one names the field and the number instead.
        showFailure(error?.message
          || `That post could not be published. Enter a post of ${MAX_POST_LENGTH} characters or fewer.`, { focus: true });
        return;
      }

      // The snapshot this publish is settled against (#2370). The request carries
      // only `post` and `media`, read above from the draft as it is now. The
      // panel may be closed, reopened and edited while the request is out, so
      // the completion compares revisions before it empties anything, and moves
      // focus only for a reader still open on the element they pressed from.
      const doc = root.ownerDocument ?? root;
      const snapshot = { revision: draftRevision, hasImage: Boolean(media), focused: doc.activeElement };
      let accepted = null;
      try {
        showPending();
        setSubmitting(true);
        const saved = options.create ? await options.create(post, media) : post;
        accepted = saved;
        publishedRevision = snapshot.revision;
        const focus = composer.isOpen && doc.activeElement === snapshot.focused;
        // The byline is what the profile view treats as "you" (src/
        // social-identity.js). Remembered only after a post actually lands, so a
        // failed submit cannot rewrite who this browser thinks it is.
        rememberAuthor(options.storage ?? globalThis.localStorage, saved.author);
        posts = [saved, ...posts.filter((item) => item.id !== saved.id)];
        renderNames();
        // The feed is redrawn before the confirmation is written, so the
        // "is it visible?" question is asked of the feed that now exists.
        render();
        // Only the draft that was published is spent. The display name is not
        // one of the emptied fields — it is who this browser is, and it was just
        // remembered. A draft edited since the press is left exactly as it is:
        // its text, its image and its errors.
        const edited = draftRevision !== snapshot.revision;
        if (!edited) {
          if (bodyInput) bodyInput.value = "";
          options.clearMedia?.();
          description.clear();
          updateCounter();
        }
        showConfirmation(saved, { hasImage: snapshot.hasImage, focus, draftKept: edited });
        if (!composer.isOpen && announcer) announcer.textContent = "Post published.";
      } catch (error) {
        // The failure arrives here as a value the composer can draw, never as an
        // exception that escapes into the console. No field is touched, so the
        // draft — the one sent, or the one it was edited into — can be sent again.
        const focus = composer.isOpen && doc.activeElement === snapshot.focused;
        if (accepted) {
          // A local rendering/cleanup error cannot undo a confirmed write.
          // Keep its receipt and never offer to resend that published revision.
          showConfirmation(accepted, { hasImage: snapshot.hasImage, focus });
          notice?.append(document.createTextNode(" Your post was saved, but this page could not finish updating. Open the post to view it."));
        } else {
          showFailure(error?.message || "This post could not be saved. Check the live connection.", { retry: true, focus });
        }
        if (!composer.isOpen && announcer) announcer.textContent = accepted ? "Post published." : "Your post was not published. Select Write a post to try again.";
      } finally {
        setSubmitting(false);
      }
    });
  }


  nameFilter?.addEventListener("change", () => { writeAuthor(nameFilter.value === nameFilter.options[0].value ? "" : nameFilter.value); render(); });
  globalThis.window?.addEventListener("popstate", () => { renderNames(); render(); });
  timeFilter?.addEventListener("change", render);
  clearFilters?.addEventListener("click", () => {
    clearBothFilters();
    nameFilter.focus();
  });

  // Carry the byline across visits so the feed and the profile agree on who you
  // are without asking twice. An untouched field only.
  const remembered = readStoredAuthor(options.storage ?? globalThis.localStorage);
  if (authorInput && !authorInput.value && remembered) authorInput.value = remembered;

  renderNames();
  render();
  updateCounter();
  return {
    render,
    // Handed back so the media composer can tell the field when an image
    // arrives or leaves, without either half owning the other's DOM.
    description,
    // Handed back so the page can reveal the composer for the two arrivals that
    // ask for it by URL — a Paint handoff, and a cold load on #post-form.
    composer,
    seed(next) { posts = next ?? []; state = "ready"; renderNames(); render(); },
    // Loading/error are display states only — they never discard posts already
    // on screen, so a failed refresh degrades to "stale but readable".
    setState(next) { state = next; render(); },
    getPosts() { return [...posts]; },
  };
}
