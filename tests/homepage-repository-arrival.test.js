import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bindRepositoryProofArrival, bootReleases } from '../src/releases-bootstrap.js';
import { loadPage, pressEnter, pressTab, tabSequence, textOf } from './support/browser.js';

const file = (name) => new URL(`../src/${name}`, import.meta.url);
async function open(t, hash = '#repository-proof') {
  const page = await loadPage(file('releases.html'), { location: { hash } });
  t.after(() => page.restore());
  return page;
}

test('Home offers public development provenance beside the explicitly labelled example', async (t) => {
  const page = await loadPage(file('index.html'));
  t.after(() => page.restore());
  const doc = page.document;
  const link = doc.getElementById('hero-repository-proof');
  const actions = doc.getElementById('top').querySelector('.hero-actions').querySelectorAll('a');
  assert.equal(actions[2], link);
  assert.match(textOf(actions[1]), /complete example release/);
  assert.equal(actions[1].getAttribute('href'), '/release.html?id=demo-r-1-3-0&example=1');
  assert.equal(link.tagName, 'A');
  assert.equal(textOf(link), 'Explore Shiplog’s own public development record →');
  assert.equal(link.getAttribute('href'), '/releases.html#repository-proof');
  assert.equal(link.getAttribute('aria-label'), null);
  assert.match(textOf(doc.getElementById(link.getAttribute('aria-describedby'))), /product-provenance evidence from its own development/);
  assert.ok(tabSequence(doc).includes(link));
  actions[1].focus();
  assert.equal(pressTab(doc), link);
  pressEnter(doc);
  assert.deepEqual(doc.navigations, ['/releases.html#repository-proof']);
  for (let node = link; node; node = node.parentNode) {
    assert.equal(node.hidden, false);
    assert.notEqual(node.tagName, 'DETAILS');
  }
});

test('the authored fragment target supports native arrival without scripts', async (t) => {
  const { document: doc } = await open(t);
  const section = doc.getElementById('repository-proof');
  assert.equal(section.getAttribute('tabindex'), '-1');
  assert.equal(section.getAttribute('aria-labelledby'), 'repository-proof-title');
  assert.equal(section.hidden, false);
  assert.equal(section.closest('details'), null);
  section.focus();
  assert.equal(doc.activeElement, section);
  assert.equal(tabSequence(doc).includes(section), false);
});

for (const hash of ['#repository-proof', '#repository-proof-title']) {
  test(`direct arrival ${hash} focuses the real heading before loading and keeps focus after failure`, async (t) => {
    const { document: doc } = await open(t, hash);
    const heading = doc.getElementById('repository-proof-title');
    await bootReleases(doc, async () => {
      assert.equal(doc.activeElement, heading);
      throw new Error('offline');
    });
    assert.equal(doc.activeElement, heading);
    assert.equal(heading.getAttribute('tabindex'), '-1');
    assert.equal(tabSequence(doc).includes(heading), false);
    assert.equal(heading.closest('section').id, 'repository-proof');
    assert.match(textOf(doc.getElementById('shiplog-proof')), /These example records are invented/);
    const source = doc.getElementById('repository-proof-record').querySelector('a');
    assert.equal(pressTab(doc), source);
  });
}

for (const hash of ['', '#shiplog-proof', '#repository-proof-bogus', '#%invalid']) {
  test(`client fragment navigation preserves unrelated focus (${hash}) and supports repeat arrivals`, async (t) => {
    const { document: doc } = await open(t, hash);
    const control = doc.querySelector('a');
    control.focus();
    bindRepositoryProofArrival(doc);
    bindRepositoryProofArrival(doc);
    assert.equal(window.listeners.hashchange.length, 1);
    assert.equal(doc.activeElement, control);
    for (let i = 0; i < 2; i++) {
      window.location.hash = '#repository-proof';
      window.dispatchEvent({ type: 'hashchange' });
      assert.equal(doc.activeElement.id, 'repository-proof-title');
      control.focus();
      window.location.hash = '#shiplog-proof';
      window.dispatchEvent({ type: 'hashchange' });
      assert.equal(doc.activeElement, control);
    }
  });
}

for (const missing of [ ['repository-proof-title'], ['repository-proof'], ['repository-proof', 'main-content'] ]) {
  test(`missing destination safely falls back (${missing.join(', ')})`, async (t) => {
    const { document: doc } = await open(t);
    for (const id of missing) doc.getElementById(id).remove();
    assert.doesNotThrow(() => bindRepositoryProofArrival(doc));
    if (!missing.includes('main-content')) {
      assert.equal(doc.activeElement.id, missing.includes('repository-proof') ? 'main-content' : 'repository-proof');
      assert.equal(doc.activeElement.getAttribute('tabindex'), '-1');
    }
  });
}

test('completion does not pull focus back from a visitor reading the proof sources', async (t) => {
  const { document: doc } = await open(t);
  const source = doc.getElementById('repository-proof-record').querySelector('a');
  await bootReleases(doc, async () => { source.focus(); });
  assert.equal(doc.activeElement, source);
});

test('proof action wraps with mobile actions, retains touch size and visible focus', async () => {
  const shared = await readFile(file('styles.css'), 'utf8');
  const landing = await readFile(file('landing-decision.css'), 'utf8');
  const releases = await readFile(file('releases-proof.css'), 'utf8');
  assert.match(shared, /\.hero-actions \{[^}]*flex-wrap:wrap/);
  assert.match(shared, /\.hero-actions\{[^}]*flex-direction:column/);
  assert.match(shared, /a:focus-visible \{ outline:3px solid var\(--focus-ring\)/);
  assert.match(landing, /#hero-repository-proof \{[^}]*min-height:44px;[^}]*max-width:100%;[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/);
  assert.match(releases, /#repository-proof-title:focus \{ outline:3px solid var\(--focus-ring\)/);
  assert.match(releases, /#repository-proof:focus \{ outline:3px solid var\(--focus-ring\)/);
  assert.match(releases, /#repository-proof, #repository-proof-title \{ scroll-margin-top:24px/);
});
