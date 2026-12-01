// Static markup input for siteFooterMarkup on the three lab pages that already
// offer these links. Kept out of the runtime footer graph on unrelated pages.
// tests/site-footer.test.js checks the authored pages against this generator.
//
// #3231: no route link here. The footer heading already names the request and
// the form sits a few lines below, so a "Send a Shiplog follow-up request" link
// gave one form three names in four lines. The opening says only who replies,
// how and when.
export const LAB_FOLLOW_UP_OPENING = "A person on the Wawalu team replies by email, usually within two working days.";

export const LAB_SHIPLOG_ACTIONS = [
      '    <div class="hero-actions" id="ask-about-shiplog-actions">',
      `      <p class="hint" id="ask-about-shiplog-description">${LAB_FOLLOW_UP_OPENING}</p>`,
      '      <div class="hero-actions" id="ask-about-shiplog-intents">',
      '        <a class="text-link" id="ask-about-shiplog-demo" data-follow-up-intent="demo" href="#site-footer-intent-demo">Request a Shiplog demonstration</a>',
      '        <a class="text-link" id="ask-about-shiplog-pilot" data-follow-up-intent="pilot" href="#site-footer-intent-pilot">Discuss a Shiplog pilot</a>',
      '      </div>',
      '    </div>',
];
