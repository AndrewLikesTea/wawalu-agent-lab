import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, textOf, tabSequence, DomEvent } from './support/browser.js';
import { mountSocialFeed, composerFocusables } from '../src/social.js';

test('composer sections preserve visible warnings, associations and reading order', async t => {
  const page = await loadPage(new URL('../src/social.html', import.meta.url), {});
  t.after(() => page.restore());
  mountSocialFeed(page.document, { posts: [], state: 'ready', storage: page.storage });
  const id = name => page.document.querySelector(`#${name}`);
  id('post-compose-open').click();
  const form = id('post-form');
  const sections = form.querySelectorAll('section');
  assert.deepEqual(sections.map(section => textOf(id(section.getAttribute('aria-labelledby')))),
    ['Post content', 'Publisher identity', 'Before you publish']);
  // The consequences are the last thing read before Publish post (#3249): no
  // reporting section restating the review stands between them.
  assert.doesNotMatch(textOf(form), /reviews reports|does not immediately remove/);
  for (const section of sections) {
    assert.equal(id(section.getAttribute('aria-labelledby')).tagName, 'H3');
    assert.equal(section.getAttribute('tabindex'), null);
    assert.equal(section.hidden, false);
  }
  const order = [];
  const visit = node => { for (const child of node.children) { order.push(child); visit(child); } };
  visit(form);
  const submitIndex = order.indexOf(id('post-submit'));
  const consequences = sections.at(-1);
  const inside = node => { for (let at = node; at; at = at.parentNode) if (at === consequences) return true; return false; };
  const between = order.slice(order.indexOf(consequences) + 1, submitIndex)
    .filter(node => typeof node.getAttribute === 'function' && !inside(node));
  assert.deepEqual(between.map(node => node.id), ['post-publish-blocker', 'post-publish-reason', 'post-compose-actions']);
  assert.match(textOf(id('post-publish-reason')), /required post content/);
  assert.deepEqual(id('post-compose-actions').childElements.map(node => node.id), ['post-submit', 'post-compose-cancel']);
  assert.deepEqual(form.childElements.map(node => node.id), ['post-compose-body', 'post-compose-actions']);
  const warnings = [
    ['post-author-hint', /Display names are not verified/],
    ['post-storage-scope', /Anyone can read a published post/],
    ['post-consequence', /cannot be edited or deleted/],
    ['post-consequence', /Do not include customer or production data/],
  ];
  for (const [name, text] of warnings) {
    const node = id(name);
    assert.match(textOf(node), text);
    assert.ok(order.indexOf(node) < submitIndex);
    for (let ancestor = node; ancestor && ancestor !== form; ancestor = ancestor.parentElement) {
      assert.equal(ancestor.hidden, false);
      assert.notEqual(ancestor.tagName, 'DETAILS', 'essential warnings must not be collapsed');
    }
  }
  assert.ok(order.indexOf(id('post-author-hint')) < order.indexOf(id('post-storage-scope')));
  assert.ok(order.indexOf(id('post-storage-scope')) < order.indexOf(id('post-consequence')));
  for (const name of ['post-body', 'post-image', 'post-image-alt', 'post-author']) {
    assert.ok(form.querySelectorAll('label').some(label => label.getAttribute('for') === name));
    for (const description of id(name).getAttribute('aria-describedby').split(/\s+/)) {
      assert.ok(id(description), `${name} has a missing description: ${description}`);
    }
  }
  assert.equal(id('post-body').hasAttribute('required'), true);
  assert.ok(id('post-submit').getAttribute('aria-describedby').split(' ').includes('post-consequence'));
  const stops = tabSequence(page.document).filter(node => order.includes(node));
  assert.ok(stops.indexOf(id('post-body')) < stops.indexOf(id('post-author')));
  assert.ok(stops.indexOf(id('post-author')) < stops.indexOf(id('post-submit')));
  assert.equal(form.querySelectorAll('details').length, 0, 'all policy remains visible without disclosure controls');
});

// The warning reads as a checklist a publisher can scan top to bottom (#3330):
// the heading, where the post goes and who reads it, that it is final, the one
// route to removal, the one instruction, and then the press it all qualifies.
test('the pre-publish warning reads in order and ends at Publish post', async t => {
  const page = await loadPage(new URL('../src/social.html', import.meta.url), {});
  t.after(() => page.restore());
  mountSocialFeed(page.document, { posts: [], state: 'ready', storage: page.storage });
  const id = name => page.document.querySelector(`#${name}`);
  id('post-compose-open').click();
  const text = textOf(id('post-form'));
  const steps = [
    'Before you publish',
    'Publishing stores this post on the Wawalu team’s server. Anyone can read a published post, on any device or browser.',
    'cannot be edited or deleted by the person who published it.',
    'select Report post on it and choose “Mistaken or posted in error”.',
    'Do not include customer or production data.',
    'Publish post',
  ];
  let from = 0;
  for (const step of steps) {
    const at = text.indexOf(step, from);
    assert.ok(at >= 0, `the warning lost or reordered: ${step}`);
    from = at + step.length;
  }
  assert.doesNotMatch(textOf(id('post-storage-scope')), /in this browser/);
});


test('publish guidance tracks missing content and description without removing keyboard actions', async t => {
  const page = await loadPage(new URL('../src/social.html', import.meta.url), {});
  t.after(() => page.restore());
  const feed = mountSocialFeed(page.document, { posts: [], state: 'ready', storage: page.storage });
  const id = name => page.document.querySelector(`#${name}`);
  const type = (name, value) => {
    id(name).value = value;
    id(name).dispatchEvent(new DomEvent('input', { bubbles: true }));
  };
  id('post-compose-open').click();
  const reason = id('post-publish-reason');
  assert.match(textOf(reason), /required post content/);
  type('post-body', '   ');
  assert.equal(reason.hidden, false);
  feed.description.setAttached(true);
  assert.match(textOf(reason), /required post content.*required image description/);
  type('post-body', 'P'.repeat(280));
  assert.doesNotMatch(textOf(reason), /required post content/);
  assert.match(textOf(reason), /required image description/);
  type('post-image-alt', 'D'.repeat(200));
  type('post-author', 'N'.repeat(60));
  assert.equal(reason.hidden, true);
  assert.equal(id('post-submit').disabled, false);
  assert.deepEqual(composerFocusables(id('post-compose-panel')).slice(-2).map(node => node.id),
    ['post-submit', 'post-compose-cancel']);
  type('post-body', '');
  assert.match(textOf(reason), /required post content/);
  feed.description.setAttached(false);
  assert.match(textOf(reason), /required post content/);
  assert.doesNotMatch(textOf(reason), /required image description/);
});
