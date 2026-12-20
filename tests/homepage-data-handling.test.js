// #3333: an ungated "Shiplog data handling" brief on Home, shareable as
// #data-handling. Each sentence is held to the control or code it describes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { parseHtml, textOf } from "./support/browser.js";
import { STORAGE_KEY } from "../src/app.js";
import { RELEASE_STORAGE_KEY } from "../src/releases.js";

const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
const document = parseHtml(html);
const text = (id) => textOf(document.getElementById(id));

test("the brief is a static, titled section at #data-handling", () => {
  assert.equal(document.querySelectorAll("#data-handling").length, 1);
  const section = document.getElementById("data-handling");
  assert.equal(section.getAttribute("aria-labelledby"), "data-handling-title");
  assert.equal(text("data-handling-title"), "Shiplog data handling");
  assert.equal(section.querySelectorAll("li").length, 5);
  // The home tab order is pinned, so the brief adds no tab stop.
  assert.equal(section.querySelectorAll("a,button,summary,input,select,textarea,[tabindex]").length, 0);
  assert.doesNotMatch(textOf(section), /encrypt|secure\b|compliant|never leaves/i);
});

test("each claim names the shipped storage and controls", async () => {
  assert.equal(text("data-handling-storage"),
    "Decisions and releases you record are kept in this browser’s local storage. No Shiplog account or server holds them.");
  assert.equal(STORAGE_KEY, "shiplog.decisions.v1");
  assert.equal(RELEASE_STORAGE_KEY, "shiplog.releases.v1");

  assert.match(text("data-handling-archive"), /^“Download complete Shiplog archive”, under “Export your Shiplog records” on this page, is the only control that sends records to a server\./);
  assert.match(text("data-handling-archive"), /does not retain them\.$/);
  assert.equal(text("download-shiplog-archive"), "Download complete Shiplog archive");
  assert.equal(text("export-title"), "Export your Shiplog records");
  const handler = await readFile(new URL("../functions/api/shiplog-archive.js", import.meta.url), "utf8");
  assert.match(handler, /Stateless: no DB binding/);

  assert.equal(text("data-handling-json"), "“Download JSON” is different: it builds the file in this browser and sends nothing.");
  assert.equal(text("export-shiplog"), "Download JSON");

  assert.equal(text("data-handling-excluded"),
    "Shiplog does not use Wawalu customer data, production telemetry, internal APIs, or credentials.");
  const charter = await readFile(new URL("../PRODUCT.md", import.meta.url), "utf8");
  assert.match(charter, /without access to Wawalu customer or telemetry data/);
  assert.match(charter, /No Wawalu production database, cookies, credentials, or internal APIs/);
});

test("the brief points to the security follow-up, which still ships", () => {
  assert.match(text("data-handling-follow-up"), /press “Ask about Shiplog security or data handling” at the top of this page/);
  assert.equal(document.querySelectorAll("#hero-security-inquiry").length, 1);
  assert.equal(text("hero-security-inquiry"), "Ask about Shiplog security or data handling");
  assert.equal(document.getElementById("hero-security-inquiry").getAttribute("href"), "#site-footer-form");
  assert.ok(html.indexOf('id="security-boundaries"') < html.indexOf('id="data-handling"'));
  assert.ok(html.indexOf('id="data-handling"') < html.indexOf('id="site-footer-form"'));
});
