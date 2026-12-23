// #3367: the header's one Shiplog action, after the nav in DOM and tab order.
//
// Pages are static HTML (see site-nav.js), so each carrying page embeds this
// markup and tests/site-header-demo.test.js holds it to an exact match. It is
// not imported by site-nav.js because site-footer.js imports that file and the
// footer entry graph is size-gated.
//
// No new wiring: each page's link carries the attribute its page already
// handles. Home's form is email-only and fixed to Shiplog, so it takes the
// buyer-intent route (homepage-buyer-intent.js adds the topic). Releases owns
// `data-release-discussion`. The other four link straight to the demo radio:
// follow-up-disclosure.js resolves any in-page fragment to the Shiplog subject
// plus that radio, and ask-about-shiplog.js wires this id where no disclosure
// exists. They do not take `data-follow-up-intent`, which marks the footer's
// own row of asks (and which follow-up-disclosure.js moves into the form).
// With no script, every href still lands on the form. evolution.html is not a
// carrying page.
export const SITE_HEADER_DEMO_LABEL = "Request a Shiplog demonstration";

const FOLLOW_UP = 'href="#site-footer-intent-demo"';

export const SITE_HEADER_DEMO_PAGES = Object.freeze({
  "index.html": 'data-buyer-intent="demo" href="#site-footer-panel"',
  "releases.html": 'data-release-discussion href="#site-footer-intent-demo"',
  "coach.html": FOLLOW_UP,
  "social.html": FOLLOW_UP,
  "profile.html": FOLLOW_UP,
  "agents.html": FOLLOW_UP,
});

export const siteHeaderDemoMarkup = (file) =>
  `<a class="button-link" id="site-header-demo" ${SITE_HEADER_DEMO_PAGES[file]}>${SITE_HEADER_DEMO_LABEL}</a>`;
