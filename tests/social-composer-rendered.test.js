// RUN_COMPOSER_BROWSER=1 node --test tests/social-composer-rendered.test.js
// Matches the repository's opt-in Playwright convention; fixtures generated here.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

test("composer contains complete images at desktop and 390px and keeps Tab in the composer", {
  timeout: 60000,
  skip: !process.env.RUN_COMPOSER_BROWSER && "Requires workspace Playwright/Chromium",
}, async () => {
  const { chromium } = await import("playwright");
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes("..")) return res.writeHead(404).end();
    try {
      const data = await readFile(new URL(`../src${path}`, import.meta.url));
      res.setHeader("content-type", { js: "text/javascript", css: "text/css", html: "text/html" }[path.split(".").pop()] || "application/octet-stream");
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const colorScheme of ["light", "dark"]) for (const width of [195, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: width === 195 ? 450 : 900 }, colorScheme });
      await page.route("**/api/social-posts?*", route => route.fulfill({ json: { posts: [] } }));
      await page.goto(`http://127.0.0.1:${server.address().port}/social.html`);
      await page.waitForFunction(() => document.documentElement.dataset.shiplogSocial === 'ready');
      await page.locator('#post-compose-open').click();
      assert.equal(await page.locator('#post-form-title').evaluate(el => el === document.activeElement), true);
      assert.equal(await page.getByRole('dialog', { name: 'Write a post', exact: true }).count(), 1);
      assert.equal(await page.locator('#post-compose-panel').evaluate(el => el.matches(':modal')), true);
      // Actions occupy their own track at every scroll position, including an
      // empty draft. Geometry and hit testing catch overlays snapshots miss.
      const persistentActions = async () => {
        for (const end of [false, true]) {
          const result = await page.evaluate(end => {
            const body = document.getElementById('post-compose-body');
            body.scrollTop = end ? body.scrollHeight : 0;
            const panel = document.getElementById('post-compose-panel');
            const actions = document.getElementById('post-compose-actions');
            const b = body.getBoundingClientRect();
            const a = actions.getBoundingClientRect();
            return {
              scrolls: body.scrollHeight > body.clientHeight,
              independent: panel.scrollHeight <= panel.clientHeight,
              noOverlap: b.bottom <= a.top,
              noClip: body.scrollWidth <= body.clientWidth && panel.scrollWidth <= panel.clientWidth,
              buttons: [...actions.querySelectorAll('button')].every(button => {
                const r = button.getBoundingClientRect();
                return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
                  button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
              }),
            };
          }, end);
          assert.deepEqual(result, { scrolls: true, independent: true, noOverlap: true, noClip: true, buttons: true },
            `persistent actions: ${colorScheme}/${width}/${end}`);
        }
      };
      await persistentActions();
      assert.match(await page.locator('#post-publish-reason').innerText(), /required post content/);
      await page.locator('#post-body').fill('A text-only draft.');
      assert.equal(await page.locator('#post-publish-reason').isVisible(), false);
      await persistentActions();
      // Publishing terms remain reachable in the independent body.
      await page.locator('#post-submit').scrollIntoViewIfNeeded();
      assert.equal(await page.locator('#post-storage-scope').innerText(),
        'Publishing stores this post on the Wawalu team’s server, not in this browser. Anyone can read a published post, on any device or browser.');
      assert.equal((await page.locator('#post-consequence').innerText()).replace(/\s+/g, ' '),
        'A published post is public and cannot be edited or deleted by the person who published it. To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”. Any visitor can select Report post on a published post to ask the Wawalu team to review it. Do not include customer or production data.');
      const termsFit = await page.evaluate(() => {
        const panel = document.getElementById('post-compose-panel');
        const bounds = panel.getBoundingClientRect();
        const boxes = ['post-storage-scope', 'post-consequence', 'post-submit']
          .map(id => document.getElementById(id).getBoundingClientRect());
        return panel.scrollWidth <= panel.clientWidth && boxes.every(box =>
          box.width > 0 && box.height > 0 && box.left >= bounds.left && box.right <= bounds.right) &&
          boxes[0].bottom <= boxes[1].top && boxes[1].bottom <= boxes[2].top;
      });
      assert.equal(termsFit, true, `publishing terms and action: ${colorScheme}/${width}`);
      // Measure computed colors in the rendered themes, not screenshot pixels.
      const contrast = await page.evaluate(() => {
        const rgb = color => color.match(/[\d.]+/g).map(Number);
        const luminance = color => rgb(color).slice(0, 3).map(v => {
          v /= 255;
          return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
        }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        window.composerContrast = (a, b) => {
          const values = [luminance(a), luminance(b)].sort((a, b) => b - a);
          return (values[0] + .05) / (values[1] + .05);
        };
        const background = node => {
          for (; node; node = node.parentElement) {
            const color = getComputedStyle(node).backgroundColor;
            const channels = rgb(color);
            if (channels.length === 3 || channels[3] === 1) return color;
            if (channels[3] !== 0) throw new Error('Contrast check needs alpha compositing');
          }
          throw new Error('No opaque composer background');
        };
        return [...document.querySelectorAll('#post-form h3, #post-form label, #post-form .label-optional, #post-form legend, #post-form a, #post-form .hint, #post-form .counter-row, #post-form input, #post-form textarea, #post-form button')]
          .filter(node => node.getClientRects().length)
          .map(node => ({ name: node.id || node.textContent.trim(),
            ratio: window.composerContrast(getComputedStyle(node).color, background(node)) }));
      });
      for (const sample of contrast) assert.ok(sample.ratio >= 4.5,
        `${sample.name}: text contrast ${sample.ratio} (${colorScheme}/${width})`);
      for (const selector of ['#post-body', '#post-author', '#post-submit']) {
        const ratio = await page.locator(selector).evaluate(node => {
          const style = getComputedStyle(node);
          const surface = getComputedStyle(document.getElementById('post-compose-panel')).backgroundColor;
          return window.composerContrast(node.tagName === 'BUTTON' ? style.backgroundColor : style.borderTopColor, surface);
        });
        assert.ok(ratio >= 3, `${selector}: control contrast ${ratio}`);
      }
      for (const selector of ['#post-author-hint', '#post-storage-scope', '#post-consequence', '#post-consequences-title', '#post-submit']) {
        await page.locator(selector).scrollIntoViewIfNeeded();
        assert.equal(await page.locator(selector).evaluate(node => {
          const rect = node.getBoundingClientRect();
          const panel = document.getElementById('post-compose-panel').getBoundingClientRect();
          return rect.left >= panel.left && rect.right <= panel.right &&
            (node.tagName !== 'BUTTON' && rect.height > panel.height ||
              rect.top >= panel.top && rect.bottom <= panel.bottom);
        }), true, `${selector} remains reachable without clipping`);
      }
      await page.locator('#post-compose-open').evaluate(el => el.focus());
      assert.equal(await page.locator('#post-form-title').evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.locator('#post-compose-cancel').evaluate(el => el === document.activeElement), true);
      await page.locator('#post-body').fill('A draft kept through both dismissal routes.');
      for (const [w, h] of [[300, 1800], [800, 800], [12000, 40]]) {
        const png = await page.evaluate(([w, h]) => {
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const context = canvas.getContext("2d");
          context.fillStyle = "#155f9e"; context.fillRect(0, 0, w, h);
          return canvas.toDataURL().split(",")[1];
        }, [w, h]);
        await page.locator('#post-image').setInputFiles({ name: `${w}-${h}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        await page.locator('#compose-preview-frame[data-state="ready"]').waitFor();
        const layout = await page.evaluate(() => {
          const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
          const img = document.getElementById('compose-preview-image');
          return { overflow: document.documentElement.scrollWidth > innerWidth, frame: box('compose-preview-frame'), image: box('compose-preview-image'), remove: box('remove-image'), alt: box('post-image-alt'), fit: getComputedStyle(img).objectFit, natural: [img.naturalWidth, img.naturalHeight] };
        });
        assert.equal(layout.overflow, false);
        assert.equal(layout.fit, 'contain');
        assert.deepEqual(layout.natural, [w, h]);
        assert.ok(layout.frame.height <= 384);
        assert.ok(layout.image.left >= layout.frame.left && layout.image.right <= layout.frame.right);
        assert.ok(layout.remove.bottom <= layout.frame.top);
        assert.ok(layout.alt.top >= layout.frame.bottom);
        await page.locator('#post-image').focus();
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#remove-image').evaluate(el => el === document.activeElement), true);
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#post-image-alt').evaluate(el => el === document.activeElement), true);
      }
      // 195x450 CSS pixels exercises reflow equivalent to a 390x900 viewport
      // at 200% browser zoom; this is not a claim of native zoom/AT coverage.
      await page.locator('#post-body').fill('P'.repeat(280));
      await page.locator('#post-image-alt').fill('D'.repeat(200));
      await page.locator('#post-author').fill('N'.repeat(60));
      await persistentActions();
      const stops = await page.evaluate(async () => {
        const { composerFocusables } = await import('/social.js');
        return composerFocusables(document.getElementById('post-compose-panel')).map(el => el.id || el.className);
      });
      assert.ok(stops.includes('post-submit'));
      assert.ok(stops.includes('remove-image'));
      await page.locator('#post-form-title').focus();
      for (const expected of stops) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const el = document.activeElement;
          const visible = el.id === 'post-image' ? el.closest('.file-button') : el;

          const rect = visible.getBoundingClientRect();
          const panel = document.getElementById('post-compose-panel');
          const bounds = visible.closest('#post-compose-body')
            ? document.getElementById('post-compose-body').getBoundingClientRect()
            : panel.getBoundingClientRect();
          const style = getComputedStyle(visible);
          return { name: el.id || el.className, ring: style.outlineStyle,
            ringWidth: parseFloat(style.outlineWidth),
            ringContrast: window.composerContrast(style.outlineColor, getComputedStyle(panel).backgroundColor),
            fits: rect.left >= bounds.left + 5 && rect.right <= bounds.right - 5 &&
              rect.top >= bounds.top + 5 && rect.bottom <= bounds.bottom - 5,
            overflow: panel.scrollWidth > panel.clientWidth };
        });
        assert.equal(focused.name, expected);
        assert.notEqual(focused.ring, 'none', `${expected}: ${colorScheme}/${width}`);
        assert.ok(focused.ringWidth >= 3, expected);
        assert.ok(focused.ringContrast >= 3, `${expected}: focus contrast ${focused.ringContrast}`);
        assert.equal(focused.fits, true, expected);
        assert.equal(focused.overflow, false);
      }
      for (const expected of [...stops].reverse().slice(1)) {
        await page.keyboard.press('Shift+Tab');
        assert.equal(await page.evaluate(() => document.activeElement.id || document.activeElement.className), expected);
      }
      await page.locator('#post-compose-cancel').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('#post-body').evaluate(el => el === document.activeElement), true);
      await page.locator('#post-body').focus();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#post-compose-open').evaluate(el => el === document.activeElement), true);
      await page.locator('#post-compose-open').click();
      assert.equal(await page.locator('#post-body').inputValue(), 'P'.repeat(280));
      assert.equal(await page.locator('#post-image-alt').inputValue(), 'D'.repeat(200));
      assert.equal(await page.locator('#post-author').inputValue(), 'N'.repeat(60));
      await page.getByRole('button', { name: 'Close composer', exact: true }).click();
      assert.equal(await page.locator('#post-compose-open').evaluate(el => el === document.activeElement), true);
      // The empty-feed invitation is a distinct trigger, including mouse clicks.
      const other = page.locator('#feed-state button').filter({ hasText: 'Write a post' });
      await other.click();
      assert.equal(await page.locator('#post-form-title').evaluate(el => el === document.activeElement), true);
      await page.locator('#post-body').fill('');
      await page.locator('#post-image-alt').fill('');
      await page.locator('#post-submit').click();
      assert.equal(await page.locator('#post-body').evaluate(el => el === document.activeElement), true);
      assert.equal(await page.locator('#post-validation-status').innerText(), 'Your post was not published. Check 2 fields.');
      for (const field of ['post-body', 'post-image-alt']) {
        assert.equal(await page.locator(`#${field}`).getAttribute('aria-invalid'), 'true');
        assert.ok((await page.locator(`#${field}`).getAttribute('aria-describedby')).split(/\s+/).includes(`${field}-error`));
      }
      await persistentActions();
      await page.locator('#post-image').setInputFiles({
        name: 'unsupported.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image'),
      });
      assert.equal(await page.locator('#post-submit').isDisabled(), true);
      assert.equal(await page.locator('#post-publish-blocker').isVisible(), true);
      assert.match(await page.locator('#post-publish-blocker').innerText(), /image|file/i);
      await persistentActions();
      // Text enlargement is separate from the reduced CSS viewport zoom case.
      await page.addStyleTag({ content: '#post-compose-panel * { font-size: 28px !important; }' });
      await persistentActions();
      for (const selector of ['#post-body-error', '#post-image-alt-error', '#post-consequence']) {
        await page.locator(selector).scrollIntoViewIfNeeded();
        assert.equal(await page.locator(selector).evaluate(node => {
          const body = document.getElementById('post-compose-body');
          const r = node.getBoundingClientRect();
          const b = body.getBoundingClientRect();
          return r.left >= b.left && r.right <= b.right && r.bottom > b.top && r.top < b.bottom;
        }), true, `${selector} remains scroll reachable with large text`);
      }
      await page.keyboard.press('Escape');
      assert.equal(await other.evaluate(el => el === document.activeElement), true);
      await page.close();
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
