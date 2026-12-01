'use strict';

const form = document.querySelector('#test-form');
const input = document.querySelector('#url');
const testButton = document.querySelector('#test-button');
const results = document.querySelector('#results');
const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const error = document.querySelector('#error');
const report = document.querySelector('#report');
const copyButton = document.querySelector('#copy-button');
const copyStatus = document.querySelector('#copy-status');

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined && value !== null) node.textContent = String(value);
  return node;
}

function dateLabel(value) {
  if (!value) return 'Not available';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' });
}

function validReportResponse(data) {
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const nullableString = value => value === null || typeof value === 'string';
  const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
  const findings = value => Array.isArray(value) && value.every(item => record(item)
    && typeof item.kind === 'string' && typeof item.message === 'string'
    && (item.evidence === undefined || typeof item.evidence === 'string'));
  const verdict = value => ['Looks clean', 'Needs a human look'].includes(value);
  const nonemptyString = value => typeof value === 'string' && value.trim().length > 0;
  const presentationViewIsValid = view => record(view)
    && ['desktop', 'phone'].includes(view.name)
    && nonemptyString(view.loadSummary) && verdict(view.verdict) && nonemptyString(view.reason)
    && findings(view.notices) && findings(view.humanChecks)
    && (view.checkedAt === null || (typeof view.checkedAt === 'string' && Number.isFinite(Date.parse(view.checkedAt))));
  const viewIsValid = view => record(view)
    && ['desktop', 'phone'].includes(view.name)
    && record(view.viewport)
    && ['width', 'height'].every(key => Number.isFinite(view.viewport[key]) && view.viewport[key] > 0)
    && ['complete', 'incomplete', 'failed'].includes(view.state)
    && typeof view.text === 'string'
    && nullableString(view.title) && nullableString(view.finalUrl) && nullableString(view.renderedAt)
    && (view.status === null || (Number.isInteger(view.status) && view.status >= 100 && view.status <= 999))
    && (view.screenshot === null || (typeof view.screenshot === 'string'
      && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(view.screenshot)))
    && findings(view.issues) && strings(view.diagnostics) && strings(view.limitations)
    && (view.error === undefined || typeof view.error === 'string')
    && (view.reviewRequired === undefined || typeof view.reviewRequired === 'boolean');
  return record(data)
    && ['inputUrl', 'startedAt', 'completedAt', 'browser', 'report'].every(key => typeof data[key] === 'string')
    && nonemptyString(data.report) && verdict(data.verdict) && nonemptyString(data.reason)
    && findings(data.flags)
    && Array.isArray(data.views) && data.views.length === 2
    && data.views.every(viewIsValid)
    && new Set(data.views.map(view => view.name)).size === 2
    && record(data.presentation)
    && verdict(data.presentation.verdict) && data.presentation.verdict === data.verdict
    && nonemptyString(data.presentation.reason) && data.presentation.reason === data.reason
    && findings(data.presentation.flags)
    && typeof data.presentation.developerDetails === 'string'
    && Array.isArray(data.presentation.views) && data.presentation.views.length === 2
    && data.presentation.views.every(presentationViewIsValid)
    && new Set(data.presentation.views.map(view => view.name)).size === 2
    && (data.presentation.verdict !== 'Looks clean' || data.presentation.views.every(view => view.verdict === 'Looks clean'));
}

function findingList(items) {
  const list = element('ul', 'finding-list');
  for (const item of items) {
    const li = element('li');
    if (typeof item === 'string') {
      li.textContent = item;
    } else {
      if (item.kind) li.append(element('span', 'finding-title', `${item.kind}: `));
      li.append(document.createTextNode(item.message || 'Needs a human look.'));
      if (item.evidence) li.append(element('blockquote', '', item.evidence));
    }
    list.append(li);
  }
  return list;
}

function textDetails(title, content) {
  const details = element('details');
  details.append(element('summary', '', title));
  details.append(element('pre', 'visible-text', content || 'No words were available to read.'));
  return details;
}

