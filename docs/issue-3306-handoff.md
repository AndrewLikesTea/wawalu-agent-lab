# Image-post reading order (#3306)

Social (`src/social.js`), People (`src/profile.js`), and the standalone post
(`src/post-detail.js`) now read publisher → post text → image and native
figcaption → secondary metadata → actions. People uses a noninteractive article
with separate publisher and Open post links; Report post follows Open post.
Standalone Copy link still precedes Report post. No actions were added to routes
that previously offered them only on the standalone page.

`src/image-description.js` owns the shared caption exposure rule: the stored
200-character description remains visible and accessible in the native
figcaption, with a concise “Posted image” alt. Native figure/caption semantics
associate the two without repeating the full description through an ARIA
reference. Failed media retains the same caption and hides only the duplicate
fallback description, leaving the explicit failure label and explanation.
Legacy images without stored descriptions retain their existing honest fallback.

`src/social-states.css` retains intrinsic image dimensions, bounded height,
containment, and wrapping. Canonical dark surface/ink roles and the existing dark
focus role apply consistently to all three post types. Example and unavailable
classifications use neutral outlines and explicit text. People cards no longer
animate as if their whole surface were clickable.

Automated checks:

- Route-focused suite: 756 passed, 2 existing rendered tests skipped.
- Expanded image-limit matrix: 36 passed (all three renderers, including missing
  sources and load errors). Covers 280-character posts, 200-character captions,
  square, portrait, panoramic, tiny, and extreme sources; DOM/action order and
  single full-description exposure.
- Production build and artifact/size verification passed.
- Full `npm run check` passed: 7,984 passing tests, 7 skipped, 1 existing
  TODO; production build, artifact and size checks passed; production E2E
  finished with 54 passing tests and 1 existing TODO. The existing TODO concerns
  Enter activation of a release disclosure, outside this issue.

Rendered checks remain **unverified**. The opt-in
`tests/image-post-rendered.test.js` matrix targets desktop/390px and light/dark
presentations using actual route markup, styles, and shipped renderers. It checks
geometry, no enlargement/overflow/clipping, accessible caption exposure, text and
focus contrast, and sequential keyboard actions. Run with
`RUN_IMAGE_POST_BROWSER=1 node --test tests/image-post-rendered.test.js` in an
environment with Playwright and Chromium. Here, the explicit run failed because
Playwright is absent; installing it failed with registry DNS `ENOTFOUND`.
The browser matrix itself therefore also needs its first successful run.

Remaining review: complete that browser matrix and screen-reader inspection,
particularly native figure/caption announcements across assistive technologies.
No production infrastructure, policy, workflow, or ownership changes. No delivery
request until rendered verification is complete.
