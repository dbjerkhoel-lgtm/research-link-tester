import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeView, buildReport} from '../lib/analyze.mjs';
import {presentResult} from '../lib/presentation.mjs';

const timestamp = '2026-11-28T18:00:00.000Z';
const now = new Date(timestamp);
const jargon = /\b(?:console|render(?:ed|ing|s)?|DOM|redirect(?:ed|ing|s)?|status code|HTTP)\b/i;
// Representative visible preview banner, including its separator.
const previewBanner = 'CLIENT PREVIEW Example collection · Please do not send payment';

function checkedView(text, name = 'desktop') {
  return analyzeView({
    name, viewport: name === 'phone' ? {width:390,height:844} : {width:1440,height:1000},
    state:'complete', status:200, attemptedAt:timestamp, renderedAt:timestamp,
    finalUrl:'https://example.com/', title:'Business page', text,
    screenshot:'data:image/png;base64,cGl4ZWxz', issues:[], diagnostics:[],
    blockingDiagnostics:[], limitations:[], reviewRequired:false,
    stats:{images:0,brokenImages:0,canvas:0}
  }, now);
}

function checkedResult(text) {
  const result = {
    inputUrl:'https://example.com/', startedAt:timestamp, completedAt:timestamp,
    browser:'159.0.8154.6', flags:[],
    views:['desktop','phone'].map(name => checkedView(text, name))
  };
  result.presentation = presentResult(result);
  result.verdict = result.presentation.verdict;
  result.reason = result.presentation.reason;
  return result;
}

const selfLabels = text => checkedView(text).issues.filter(issue => issue.kind === 'Page self-label');

test('a preview banner is a self-label with its exact visible evidence', () => {
  const text = `${previewBanner}\nACME\nChoose your collection.`;
  const issues = selfLabels(text);
  assert.ok(issues.length > 0);
  assert.ok(issues.some(issue => issue.evidence === previewBanner));
  assert.ok(issues.every(issue => text.includes(issue.evidence)));
});

test('standalone badges and explicit page labels are recognized case-insensitively', async t => {
  for (const label of [
    'EXAMPLE', 'PREVIEW', 'SAMPLE', 'DEMO', 'PLACEHOLDER', 'TEMPLATE',
    'ClIeNt PrEvIeW', 'This is a demo site', 'Sample page', 'Template website',
    'This page is a placeholder', 'Example collection', 'This is an EXAMPLE page.'
  ]) {
    await t.test(label, () => {
      const issues = selfLabels(label);
      assert.ok(issues.some(issue => issue.evidence === label), `Missing exact label: ${label}`);
    });
  }
});

test('the visible do-not-send-payment instruction is a self-label warning', () => {
  for (const line of ['Do not send payment.', 'Please do not send payment', 'DO NOT SEND PAYMENT.']) {
    assert.ok(selfLabels(line).some(issue => issue.evidence === line), line);
  }
});

test('incidental product actions and ordinary business descriptions are not page self-labels', () => {
  for (const line of [
    'Preview your order',
    'Order a sample',
    'We offer template design services',
    'See an example of our work',
    'Previewer Tools works with Sampleton Studio.',
    'We create demonstrations for local businesses.',
    'Acme Consulting\nPractical advice for growing businesses.\nContact our team.',
    'Acme Custom Co.\nPersonalized gifts and custom designs for every occasion.\nShop the collection.'
  ]) {
    assert.deepEqual(selfLabels(line), [], line);
  }
});

test('a complete page with only a self-label still needs a human look in both views and the copied report', () => {
  const result = checkedResult(previewBanner);
  assert.ok(result.views.every(view => view.state === 'complete' && view.status === 200));
  assert.ok(result.views.every(view => view.issues.length > 0 && view.issues.every(issue => issue.kind === 'Page self-label')));
  assert.equal(result.verdict, 'Needs a human look');
  for (const view of result.presentation.views) {
    assert.equal(view.verdict, 'Needs a human look');
    const notice = view.notices.find(item => item.evidence === previewBanner);
    assert.ok(notice);
    assert.doesNotMatch(`${notice.kind}\n${notice.message}`, jargon);
  }
  const report = buildReport(result);
  assert.match(report, /Needs a human look/);
  assert.ok(report.includes(`Exact visible text: “${previewBanner}”`));
  assert.ok(report.includes(result.views[0].text));
});

test('a healthy business page remains eligible for a clean verdict', () => {
  const result = checkedResult('Acme Custom Co.\nPersonalized gifts and custom designs.\nContact us to discuss your order.');
  assert.ok(result.views.every(view => view.issues.length === 0));
  assert.equal(result.verdict, 'Looks clean');
});