function viewCard(view, presentation) {
  const name = view.name === 'phone' ? 'Phone' : 'Desktop';
  const card = element('article', `view-card ${view.name === 'phone' ? 'phone' : 'desktop'}`);
  const heading = element('div', 'view-heading');
  const title = element('h3', '', name);
  heading.append(title, element('span', `view-state ${presentation.verdict === 'Looks clean' ? 'complete' : 'incomplete'}`, presentation.loadSummary));
  card.append(heading);

  if (typeof view.screenshot === 'string' && view.screenshot.startsWith('data:image/png;base64,')) {
    const figure = element('figure', 'screenshot-frame');
    const img = element('img');
    img.src = view.screenshot;
    img.alt = `${name} screenshot of the page`;
    img.loading = 'lazy';
    figure.append(img, element('figcaption', '', `${name} screenshot · scroll to see more`));
    card.append(figure);
  } else {
    card.append(element('div', 'no-screenshot', 'No screenshot was available.'));
  }

  const body = element('div', 'view-body');
  body.append(element('span', `badge ${presentation.verdict === 'Looks clean' ? 'clean' : 'attention'}`, presentation.verdict));
  body.append(element('p', 'view-reason', presentation.reason));
  const metadata = element('dl', 'metadata');
  const entries = [
    ['Address opened', view.finalUrl || 'The page did not open.'],
    ['Page loading', presentation.loadSummary],
    ['Page title', view.title || '(No page title)'],
    ['Checked at', dateLabel(presentation.checkedAt)]
  ];
  for (const [label, value] of entries) metadata.append(element('dt', '', label), element('dd', '', value));
  body.append(metadata);
  body.append(element('h4', '', 'What a customer may notice'));
  body.append(presentation.notices.length ? findingList(presentation.notices) : element('p', 'empty-note', 'Nothing was noted in this check.'));
  body.append(element('h4', '', 'What needs a human look'));
  body.append(presentation.humanChecks.length ? findingList(presentation.humanChecks) : element('p', 'empty-note', 'No extra checks were listed.'));
  body.append(textDetails('Words on the page', view.text));
  card.append(body);
  return card;
}

function showResults(data) {
  const verdict = document.querySelector('#verdict');
  verdict.textContent = data.presentation.verdict;
  const tone = data.presentation.verdict === 'Looks clean' ? 'clean' : 'attention';
  verdict.className = `badge ${tone}`;
  document.querySelector('#overall-reason').textContent = data.presentation.reason;
  document.querySelector('#run-meta').textContent = `Checked ${dateLabel(data.completedAt)}`;

  const flags = document.querySelector('#flags');
  flags.replaceChildren();
  if (data.presentation.flags.length) {
    flags.append(element('h3', '', 'About this link'), findingList(data.presentation.flags));
    flags.hidden = false;
  } else {
    flags.hidden = true;
  }
  const views = document.querySelector('#views');
  views.replaceChildren();
  for (const view of data.views) views.append(viewCard(view, data.presentation.views.find(item => item.name === view.name)));
  report.value = data.report;
  document.querySelector('#developer-details-text').textContent = data.presentation.developerDetails;
  document.querySelector('#developer-details').open = false;
  copyStatus.textContent = '';
  copyButton.textContent = 'Copy report';
  results.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = input.value.trim();
  if (!url) { input.focus(); return; }
  error.hidden = true;
  error.textContent = '';
  results.hidden = true;
  testButton.disabled = true;
  input.disabled = true;
  testButton.textContent = 'Testing…';
  form.setAttribute('aria-busy', 'true');
  progress.hidden = false;
  status.textContent = 'Checking the page in desktop and phone views.';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 150000);
  try {
    const response = await fetch('/api/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: controller.signal,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(response.status === 429 || response.status === 503 ? 'tester_busy' : response.status === 400 ? 'check_address' : 'check_failed');
    if (!validReportResponse(data)) throw new Error('incomplete_result');
    showResults(data);
    status.textContent = 'The check is finished. Your results and copyable report are below.';
  } catch (cause) {
    const messages = {
      tester_busy: 'The tester is busy. Please wait a moment and try again.',
      check_address: 'That link could not be checked. Enter one complete website address and try again.',
      check_failed: 'The check could not finish. Please try again.',
      incomplete_result: 'The check did not return both views. Please try again.'
    };
    error.textContent = cause?.name === 'AbortError'
      ? 'The check took too long, so no finished result is available. Please try again.'
      : messages[cause?.message] || 'The tester could not be reached. Please check your connection and try again.';
    error.hidden = false;
    status.textContent = 'The test could not finish.';
  } finally {
    clearTimeout(timeout);
    progress.hidden = true;
    input.disabled = false;
    testButton.disabled = false;
    testButton.textContent = 'Test link';
    form.removeAttribute('aria-busy');
  }
});

copyButton.addEventListener('click', async () => {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(report.value);
    copyStatus.textContent = 'Report copied. Paste it into your research chat.';
    copyButton.textContent = 'Copied';
  } catch {
    report.focus();
    report.select();
    report.setSelectionRange(0, report.value.length);
    copyStatus.textContent = 'Report selected. Press Ctrl+C (or Command+C) to copy.';
  }
});
