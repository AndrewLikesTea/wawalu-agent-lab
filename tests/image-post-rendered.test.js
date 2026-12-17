// RUN_IMAGE_POST_BROWSER=1 node --test tests/image-post-rendered.test.js
// Uses actual route markup/styles and the shipped renderers, not screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const shapes = [[900,1200], [800,800], [2400,200], [2,3]];
const description = 'An image described in full. '.repeat(8).slice(0,200);
const body = 'Long post words '.repeat(20).slice(0,180) + 'x'.repeat(100);

test('image posts: rendered geometry, accessible captions, contrast and keyboard order on every route', {
  skip: !process.env.RUN_IMAGE_POST_BROWSER && 'Requires local Playwright/Chromium', timeout: 120000,
}, async () => {
  const { chromium } = await import('playwright');
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes('..')) return res.writeHead(404).end();
    try {
      const data = await readFile(new URL(`../src${path}`, import.meta.url));
      res.setHeader('content-type', { js:'text/javascript', css:'text/css', html:'text/html', json:'application/json' }[path.split('.').pop()] || 'application/octet-stream');
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const colorScheme of ['light','dark']) for (const width of [390,1280]) {
      for (const surface of ['social','profile','post']) {
        const page = await browser.newPage({ colorScheme, viewport:{ width, height:900 } });
        await page.route('**/api/**', route => route.fulfill({ json:{ posts:[] } }));
        await page.route('**/social-demo-data.json', route => route.fulfill({ json:{ posts:[] } }));
        await page.route('**/media/check-*.svg', route => {
          const [w,h] = new URL(route.request().url()).pathname.match(/check-(\d+)-(\d+)/).slice(1);
          return route.fulfill({ contentType:'image/svg+xml', body:`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="gray"/></svg>` });
        });
        await page.goto(`http://127.0.0.1:${server.address().port}/${surface}.html?id=check&author=Mina`, { waitUntil:'networkidle' });
        for (const [w,h] of shapes) {
          await page.evaluate(async ({ surface,w,h,body,description }) => {
            const post = { id:'check', author:'Mina', body, createdAt:'2026-07-14T09:00:00Z', image:{ src:`/media/check-${w}-${h}.svg`, alt:description, width:w, height:h } };
            if (surface === 'social') {
              const { renderPosts } = await import('/social.js');
              renderPosts(document.querySelector('#post-feed'), [post], { onReport:()=>{} });
            } else if (surface === 'profile') {
              const { renderProfileGrid } = await import('/profile.js');
              renderProfileGrid(document.querySelector('#profile-grid'), [post], { author:'Mina', onReport:()=>{} });
            } else {
              const { renderPostDetail } = await import('/post-detail.js');
              renderPostDetail(document.querySelector('#post-detail'), post, { location });
              const { renderReportButton } = await import('/post-report.js');
              document.querySelector('#post-detail .share-control').append(renderReportButton(post, 'Jul 14, 2026', ()=>{}));
            }
          }, { surface,w,h,body,description });
          const card = page.locator(surface === 'social' ? '.post-card' : surface === 'profile' ? '.profile-tile' : '.detail-post');
          const img = card.locator('img');
          await img.scrollIntoViewIfNeeded();
          await img.evaluate(el => el.decode());
          const geometry = await card.evaluate(el => {
            const image = el.querySelector('img'), caption = el.querySelector('figcaption');
            const box = el.getBoundingClientRect(), i = image.getBoundingClientRect(), c = caption.getBoundingClientRect();
            return { width:i.width, height:i.height, within:i.left >= box.left && i.right <= box.right && c.right <= box.right,
              follows:c.top >= i.bottom, overflow:document.documentElement.scrollWidth > innerWidth,
              clipped:[el,caption].some(n => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) };
          });
          assert.ok(geometry.within && geometry.follows && !geometry.overflow && !geometry.clipped, JSON.stringify({surface,width,w,h,geometry}));
          assert.ok(geometry.width <= w && geometry.height <= h, 'no source upscaling');
          assert.ok(Math.abs(geometry.width / geometry.height - w/h) < .02, 'aspect ratio');
          assert.equal(await img.getAttribute('alt'), 'Posted image');
          const ax = await card.ariaSnapshot();
          assert.equal(ax.split(description).length - 1, 1, 'one full accessible description');
          const region = page.locator(surface === 'social' ? '.post-card' : surface === 'profile' ? '.profile-cell' : '#post-detail');
          const controls = region.locator('a,button');
          const contrasts = await region.evaluate(root => {
            const rgb = value => value.match(/[\d.]+/g).slice(0,3).map(Number);
            const luminance = color => rgb(color).map(v => {
              v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
            }).reduce((sum,v,i) => sum + v * [.2126,.7152,.0722][i],0);
            const background = el => {
              for (let n=el;n;n=n.parentElement) {
                const c = getComputedStyle(n).backgroundColor;
                if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
              }
              return 'rgb(255,255,255)';
            };
            const ratio = (a,b) => { a=luminance(a); b=luminance(b); return (Math.max(a,b)+.05)/(Math.min(a,b)+.05); };
            return [...root.querySelectorAll('*')].filter(el => el.getClientRects().length && !el.closest('[aria-hidden="true"]') && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).map(el => ({
              text:el.textContent, ratio:ratio(getComputedStyle(el).color,background(el))
            }));
          });
          for (const value of contrasts) assert.ok(value.ratio >= 4.5, JSON.stringify({surface,colorScheme,...value}));
          // Enter from the previous native stop, then traverse using Tab only.
          await page.evaluate(() => { document.body.tabIndex=-1; document.body.focus(); document.body.removeAttribute('tabindex'); window.scrollTo(0,0); });
          let reached = false;
          for (let n=0;n<150;n++) {
            await page.keyboard.press('Tab');
            if (await controls.first().evaluate(el => el === document.activeElement)) { reached=true; break; }
          }
          assert.ok(reached, 'publisher reachable by keyboard');
          for (let n=0;n<await controls.count();n++) {
            if (n) await page.keyboard.press('Tab');
            const state = await controls.nth(n).evaluate(el => {
              const css = getComputedStyle(el);
              const lum = color => color.match(/[\d.]+/g).slice(0,3).map(Number).map(v => {
                v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
              }).reduce((sum,v,i) => sum + v * [.2126,.7152,.0722][i],0);
              let background = 'rgb(255,255,255)';
              for (let n=el.parentElement;n;n=n.parentElement) {
                const c = getComputedStyle(n).backgroundColor;
                if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { background=c; break; }
              }
              const a=lum(css.outlineColor), b=lum(background);
              return { focused:el === document.activeElement, outline:parseFloat(css.outlineWidth), style:css.outlineStyle,
                contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05) };
            });
            assert.ok(state.focused && state.outline >= 2 && state.style !== 'none' && state.contrast >= 3);
          }
        }
        await page.close();
      }
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
