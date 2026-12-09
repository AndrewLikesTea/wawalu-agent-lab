// RUN_AVAILABILITY_BROWSER=1 node --test tests/homepage-availability-pricing-rendered.test.js
// Requires workspace Playwright and Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

test("availability inquiry at desktop and narrow widths: navigation, focus, announced state and overflow", {
  skip: !process.env.RUN_AVAILABILITY_BROWSER && "Requires workspace Playwright/Chromium",
}, async () => {
  const { chromium } = await import("playwright");
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!/^\/[a-zA-Z0-9_./-]*$/.test(pathname) || pathname.includes("..")) {
      res.writeHead(404).end(); return;
    }
    try {
      const file = pathname === "/" ? "/index.html" : pathname;
      const body = await readFile(new URL(`../src${file}`, import.meta.url));
      res.setHeader("content-type", { js: "text/javascript", css: "text/css", html: "text/html" }[file.split(".").pop()] || "application/octet-stream");
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const width of [320, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.route("**/api/**", route => route.fulfill({ status: 200, json: {} }));
      const origin = `http://127.0.0.1:${server.address().port}`;
      await page.goto(origin);
      await page.locator("#buyer-intent-demo").waitFor();
      const action = page.getByRole("link", { name: "Ask about availability or pricing", exact: true });
      assert.ok(await action.isVisible());
      await page.locator("#hero-demonstration").focus();
      await page.keyboard.press("Tab");
      assert.equal(await action.evaluate(el => el === document.activeElement), true);
      const focus = await action.evaluate(el => ({ visible: el.matches(":focus-visible"), width: getComputedStyle(el).outlineWidth }));
      assert.equal(focus.visible, true);
      assert.ok(parseFloat(focus.width) >= 2);
      await page.keyboard.press("Enter");
      const topic = page.getByRole("combobox", { name: "Discussion topic", exact: true });
      assert.equal(await topic.inputValue(), "availability_pricing");
      assert.equal(await topic.evaluate(el => el === document.activeElement), true);
      assert.match(await page.locator("#buyer-intent-carried").innerText(), /Availability and cost are answered on request/);
      const cdp = await page.context().newCDPSession(page);
      const tree = await cdp.send("Accessibility.getFullAXTree");
      assert.ok(tree.nodes.some(node => !node.ignored && node.role?.value === "combobox"
        && node.name?.value === "Discussion topic" && node.value?.value === "Availability or pricing"));
      for (const locator of [action, topic]) {
        const bounds = await locator.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `control overflows at ${width}px`);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const shared = page.url();
      await page.reload();
      await topic.waitFor();
      assert.equal(await topic.inputValue(), "availability_pricing");
      assert.equal(page.url(), shared);
      await topic.selectOption("pilot");
      assert.equal(await topic.inputValue(), "pilot");
      await page.goto(origin);
      await page.locator("#buyer-intent-demo").waitFor();
      assert.equal(await topic.count(), 0);
      await page.close();
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
