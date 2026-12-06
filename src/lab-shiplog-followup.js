// Static markup input for siteFooterMarkup on the three lab pages that already
// offer these links. Kept out of the runtime footer graph on unrelated pages.
// tests/site-footer.test.js checks the authored pages against this generator.
// #3264: the button after the two asks unfolds the form (src/follow-up-disclosure.js);
// it ships hidden and open-labelled, so with no script the form simply shows.
const toggle = (indent, describedBy) => `${indent}<button type="button" class="secondary-button" id="site-footer-toggle" aria-expanded="true" aria-controls="site-footer-panel" aria-describedby="${describedBy}" hidden>Write a follow-up request</button>`;

export const LAB_SHIPLOG_ACTIONS = [
      '    <div class="hero-actions" id="ask-about-shiplog-actions">',
      '      <p class="hint" id="ask-about-shiplog-description">A person on the Wawalu team replies by email, usually within two working days.</p>',
      '      <div class="hero-actions" id="ask-about-shiplog-intents">',
      '        <a class="text-link" id="ask-about-shiplog-demo" data-follow-up-intent="demo" href="#site-footer-intent-demo" aria-describedby="ask-about-shiplog-description">Request a Shiplog demonstration</a>',
      '        <a class="text-link" id="ask-about-shiplog-pilot" data-follow-up-intent="pilot" href="#site-footer-intent-pilot" aria-describedby="ask-about-shiplog-description">Discuss a Shiplog pilot</a>',
      toggle('        ', 'ask-about-shiplog-description'),
      '      </div>',
      '    </div>',
];

// #3264: the post page has no demonstration or pilot asks, so it carries only
// the response-time promise and the button that unfolds its form.
export const POST_FOLLOW_UP_ACTIONS = [
      '    <div class="hero-actions" id="site-footer-request">',
      '      <p class="hint" id="site-footer-request-promise">A person on the Wawalu team replies by email, usually within two working days.</p>',
      toggle('      ', 'site-footer-request-promise'),
      '    </div>',
];
