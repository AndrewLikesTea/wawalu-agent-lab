import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPage, pressEnter, textOf, typeText } from "./support/browser.js";
import { importPageModule, waitFor } from "./support/page-module.js";
import { handleLeadRequest, POST_FOLLOW_UP_TOPIC, FOLLOW_UP_TOPICS } from "../src/leads.js";
import { OWN_POST_REMOVAL, REPORT_POST_LABEL, REPORT_REASONS } from "../src/post-report.js";
import { INVITATION } from "../src/site-footer.js";
import { POST_COPY_LABEL } from "../src/post-share.js";
import { PUBLISHED_POST_TERMS } from "../src/social.js";

// Social's and People's reporting clause, read from both pages so the post page
// cannot drift from their bytes (#2942).
// The removal route sits right after the terms on every page that says them
// (#3115), in one wording.
const REPORT_CLAUSE = "Any visitor can select Report post on a published post to ask the Wawalu team to review it.";
const REMOVAL = "To ask the Wawalu team to remove your own post, select Report post on it and choose “Mistaken or posted in error”.";
assert.equal(OWN_POST_REMOVAL, REMOVAL);
assert.ok(REPORT_REASONS.some((reason) => reason.label === "Mistaken or posted in error"), "the removal route names a reason the form does not offer");
for (const file of ["social.html", "profile.html"]) {
  const markup = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
  assert.ok(markup.replace(/<[^>]+>/g, "").includes(`${PUBLISHED_POST_TERMS} ${REMOVAL} ${REPORT_CLAUSE}`), `${file} no longer follows the terms with the removal route and ${REPORT_CLAUSE}`);
}

// The block a shared link lands a stranger on. It used to be headed "Questions
// about this post from Social?" above four topics that are all about Shiplog —
// availability, a demonstration, a pilot, security and data handling — so it
// promised answers the form cannot route, and never named the control that does
// answer a question about the post. It carries Social's heading line now, says
// what the topics cover, and sends a question about the post itself to Report
// post (#2436). The last two sentences still say a Shiplog question prompted by
// this post has to say which, and they now name both controls by the words on
// them (#2541): "your message" named nothing on this page, and the free-text
// input under the topics is labelled "Anything else we should know?".
//
// Both sentences point at a button, and this page draws both buttons on the
// loaded post and in none of its other three states. #2603 therefore made them
// state-dependent: `waiting` is what ships in src/post.html and what a reader
// meets before, during and after a lookup that found nothing; `invitation` is
// what src/post-page.js writes into the paragraph once there is a post to
// report and a link to copy. The two are held apart here rather than in the
// markup tables, because only a driven page can show the switch happening.
// #3228: the post page, Social and People open on the request and its two subjects.
const OPENER = (tool) => `Send the Wawalu team that operates Shiplog a follow-up request with a question about Shiplog or about ${tool}.`;
const waiting = OPENER("Social") + " The topics below are about Shiplog — whether it is available for your team, a demonstration, a pilot, and security and data handling — not about this post. Nothing about the post is attached to the request automatically.";
const invitation = OPENER("Social") + " The topics below are about Shiplog — whether it is available for your team, a demonstration, a pilot, and security and data handling — not about this post. To ask the Wawalu team to review this post, select Report post. Nothing about the post is attached to the request automatically. Select Copy link to this post above, then paste the link into the Anything else we should know? field so the team knows which post you mean.";
const post = { id: "p-copy", author: "Mina Okafor", body: "Focus rings landed everywhere.", createdAt: "2026-07-14T09:00:00.000Z", likes: 0, comments: 0 };

