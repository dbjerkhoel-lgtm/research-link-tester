import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {presentResult} from '../lib/presentation.mjs';

// A small DOM stand-in checks language and response contracts without a DOM library.
class Node {
  constructor(tagName, text = '') {
    this.tagName = tagName;
    this.children = [];
    this.textContent = text;
    this.className = '';
    this.listeners = {};
    this.hidden = false;
    this.value = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.textContent = ''; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute() {}
  removeAttribute() {}
  focus() { this.focused = true; }
  select() { this.selected = true; }
  setSelectionRange() { this.selected = true; }
}

const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const descend = node => [node, ...node.children.flatMap(descend)];
const text = node => node.textContent + node.children.map(text).join('');

function harness(fetch = async () => { throw new Error('No test response configured'); }) {
  const nodes = new Map();
  const document = {
    querySelector: selector => {
      if (!nodes.has(selector)) nodes.set(selector, new Node('div'));
      return nodes.get(selector);
    },
    createElement: tagName => new Node(tagName),
    createTextNode: value => new Node('#text', value)
  };
  let copied;
  const navigator = {clipboard: {writeText: async value => { copied = value; }}};
  const context = vm.createContext({document, fetch, navigator, setTimeout, clearTimeout, AbortController});
  vm.runInContext(source, context);
  return {
    node: selector => document.querySelector(selector),
    viewCard: vm.runInContext('viewCard', context),
    showResults: vm.runInContext('showResults', context),
    valid: vm.runInContext('validReportResponse', context),
    copied: () => copied
  };
}

function view(name, overrides = {}) {
  return {
    name, viewport: {width: name === 'phone' ? 390 : 1440, height: 844},
    state: 'complete', reviewRequired: false, screenshot: null,
    finalUrl: 'https://example.com/', status: 200, title: 'Example',
    renderedAt: '2026-11-28T16:00:00.000Z', text: 'Words a customer can see.',
    issues: [], diagnostics: ['RAW_CONSOLE_DETAIL'], limitations: ['RAW_DOM_LIMIT'],
    error: 'RAW_BROWSER_ERROR', ...overrides
  };
}

function presentationView(name, overrides = {}) {
  return {
    name, loadSummary: 'Loads fine', verdict: 'Looks clean',
    reason: 'The page opened and nothing stood out in the check.', notices: [],
    humanChecks: [{kind: 'Business name', message: 'Check that this is the business you meant to visit.', evidence: 'Example'}],
    checkedAt: '2026-11-28T16:00:00.000Z', ...overrides
  };
}

function result() {
  const reason = 'Both views opened and nothing stood out in the check.';
  return {
    inputUrl: 'https://example.com/', startedAt: '2026-11-28T15:59:00.000Z', completedAt: '2026-11-28T16:00:00.000Z',
    browser: 'RAW_BROWSER_VERSION', verdict: 'Looks clean', reason, flags: [{kind: 'RAW_FLAG', message: 'RAW_REDIRECT_DETAIL'}],
    views: [view('desktop'), view('phone')], report: 'Looks clean\nWords a customer can see.\n\nDetails for a developer\nRAW_CONSOLE_DETAIL',
    presentation: {
      verdict: 'Looks clean', reason, flags: [], views: [presentationView('desktop'), presentationView('phone')],
      developerDetails: 'RAW_CONSOLE_DETAIL\nRAW_DOM_LIMIT\nRAW_BROWSER_ERROR\nRAW_BROWSER_VERSION\nRAW_REDIRECT_DETAIL'
    }
  };
}

test('both panels have matching plain sections, exact verdicts, and reasons immediately below them', () => {
  const app = harness();
  for (const name of ['desktop', 'phone']) {
    const presentation = presentationView(name);
    const card = app.viewCard(view(name), presentation);
    const labels = descend(card).filter(node => node.tagName === 'h4' || node.tagName === 'summary').map(text);
    assert.deepEqual(labels, ['What a customer may notice', 'What needs a human look', 'Words on the page']);
    const body = descend(card).find(node => node.className === 'view-body');
    assert.equal(body.children[0].textContent, 'Looks clean');
    assert.equal(body.children[1].textContent, presentation.reason);
    assert.match(text(card), /Page loadingLoads fine/);
    assert.match(text(card), /Address opened/);
    assert.match(text(card), /Checked at/);
    assert.doesNotMatch(text(card), /RAW_|HTTP|CSS px|Browser diagnostics|Rendered at/);
  }
});

test('raw error and review fields cannot override a plain view decision', () => {
  const app = harness();
  const plain = presentationView('phone', {
    verdict: 'Needs a human look', reason: 'Part of the page did not load.', loadSummary: 'Part of the page did not load',
    notices: [{kind: 'Missing page content', message: 'The page still says it is loading.', evidence: 'Loading…'}]
  });
  const card = app.viewCard(view('phone', {state: 'incomplete', reviewRequired: true}), plain);
  assert.match(text(card), /Needs a human look/);
  assert.match(text(card), /Part of the page did not load\./);
  assert.match(text(card), /Loading…/);
  assert.doesNotMatch(text(card), /Looks clean|RAW_|incomplete|render|diagnostic/i);
});

test('exact evidence is preserved as text without interpreting page markup', () => {
  const app = harness();
  const evidence = '<img src=x onerror="steal()"> Coming soon';
  const card = app.viewCard(view('desktop'), presentationView('desktop', {
    notices: [{kind: 'Coming soon', message: 'The page says more is on the way.', evidence}]
  }));
  const quote = descend(card).find(node => node.tagName === 'blockquote');
  assert.equal(quote.textContent, evidence);
  assert.equal(quote.children.length, 0);
  assert.equal(descend(card).filter(node => node.tagName === 'img').length, 0);
});

test('only complete plain presentation contracts with two matching views are accepted', () => {
  const app = harness();
  assert.equal(app.valid(result()), true);
  const invalid = [
    data => { delete data.presentation; },
    data => { delete data.reason; },
    data => { data.verdict = 'looks clean — automated checks passed'; },
    data => { data.presentation.verdict = 'Needs a human look'; },
    data => { data.presentation.reason = 'A different reason'; },
    data => { data.presentation.views[1].name = 'desktop'; },
    data => { data.views[1].name = 'desktop'; },
    data => { data.presentation.views[0].verdict = 'complete'; },
    data => { data.presentation.views[0].verdict = 'Needs a human look'; },
    data => { data.presentation.views[0].notices = [null]; },
    data => { data.presentation.views[0].humanChecks = ['RAW_DOM_WARNING']; },
    data => { data.presentation.views[0].checkedAt = 'RAW_ERROR'; },
    data => { delete data.presentation.developerDetails; },
    data => { data.views[0].screenshot = 'javascript:alert(1)'; }
  ];
  for (const change of invalid) {
    const data = result(); change(data);
    assert.equal(app.valid(data), false, String(change));
  }
});

test('a genuine failure remains a valid plain report even with no title, response, or screenshot', () => {
  const data = result();
  data.verdict = data.presentation.verdict = 'Needs a human look';
  data.reason = data.presentation.reason = 'The page could not be opened.';
  for (const item of data.views) Object.assign(item, {state: 'failed', title: null, status: null, finalUrl: null, renderedAt: null, screenshot: null, text: '', reviewRequired: true});
  for (const item of data.presentation.views) Object.assign(item, {verdict: 'Needs a human look', reason: 'The page could not be opened.', loadSummary: 'Did not open', checkedAt: null});
  assert.equal(harness().valid(data), true);
});

test('the backend presentation module meets the frontend contract', () => {
  const data = result();
  data.presentation = presentResult(data);
  data.verdict = data.presentation.verdict;
  data.reason = data.presentation.reason;
  assert.equal(harness().valid(data), true);
});

test('the dedicated developer panel starts closed after the full copyable report', () => {
  const app = harness();
  app.node('#developer-details').open = true;
  const data = result();
  app.showResults(data);
  assert.equal(app.node('#verdict').textContent, 'Looks clean');
  assert.equal(app.node('#overall-reason').textContent, data.reason);
  assert.equal(app.node('#report').value, data.report);
  assert.equal(app.node('#developer-details').open, false);
  assert.equal(app.node('#developer-details-text').textContent, data.presentation.developerDetails);
  assert.doesNotMatch(text(app.node('#views')), /RAW_/);
  assert.doesNotMatch(text(app.node('#flags')), /RAW_/);
  assert.doesNotMatch(app.node('#run-meta').textContent, /RAW_/);
  assert.equal((html.match(/<summary>Details for a developer<\/summary>/g) || []).length, 1);
  assert.ok(html.indexOf('id="developer-details"') > html.indexOf('id="copy-status"'));
  assert.doesNotMatch(html, /<details[^>]*id="developer-details"[^>]*\sopen(?:\s|>)/);
});

test('request failures use plain wording and never echo server error details', async () => {
  const app = harness(async () => ({ok: false, status: 500, json: async () => ({error: 'RAW_HTTP_500_BROWSER_ERROR'})}));
  app.node('#url').value = 'https://example.com/';
  await app.node('#test-form').listeners.submit({preventDefault() {}});
  assert.equal(app.node('#error').textContent, 'The check could not finish. Please try again.');
  assert.equal(app.node('#error').hidden, false);
  assert.equal(app.node('#results').hidden, true);
  assert.equal(app.node('#test-button').disabled, false);
});

test('missing plain presentation cannot fall back to technical output, and valid reports copy unchanged', async () => {
  const invalid = result(); delete invalid.presentation;
  const rejected = harness(async () => ({ok: true, status: 200, json: async () => invalid}));
  rejected.node('#url').value = 'https://example.com/';
  await rejected.node('#test-form').listeners.submit({preventDefault() {}});
  assert.equal(rejected.node('#results').hidden, true);
  assert.equal(rejected.node('#error').textContent, 'The check did not return both views. Please try again.');

  const data = result();
  const accepted = harness(async () => ({ok: true, status: 200, json: async () => data}));
  accepted.node('#url').value = 'https://example.com/';
  await accepted.node('#test-form').listeners.submit({preventDefault() {}});
  assert.equal(accepted.node('#results').hidden, false);
  await accepted.node('#copy-button').listeners.click();
  assert.equal(accepted.copied(), data.report);
});
