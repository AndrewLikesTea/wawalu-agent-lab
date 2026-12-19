// The observatory's headline: one all-time merged pull request count for
// AndrewLikesTea/wawalu-agent-lab, read from GitHub's public search, with the
// matching github.com search linked beside it so a buyer can check it.
//
// Every request goes through a stubbed transport — lab tests can otherwise reach
// live GitHub. Assertions are on text, counts, and attributes, never on whole
// elements.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import {
  ALL_TIME_COUNT_URL,
  ALL_TIME_VERIFY_URL,
  loadAllTimeCount,
  readAllTimeMergedCount,
  wireAllTimeCount,
} from "../src/agents.js";
import { installDocument } from "./support/dom.js";
import { loadPage, textOf } from "./support/browser.js";

installDocument();

const PAGE_URL = new URL("../src/agents.html", import.meta.url);
const VERIFY_HREF = "https://github.com/AndrewLikesTea/wawalu-agent-lab/pulls?q=is%3Apr+is%3Amerged";
const SENTENCE = "3325 merged pull requests in AndrewLikesTea/wawalu-agent-lab, all time";

const answer = (body, { ok = true, status = 200 } = {}) => async (url) => {
  assert.equal(url, ALL_TIME_COUNT_URL, "the block requested something other than the search");
  return { ok, status, json: async () => structuredClone(body) };
};

const readout = (document) => textOf(document.querySelector("#all-time-figure-readout"));
const verifyLinks = (document) => document.querySelector("#all-time-figure")
  .querySelectorAll("a").filter((link) => link.getAttribute("href") === VERIFY_HREF);

async function observatory(t) {
  const page = await loadPage(PAGE_URL);
  t.after(() => page.restore());
  return page.document;
}

test("the served page leads with the all-time block, no number, and the check link", async (t) => {
  const document = await observatory(t);
  const headings = document.querySelectorAll("h1,h2").map((node) => node.id);
  assert.deepEqual(headings.slice(0, 2), ["page-title", "all-time-figure-title"]);
  assert.equal(document.querySelector("#all-time-figure").dataset.state, "loading");
  assert.doesNotMatch(readout(document), /\d/);
  assert.equal(document.querySelector("#all-time-figure-readout").getAttribute("role"), "status");
  assert.ok(document.querySelector("#all-time-figure-actions").hidden, "no retry before anything failed");
  assert.equal(verifyLinks(document).length, 1);
  assert.equal(ALL_TIME_VERIFY_URL, VERIFY_HREF);
});

test("(a) a success renders the exact all-time sentence beside the exact check link", async (t) => {
  const document = await observatory(t);
  await loadAllTimeCount(document, answer({ total_count: 3325, incomplete_results: false, items: [] }));
  const section = document.querySelector("#all-time-figure");
  assert.equal(section.dataset.state, "live");
  assert.ok(readout(document).includes(SENTENCE), readout(document));
  assert.match(readout(document), /counted by GitHub search when this page loaded/i);
  assert.doesNotMatch(textOf(section), /sample|estimate|about|~/i);
  assert.ok(document.querySelector("#all-time-figure-actions").hidden);
  assert.equal(verifyLinks(document).length, 1);
});

test("a count of one is singular", async (t) => {
  const document = await observatory(t);
  await loadAllTimeCount(document, answer({ total_count: 1, incomplete_results: false }));
  assert.ok(readout(document).includes("1 merged pull request in AndrewLikesTea/wawalu-agent-lab, all time"));
});

const FAILURES = {
  "a 403 response": answer({ message: "API rate limit exceeded" }, { ok: false, status: 403 }),
  "a network rejection": async () => { throw new TypeError("Failed to fetch"); },
  "a malformed body": answer({ total_count: "3325" }),
  "a missing total_count": answer({ incomplete_results: false }),
  "a negative total_count": answer({ total_count: -1 }),
  "a fractional total_count": answer({ total_count: 12.5 }),
  "incomplete results": answer({ total_count: 3325, incomplete_results: true }),
  "a body that is not JSON": async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad"); } }),
};

for (const [name, fetcher] of Object.entries(FAILURES)) {
  test(`(b) ${name} shows the unavailable state with no number, a Retry, and the check link`, async (t) => {
    const document = await observatory(t);
    await loadAllTimeCount(document, fetcher);
    assert.equal(document.querySelector("#all-time-figure").dataset.state, "unavailable");
    assert.match(readout(document), /count unavailable/i);
    assert.doesNotMatch(readout(document), /\d/, "no number and no zero on failure");
    assert.ok(!document.querySelector("#all-time-figure-actions").hidden, "the retry is offered");
    const retry = document.querySelector("#retry-all-time-figure");
    assert.equal(retry.type, "button");
    assert.match(textOf(retry), /^Retry/);
    assert.equal(verifyLinks(document).length, 1);
  });
}

test("(c) Retry after a failure re-runs the search and renders the number", async (t) => {
  const document = await observatory(t);
  const calls = [];
  let fail = true;
  const fetcher = async (url) => {
    calls.push(url);
    if (fail) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ total_count: 3325, incomplete_results: false }) };
  };
  await wireAllTimeCount(document, fetcher)();
  assert.equal(document.querySelector("#all-time-figure").dataset.state, "unavailable");
  fail = false;
  document.querySelector("#retry-all-time-figure").click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 2, "Retry issued a second request");
  assert.equal(document.querySelector("#all-time-figure").dataset.state, "live");
  assert.ok(readout(document).includes(SENTENCE));
  assert.ok(document.querySelector("#all-time-figure-actions").hidden, "the retry leaves once a count arrived");
  assert.equal(document.activeElement?.getAttribute("id"), "all-time-figure-readout");
});

test("(d) the query names the repository, pull requests, and merged", async () => {
  let sent = "";
  await readAllTimeMergedCount(async (url) => {
    sent = url;
    return { ok: true, status: 200, json: async () => ({ total_count: 7, incomplete_results: false }) };
  });
  const url = new URL(sent);
  assert.equal(url.origin + url.pathname, "https://api.github.com/search/issues");
  const query = url.searchParams.get("q");
  for (const term of ["repo:AndrewLikesTea/wawalu-agent-lab", "is:pr", "is:merged"]) {
    assert.ok(query.split(" ").includes(term), `${term} is missing from ${query}`);
  }
});

test("(e) no source file hard-codes an all-time count", async () => {
  const dir = new URL("../src/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => /\.(html|js|json)$/.test(name));
  assert.ok(files.includes("agents.js") && files.includes("agents.html"));
  for (const name of files) {
    const text = await readFile(new URL(name, dir), "utf8");
    assert.doesNotMatch(text, /\d[\d,]*\s*(<[^>]*>\s*)*merged pull requests? in AndrewLikesTea\/wawalu-agent-lab/,
      `${name} writes a number into the all-time sentence`);
    assert.doesNotMatch(text, /total_count\s*[:=]\s*\d/, `${name} hard-codes a total_count`);
  }
});