for (const state of ["loading", "loaded"]) {
  test(`post follow-up names the individual post during ${state} and sends only disclosed fields`, async () => {
    const page = await loadPage(new URL("../src/post.html", import.meta.url), {
      location: { search: "?id=p-copy&author=Mina%20Okafor" },
    });
    const { document } = page;
    const byId = (id) => document.getElementById(id);
    const calls = [];
    const rows = [];
    let release;
    try {
      assert.equal(textOf(document.querySelector(".site-footer-invitation")), waiting);
      globalThis.fetch = async (url, options) => {
        if (url === "/social-demo-data.json") {
          await new Promise((resolve) => { release = resolve; });
          return new Response(JSON.stringify({ posts: [post] }));
        }
        assert.equal(url, "/api/leads");
        calls.push(JSON.parse(options.body));
        return handleLeadRequest(new Request("https://example.test/api/leads", options), {
          store: { capture: async (...args) => { rows.push(args); return { created: true, intent: args[5] }; } },
        });
      };
      await importPageModule("/site-footer-page.js");
      await importPageModule("/post-page.js");
      await waitFor(() => Boolean(release), "post lookup started");
      if (state === "loaded") {
        release();
        await waitFor(() => document.documentElement.dataset.shiplogPostDetail === "ready", "post loaded");
        assert.ok(textOf(byId("post-detail")).includes(post.body));
      }
      assert.equal(byId("post-detail").dataset.postState, state);
      assert.match(textOf(byId("page-title")), /post/i);
      assert.equal(textOf(document.querySelector(".site-footer-invitation")), state === "loaded" ? invitation : waiting);
      // #2942: the terms close on Social's reporting clause only beside the button.
      assert.equal(textOf(byId("post-published-terms")), state === "loaded" ? `${PUBLISHED_POST_TERMS} ${REMOVAL} ${REPORT_CLAUSE}` : PUBLISHED_POST_TERMS);
      assert.equal(textOf(byId("site-footer-topic-note")), "This request is sent about the Social post page — one post from Social, at its own link.");
      assert.equal(byId("site-footer-topic-note").hidden, false);
      byId("site-footer-intent-demo").click();
      byId("site-footer-email").focus();
      typeText(document, "reader@example.com");
      pressEnter(document);
      await waitFor(() => byId("site-footer-form").dataset.state === "success", "request saved");
      assert.deepEqual(calls, [{ email: "reader@example.com", purpose: "follow_up_social", topic: POST_FOLLOW_UP_TOPIC, intent: "demo" }]);
      assert.equal(rows[0][3], POST_FOLLOW_UP_TOPIC);
      assert.ok(textOf(byId("site-footer-confirmation")).includes(`Fixed page topic: ${POST_FOLLOW_UP_TOPIC}.`));
    } finally {
      // Only settle a lookup that started, or a failure above is replaced by this wait's timeout.
      if (release) {
        release();
        await waitFor(() => document.documentElement.dataset.shiplogPostDetail === "ready", "lookup settled before cleanup");
      }
      page.restore();
    }
  });
}

// The privacy sentence under this form says the typed message is sent, so a question
// must survive the real endpoint, not only a stubbed transport.
test("a question typed on the post page reaches the team with the post topic", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url));
  const { document } = page;
  const byId = (id) => document.getElementById(id);
  const rows = [];
  try {
    globalThis.fetch = async (url, options) => handleLeadRequest(new Request(`https://example.test${url}`, options), {
      store: { capture: async (...args) => { rows.push(args); return { created: true, intent: args[5] }; } },
    });
    await importPageModule("/site-footer-page.js");
    byId("site-footer-intent-pilot").click();
    byId("site-footer-message").focus();
    typeText(document, "Is this the focus-ring release?");
    byId("site-footer-email").focus();
    typeText(document, "reader@example.com");
    pressEnter(document);
    await waitFor(() => ["success", "error"].includes(byId("site-footer-form").dataset.state), "request settled");
    assert.equal(byId("site-footer-form").dataset.state, "success", textOf(byId("site-footer-status")));
    assert.deepEqual(rows.map((row) => [row[1], row[3], row[4]]),
      [["follow_up_social", POST_FOLLOW_UP_TOPIC, "Is this the focus-ring release?"]]);
  } finally {
    page.restore();
  }
});

// Social's block is about Shiplog, not about a post, and it now says so in the
// sentence a reader meets before the topics (#2557). What it must not become is
// the post page's block: no permalink to copy, no single post to name, and the
// fixed topic is still the feed. So the heading line is pinned whole here, and
// the two sentences that are the post page's alone are pinned absent.
test("Social feed keeps its general invitation and fixed topic", async () => {
  const page = await loadPage(new URL("../src/social.html", import.meta.url));
  try {
    await importPageModule("/site-footer-page.js");
    const { document } = page;
    const topic = "Social page — read short posts about shipped work, or publish one";
    assert.equal(FOLLOW_UP_TOPICS.follow_up_social, topic);
    assert.equal(document.getElementById("site-footer-form").dataset.followUpTopic, topic);
    assert.equal(textOf(document.getElementById("site-footer-topic-note")), `This request is sent about the ${topic}.`);
    const heading = textOf(document.querySelector(".site-footer-invitation"));
    assert.equal(heading, `${OPENER("Social")} Choose Shiplog to ask about availability or pricing, a demonstration, a pilot, or security and data handling. Choose Social (a separate lab tool) to ask about Social. The Shiplog topics do not apply to it, so type your question in the Anything else we should know? field. To ask the Wawalu team to review a post, select Report post on that post.`);
    assert.ok(heading.includes(`select ${REPORT_POST_LABEL} on that post`),
      `Social names the reporting control something other than "${REPORT_POST_LABEL}"`);
    assert.doesNotMatch(heading, /Copy link to this post|this post itself/,
      "Social's heading line took on the post page's sentences about one named post");
  } finally {
    page.restore();
  }
});

