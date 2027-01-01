import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { initDecisionLog } from "../src/app.js";
import { initReleasesPage } from "../src/releases-page.js";
import { REPOSITORY_PROOF_BRIEF, initRepositoryProofBrief } from "../src/repository-proof-brief.js";
import { REPOSITORY_DECISIONS } from "../src/seed-records.js";
import { loadPage, pressEnter, pressSpace, tabSequence } from "./support/browser.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const source = "https://github.com/AndrewLikesTea/wawalu-agent-lab/pull/2547";
test("brief contains the exact documented decision, rationale, public provenance and limitations", async () => {
  assert.equal(REPOSITORY_PROOF_BRIEF, "Decision: Mark every record row with whose record it is.\n\nWhy: The home page's record count and its rows did not say which records demonstrate Shiplog and which the visitor had added, so a reader could not tell the two apart from the list alone.\n\nPublic source: " + source + "\n\nLimitation: This is Shiplog's repository record—not a customer result, testimonial, benchmark, or claim about the currently deployed build.");
  const decision = REPOSITORY_DECISIONS.find(({ id }) => id === "shiplog-pr-2547");
  assert.ok(REPOSITORY_PROOF_BRIEF.includes(decision.title));
  assert.ok(REPOSITORY_PROOF_BRIEF.includes(decision.context));
  assert.equal(decision.repository.pullRequest, 2547);
  assert.match(await readFile(new URL("../docs/repository-proof.md", import.meta.url), "utf8"), /#2547/);
});

for (const [file, init, section] of [
  ["index.html", initDecisionLog, "#repository-last-verified"],
  ["releases.html", initReleasesPage, "#repository-proof"],
]) {
  async function open(t, clipboard) {
    const page = await loadPage(new URL(`../${process.env.SHIPLOG_E2E_BUILD_ROOT || "src"}/${file}`, import.meta.url));
    t.after(() => page.restore());
    const proof = page.document.querySelector(section);
    const links = () => proof.querySelectorAll("a").map((a) => a.getAttribute("href"));
    const originalLinks = links();
    await init(page.document, page.storage, { clipboard, readHealth: async () => { throw new Error("offline"); } });
    const host = proof.querySelector("#repository-proof-brief");
    const button = host.querySelector("button");
    const status = host.querySelector('[role="status"]');
    assert.equal(button.textContent, "Copy proof brief");
    assert.equal(status.getAttribute("aria-live"), "polite");
    assert.equal(status.getAttribute("aria-atomic"), "true");
    assert.ok(tabSequence(page.document).includes(button));
    assert.deepEqual(links(), originalLinks);
    assert.ok(links().includes(source));
    assert.ok(links().some((url) => url.includes("/src/build-stamp.js")));
    if (file === "index.html") assert.ok(links().includes("/decision.html?id=shiplog-pr-2547"));
    const expectedBrief = file === "releases.html"
      ? REPOSITORY_PROOF_BRIEF.replace(REPOSITORY_DECISIONS.find(({ id }) => id === "shiplog-pr-2547").title,
        "Label each record in the release list as an example record, repository record, or record added in this browser")
      : REPOSITORY_PROOF_BRIEF;
    return { page, host, button, status, links, originalLinks, expectedBrief };
  }

  test(`${file}: keyboard copy confirms only after success, retains focus, and suppresses pending duplicates`, async (t) => {
    const writes = [];
    let finish;
    const { page, host, button, status, expectedBrief } = await open(t, { writeText: (text) => { writes.push(text); return new Promise((resolve) => { finish = resolve; }); } });
    initRepositoryProofBrief(page.document);
    assert.equal(host.querySelectorAll("button").length, 1);
    button.focus();
    pressEnter(page.document);
    pressSpace(page.document);
    assert.deepEqual(writes, [expectedBrief]);
    assert.equal(status.textContent, "Copying proof brief…");
    assert.equal(button.getAttribute("aria-disabled"), "true");
    finish();
    await settle();
    assert.match(status.textContent, /^Proof brief copied\./);
    assert.equal(page.document.activeElement, button);
    assert.equal(button.getAttribute("aria-disabled"), "false");
    pressSpace(page.document);
    assert.equal(writes.length, 2);
    finish();
    await settle();
  });

  for (const mode of ["missing", "rejected", "throws"]) {
    test(`${file}: ${mode} clipboard exposes complete labeled manual copy text and allows retry`, async (t) => {
      let fail = true;
      const clipboard = mode === "missing" ? null : { writeText: () => {
        if (!fail) return Promise.resolve();
        if (mode === "throws") throw new Error("denied");
        return Promise.reject(new Error("denied"));
      } };
      const { page, host, button, status, links, originalLinks, expectedBrief } = await open(t, clipboard);
      button.focus();
      pressEnter(page.document);
      await settle();
      const text = host.querySelector("textarea");
      assert.equal(text.parentNode.hidden, false);
      assert.equal(text.value, expectedBrief);
      assert.ok(text.hasAttribute("readonly"));
      assert.equal(host.querySelector("label").getAttribute("for"), text.id);
      assert.match(page.document.getElementById(text.getAttribute("aria-describedby")).textContent, /Select the complete text/);
      assert.match(status.textContent, /^Could not copy/);
      assert.equal(page.document.activeElement, button);
      fail = false;
      pressSpace(page.document);
      await settle();
      assert.match(status.textContent, mode === "missing" ? /^Could not copy/ : /^Proof brief copied\./);
      assert.equal(text.parentNode.hidden, false);
      assert.deepEqual(links(), originalLinks);
    });
  }
}

test("shared styling keeps controls and fallback within narrow layouts with visible focus", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8")
    + await readFile(new URL("../src/repository-proof-brief.css", import.meta.url), "utf8");
  assert.match(css, /\.repository-proof-brief \{ min-width:0; overflow-wrap:anywhere/);
  assert.match(css, /\.repository-proof-brief textarea \{ box-sizing:border-box; max-width:100%/);
  assert.match(css, /@media\(max-width:520px\) \{ \.repository-proof-brief button \{ width:100%/);
  assert.match(css, /textarea:focus-visible[^}]*button:focus-visible[^}]*outline:3px solid var\(--focus-ring\)/);
});
