import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeView, buildReport, domainFlag} from '../lib/analyze.mjs';

const now = new Date('2026-11-28T16:00:00.000Z');
const analyze = text => analyzeView({text}, now).issues;

test('placeholder and unfinished-page findings quote the exact visible line', () => {
  const placeholder = 'Our services: Lorem ipsum dolor sit amet.';
  const unfinished = 'Our new website is coming soon — visit our shop today.';
  const findings = analyze(`${placeholder}\n${unfinished}`);
  assert.equal(findings.length, 2);
  assert.deepEqual(findings.map(issue => issue.evidence), [placeholder, unfinished]);
  assert.deepEqual(findings.map(issue => issue.kind), ['Placeholder text', 'Coming soon']);
  assert.match(findings[1].message, /needs a human look/);
});

test('explicit parking and sale language is flagged with visible evidence', () => {
  for (const text of ['This domain is parked.', 'Buy this domain', 'This domain may be for sale']) {
    const findings = analyze(text);
    const issue = findings.find(item => item.kind === 'Parked or for-sale domain');
    assert.ok(issue, text);
    assert.equal(issue.evidence, text);
  }
  assert.deepEqual(analyze('Our store has a summer sale. Buy this product today.'), []);
});

test('visible HTTP error content is quoted independently of the HTTP status', () => {
  const text = '404 Not Found — this page has moved.';
  assert.equal(analyze(text).find(item => item.kind === 'Visible error')?.evidence, text);
});

test('an explicit past event advertised as upcoming needs a human look', () => {
  const text = 'Upcoming workshop: June 4, 2026. Register now.';
  const issue = analyze(text).find(item => item.kind === 'Potential stale date');
  assert.ok(issue);
  assert.equal(issue.evidence, text);
  assert.match(issue.message, /needs a human look/);
});

test('past-year current language is flagged; upcoming future dates are clean', () => {
  const stale = 'Now booking our 2024 conference.';
  assert.equal(analyze(stale).find(item => item.kind === 'Potential stale date')?.evidence, stale);
  assert.deepEqual(analyze('Upcoming workshop: December 12, 2026. Register now.'), []);
});

test('old copyright and clearly historical dates do not imply a stale live page', () => {
  assert.deepEqual(analyze('© 2020 Acme Ltd.\nFounded in 2014.\nOur 2023 annual report is available in the archive.'), []);
});

test('blank renders are marked uncertain without fabricating an evidence quote', () => {
  const issues = analyze(' \n\t');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'Blank or non-text render');
  assert.match(issues[0].message, /needs a human look/);
  assert.equal(Object.hasOwn(issues[0], 'evidence'), false);
});

test('domain comparison uses registrable domains, including multi-part suffixes', () => {
  assert.equal(domainFlag('https://www.acme.co.uk/start', 'https://shop.acme.co.uk/end'), null);
  assert.equal(domainFlag('https://ACME.com', 'http://www.acme.com/contact'), null);
  const change = domainFlag('https://acme.co.uk/start', 'https://other.co.uk/end');
  assert.equal(change?.kind, 'Different domain');
  assert.match(change.message, /acme\.co\.uk/);
  assert.match(change.message, /other\.co\.uk/);
  assert.equal(change.evidence, 'https://other.co.uk/end');
  assert.ok(domainFlag('https://acme.com', 'https://acme.com.evil.org'));
});

test('separate businesses on private suffixes are separate domains', () => {
  assert.ok(domainFlag('https://acme.github.io', 'https://other.github.io'));
  assert.equal(domainFlag('not a URL', 'https://example.com'), null);
});

test('clean report names clean checks, timestamps, visible text, and screenshot limits', () => {
  const result = {
    inputUrl: 'https://example.com/', startedAt: now.toISOString(), completedAt: now.toISOString(),
    browser: '159.0.0.0', verdict: 'looks clean', flags: [],
    views: [{name: 'desktop', viewport: {width: 1440, height: 900}, state: 'complete', renderedAt: now.toISOString(),
      finalUrl: 'https://example.com/', status: 200, title: 'Example', text: 'A working business page.',
      screenshot: 'data:image/png;base64,cGl4ZWxz', issues: [], diagnostics: [], limitations: ['Business identity needs a human look.']}]
  };
  const report = buildReport(result);
  assert.match(report, /Looks clean/);
  assert.ok(report.includes(now.toISOString()));
  assert.match(report, /A working business page\./);
  assert.match(report, /screenshot/i);
  assert.match(report, /No raw HTML|no text-only|text-fetch fallback/i);
  assert.doesNotMatch(report, /cGl4ZWxz/);
});

test('incomplete report never declares a clean render or hides its failure', () => {
  const result = {
    inputUrl: 'https://example.com/', startedAt: now.toISOString(), completedAt: now.toISOString(),
    browser: '159.0.0.0', verdict: 'needs a human look', flags: [],
    views: [{name: 'phone', viewport: {width: 390, height: 844}, state: 'incomplete', renderedAt: now.toISOString(),
      finalUrl: 'https://example.com/', status: 200, title: 'Loading', text: 'Loading…',
      screenshot: null, issues: [], diagnostics: ['networkidle timed out'], limitations: [], error: 'Page never reached networkidle'}]
  };
  const report = buildReport(result);
  assert.match(report, /Needs a human look/);
  assert.ok(report.includes('Page never reached networkidle'));
  assert.match(report, /incomplete|did not finish|part.*load|not.*finish/i);
  assert.doesNotMatch(report.split(/details for a developer/i)[0], /Looks clean/);
});