// #2937: Report post asks for a review, possibly a removal; it takes a reason
// and sends no reply, so it is not where a question goes. Both pages that list
// posts say what it is for in the words of Social's reporting guidance.
for (const file of ["social.html", "profile.html"]) {
  test(`${file} offers Report post for a review, not for a question`, async () => {
    const page = await loadPage(new URL(`../src/${file}`, import.meta.url));
    try {
      const heading = textOf(page.document.querySelector(".site-footer-invitation"));
      assert.ok(heading.includes(`To ask the Wawalu team to review a post, select ${REPORT_POST_LABEL} on that post.`),
        `${file} does not say what ${REPORT_POST_LABEL} is for`);
      assert.doesNotMatch(heading, /question is about one of the posts|on that post instead/,
        `${file} still sends a question about a post to ${REPORT_POST_LABEL}`);
      // #3108: the line names each choice as its radio label reads, says the
      // Shiplog topics are off for the tool, and never says "subject".
      for (const id of ["site-footer-subject-shiplog", "site-footer-subject-tool"]) {
        const label = textOf(page.document.querySelector(`label[for="${id}"]`));
        assert.ok(heading.includes(`Choose ${label} to ask about`), `${file} does not name the "${label}" choice`);
      }
      assert.match(heading, /The Shiplog topics do not apply to it/, `${file} does not say the topics are off for the tool`);
      // #3393: and where the question goes instead, by the field's rendered name.
      const message = textOf(page.document.querySelector('label[for="site-footer-message"]')).replace(/ \(optional\)$/, "");
      assert.ok(heading.includes(`type your question in the ${message} field.`), `${file} does not say where to type a tool question`);
      assert.doesNotMatch(heading, /switch/i, `${file} describes the form's mechanism instead of what the visitor sees`);
      assert.equal(/subject/i.test(heading), false, `${file} calls a choice a subject`);
      assert.equal(heading.split(/(?<=\.) /).filter((s) => s.includes(REPORT_POST_LABEL)).length, 1,
        `${file} names ${REPORT_POST_LABEL} in more than one sentence`);
    } finally {
      page.restore();
    }
  });
}

// The half of #2436 that ships in the markup: the block opens on the heading
// line Social and People render. The other half — the pointer at Report post —
// is no longer here to read. It named a control this page draws on the loaded
// post and in none of its other three states, so #2603 moved it onto
// src/post-page.js; the driven tests above and below hold the loaded wording,
// and what this one holds is that a reader whose lookup has not answered is
// told to select nothing. The pointer, when it arrives, still lands in the
// invitation, which every task page reads before the panel
// (tests/footer-directory-order.test.js), so it is above the topic choices.
test("the post page opens on Social's heading line and names no control before one is drawn", async () => {
  const page = await loadPage(new URL("../src/post.html", import.meta.url));
  try {
    const paragraph = textOf(page.document.querySelector(".site-footer-invitation"));
    assert.ok(paragraph.startsWith(`${OPENER("Social")} `),
      "the post page no longer opens on the invitation Social carries");
    assert.ok(!paragraph.startsWith(INVITATION), "the post page reverted to the Shiplog-only opener");
    assert.equal(paragraph, waiting, "the shipped heading line changed");
    for (const label of [REPORT_POST_LABEL, POST_COPY_LABEL]) {
      assert.equal(paragraph.includes(label), false,
        `the shipped heading line sends a waiting reader to "${label}", which is not on the page yet`);
    }
    const markup = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
    assert.ok(markup.indexOf('class="site-footer-invitation"') < markup.indexOf('id="site-footer-intent"'),
      "the pointer to Report post is read after the topic choices");
    // The form's own copy is untouched: same four topics, same action.
    for (const label of ["Availability or pricing", "A product demonstration", "A pilot evaluation", "Security or data handling"])
      assert.ok(markup.includes(`>${label}</label>`), `the post page stopped offering "${label}"`);
    assert.ok(markup.includes('<button type="submit">Request a follow-up</button>'),
      "the post page changed the submit label the privacy invariant discovers forms by");
  } finally {
    page.restore();
  }
});

// The free-text input's label, as the markup ships it: the name, then the
// parenthetical that says whether to fill it in. The sentence quotes the name
// and leaves the parenthetical out, because "(optional)" is not part of what the
// field is called.
const MESSAGE_NAME = "Anything else we should know?";
const MESSAGE_LABEL = `${MESSAGE_NAME} (optional)`;
const LIVE_ID = "3f1c2a7e-9b4d-4c21-8f3a-1d2e3f4a5b6c";

// The two ways this page gets a post, which are two different fetches: a seed id
// is looked up in the static demo file and never reaches the API, and a UUID is
// asked of /api/social-posts first (src/post-page.js). A control that only one
// of them drew could not be named in prose that ships in the markup for both.
const FLOWS = [
  ["a seed id", `?id=${post.id}`, (url) => {
    if (url === "/social-demo-data.json") return { ok: true, status: 200, json: async () => ({ posts: [post] }) };
    throw new Error(`Unexpected request: ${url}`);
  }],
  ["a live post id", `?id=${LIVE_ID}`, (url) => {
    // The API's wire shape, not the feed's: content and timestamp, which
    // normalizeProfileApiPosts translates.
    if (url === `/api/social-posts/${LIVE_ID}`) {
      return { ok: true, status: 200, json: async () => ({ post: {
        id: LIVE_ID, author: post.author, content: post.body, timestamp: post.createdAt,
        like_count: 0, comment_count: 0, source: "shiplog-web",
      } }) };
    }
    throw new Error(`Unexpected request: ${url}`);
  }],
];

// #2541: the sentence told the reader to "paste the link into your message",
// and nothing on this page is called a message. Each control it names is looked
// up in the rendered page here rather than trusted from the markup, in both
// flows, so a label that moves or a control that stops rendering fails at the
// sentence that promises it.
test("every control the follow-up sentence names is rendered on the page, in both ways a post resolves", async () => {
  for (const [name, search, answer] of FLOWS) {
    const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search } });
    const { document } = page;
    try {
      globalThis.fetch = async (url) => answer(String(url));
      await importPageModule("/post-page.js");
      await waitFor(() => document.documentElement.dataset.shiplogPostDetail === "ready", `${name}: the lookup settled`);
      assert.equal(document.querySelector("#post-detail").dataset.postState, "loaded", `${name}: no post loaded`);

      const sentence = textOf(document.querySelector(".site-footer-invitation"));
      assert.equal(sentence, invitation, `${name}: the follow-up block's words changed`);

      // The review guidance names the visible action on this loaded post.
      const reportButton = document.getElementById("post-detail").querySelector(".post-report-button");
      assert.ok(reportButton, `${name}: the loaded post has no reporting control`);
      assert.equal(textOf(reportButton), "Report post");
      assert.ok(sentence.includes(`To ask the Wawalu team to review this post, select ${textOf(reportButton)}.`),
        `${name}: the review guidance does not match the visible reporting control`);
      assert.equal(textOf(document.getElementById("post-published-terms")), `${PUBLISHED_POST_TERMS} ${REMOVAL} ${REPORT_CLAUSE}`,
        `${name}: the terms are not followed by the removal route and Social's reporting clause`);
      assert.ok(REMOVAL.includes(`select ${textOf(reportButton)} on it`), `${name}: the removal route does not name the visible control`);

      // The copying control: named by the words on it, and there is exactly one.
      assert.ok(sentence.includes(`Select ${POST_COPY_LABEL} above,`),
        `${name}: the sentence names a copying control other than "${POST_COPY_LABEL}"`);
      const buttons = document.querySelectorAll("button").map((button) => textOf(button));
      assert.equal(buttons.filter((words) => words === POST_COPY_LABEL).length, 1,
        `${name}: the page draws ${buttons.filter((words) => words === POST_COPY_LABEL).length} controls reading "${POST_COPY_LABEL}"`);
      // "above" is reading order, which is also tab order: the post region is
      // ahead of the footer this sentence sits in.
      assert.ok(document.getElementById("post-copy").closest("#post-detail"),
        `${name}: the control the sentence places above the footer is not in the post region`);

      // The free-text input: named by its label, minus the optional marker.
      const labels = document.querySelectorAll('label[for="site-footer-message"]');
      assert.equal(labels.length, 1, `${name}: the free-text input has ${labels.length} labels`);
      assert.equal(textOf(labels[0]), MESSAGE_LABEL, `${name}: the free-text input is labelled something else`);
      assert.ok(sentence.includes(`into the ${MESSAGE_NAME} field`),
        `${name}: the sentence names a free-text input other than "${MESSAGE_NAME}"`);

      // The word that named nothing on this page.
      assert.equal(sentence.includes("your message"), false, `${name}: the sentence is back to naming a message`);
      assert.equal(textOf(document.getElementById("main-content")).includes("your message"), false,
        `${name}: a message appeared in the post region`);
    } finally {
      page.restore();
    }
  }
});

// #3178: the form takes a Social question itself now (#3093 sent it to Social's
// form), so the sentence after "not about this post" names the two choices the
// way their radios read, in Social's words for the Social one. It is a
// paragraph of its own because the one above is rewritten as text once a post
// loads, so it is checked in both states.
const SOCIAL_CHOICE = "Choose Social (a separate lab tool) to ask about Social. The Shiplog topics do not apply to it, so type your question in the Anything else we should know? field.";
const SOCIAL_QUESTIONS = `Choose Shiplog to ask about those Shiplog topics. ${SOCIAL_CHOICE}`;
test("the post page takes Social questions in its own form, after the not-about-this-post sentence", async () => {
  const markup = await readFile(new URL("../src/post.html", import.meta.url), "utf8");
  assert.ok(markup.indexOf('id="post-social-questions"') > markup.indexOf('id="site-footer"'),
    "the Social choice line is not in the follow-up section");
  assert.ok(markup.indexOf('id="post-detail"') < markup.indexOf('id="post-social-questions"'),
    "the Social choice line sits before #post-detail");
  const social = await readFile(new URL("../src/social.html", import.meta.url), "utf8");
  assert.ok(social.includes(SOCIAL_CHOICE), "Social words its Social choice differently now");
  for (const [name, search, answer] of [["waiting", "", null], FLOWS[0]]) {
    const page = await loadPage(new URL("../src/post.html", import.meta.url), { location: { search } });
    const { document } = page;
    try {
      if (answer) {
        globalThis.fetch = async (url) => answer(String(url));
        await importPageModule("/post-page.js");
        await waitFor(() => document.documentElement.dataset.shiplogPostDetail === "ready", `${name}: the lookup settled`);
      }
      const inner = document.getElementById("site-footer-title").parentNode;
      const elements = inner.children.filter((node) => node.nodeType === 1);
      const blocks = elements.filter((node) => node.getAttribute("class") === "site-footer-invitation");
      assert.equal(blocks.length, 2, `${name}: ${blocks.length} invitation paragraphs`);
      assert.ok(textOf(blocks[0]).includes("— not about this post. "), `${name}: the first paragraph lost "not about this post"`);
      assert.equal(blocks[1].getAttribute("id"), "post-social-questions", `${name}: the Social pointer is not right after it`);
      assert.equal(elements.indexOf(blocks[1]), elements.indexOf(blocks[0]) + 1, `${name}: something sits between the two sentences`);
      assert.equal(textOf(blocks[1]), SOCIAL_QUESTIONS, `${name}: the Social choice line's words changed`);
      // No detour: the line sends nobody to the feed to ask.
      assert.equal(blocks[1].querySelectorAll("a").length, 0, `${name}: the Social choice line links off the page`);
      const footer = textOf(document.getElementById("site-footer"));
      assert.doesNotMatch(footer, /follow-up request on Social|which takes them/, `${name}: the feed detour is back`);
      // Each choice is named as its radio reads.
      for (const id of ["site-footer-subject-shiplog", "site-footer-subject-tool"]) {
        const labels = document.querySelectorAll(`label[for="${id}"]`);
        assert.equal(labels.length, 1, `${name}: ${id} has ${labels.length} labels`);
        assert.ok(textOf(blocks[1]).includes(`Choose ${textOf(labels[0])} to ask about`), `${name}: ${id} is not named`);
      }
      // Asking about Social is still not reporting this post.
      if (answer) {
        assert.ok(textOf(blocks[0]).includes("To ask the Wawalu team to review this post, select Report post."),
          `${name}: reporting this post is no longer told apart from asking`);
      }
    } finally {
      page.restore();
    }
  }
});

test("the post topic is accepted only for Social requests; arbitrary topics stay invalid", async () => {
  for (const [purpose, topic] of [
    ["follow_up_people", POST_FOLLOW_UP_TOPIC],
    ["follow_up_social", `${POST_FOLLOW_UP_TOPIC}: p-copy`],
  ]) {
    const response = await handleLeadRequest(new Request("https://example.test/api/leads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "reader@example.com", purpose, topic }),
    }), { store: { capture: async () => assert.fail("invalid topic must not be stored") } });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error.code, "invalid_topic");
  }
});
