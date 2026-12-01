import {getDomain} from 'tldts';
import {presentResult, evidenceIsAddress} from './presentation.mjs';

const domain = url => { try { const h = new URL(url).hostname; return getDomain(h, {allowPrivateDomains: true}) || h; } catch { return null; } };
export function domainFlag(input, final) {
  if (domain(input) && domain(final) && domain(input) !== domain(final)) return {kind: 'Different domain', message: `Entered ${domain(input)}; landed on ${domain(final)}.`, evidence: final};
  return null;
}

// Only the already-visible page text reaches this check. A word used in an
// ordinary offer or action ("book a demo", "preview your order") is not a
// description of the page itself.
function hasPageSelfLabel(line) {
  if (/\bdo\s+not\s+send\s+payment\b/i.test(line)) return true;
  const label = '(?:example|preview|sample|demo|placeholder|template)';
  const subject = '(?:site|website|webpage|page|store|shop|collection|project|version|content|text|copy|mode|build)';
  return new RegExp(`\\b${label}[ -]+${subject}\\b`, 'i').test(line)
    || new RegExp(`\\b(?:client|customer|${subject})[ -]+${label}\\b`, 'i').test(line)
    || new RegExp(`\\b(?:this|this ${subject}|our ${subject}|the ${subject}) is (?:(?:just|only) )?(?:an? )?${label}\\b`, 'i').test(line)
    || new RegExp(`^(?:${label})(?:[ -]+(?:only|version|mode))?[.!:—–-]*$`, 'i').test(line);
}

export function analyzeView(view, now = new Date()) {
  const issues = [];
  const lines = (view.text || '').split('\n').map(x => x.trim()).filter(Boolean);
  const add = (kind, message, evidence) => {
    if (!issues.some(x => x.kind === kind && x.evidence === evidence)) issues.push({kind, message, ...(evidence ? {evidence} : {})});
  };
  // Check labels first so an earlier list of unrelated issues cannot crowd a
  // preview/payment notice out of the report's bounded findings list.
  for (const line of lines.filter(hasPageSelfLabel).slice(0, 10)) {
    add('Page self-label', 'The visible page labels itself as an example, preview, sample, demo, placeholder, or template, or asks visitors not to send payment.', line);
  }
  for (const line of lines) {
    if (/\b(lorem ipsum|dolor sit amet|insert (your |company |business )?(text|name|content) here|your (company|business) name here)\b/i.test(line)) add('Placeholder text', 'Visible placeholder text is present.', line);
    if (/\b(coming soon|under construction|website (is )?coming soon)\b/i.test(line)) add('Coming soon', 'This page visibly describes unfinished or future content; whether it should be live needs a human look.', line);
    if (/\b(this domain (is )?(for sale|parked)|buy this domain|domain (name )?(is )?for sale|this website is for sale|this domain may be for sale)\b/i.test(line)) add('Parked or for-sale domain', 'The rendered page explicitly advertises the domain or website as parked or for sale.', line);
    if (/\b(404 (not found|error)|page (not|cannot be) found|500 internal server error|502 bad gateway|503 service unavailable|application error|this site can.t be reached)\b/i.test(line)) add('Visible error', 'The rendered page contains an error message.', line);
    if (/\b(upcoming|next event|join us|register now|this year|current(ly)?|now booking)\b/i.test(line)) {
      const years = [...line.matchAll(/\b(20\d{2})\b/g)].map(x=>Number(x[1]));
      if (years.some(year => year < now.getUTCFullYear())) add('Potential stale date', 'A past year appears in current or upcoming language — needs a human look.', line);
      const dates = [...line.matchAll(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}\b|\b20\d{2}-\d{2}-\d{2}\b/gi)];
      if (dates.some(match => { const stamp = Date.parse(match[0].replace(/(\d)(st|nd|rd|th)/g, '$1')); return Number.isFinite(stamp) && stamp + 86400000 < now.getTime(); })) add('Potential stale date', 'A past date appears in current or upcoming language — needs a human look.', line);
    }
    if (issues.length >= 40) break;
  }
  const hasVisualContent = view.visualContent ?? Boolean(view.stats?.canvas || (view.stats?.images || 0) > (view.stats?.brokenImages || 0));
  if (view.state !== 'failed' && !view.text?.trim() && !hasVisualContent) add('Blank or non-text render', 'No visible text was rendered. Use the screenshot: needs a human look. There is no visible text to quote.');
  const materialBrokenImages = view.materialBrokenImages ?? view.stats?.materialBrokenImages ?? view.stats?.brokenImages ?? 0;
  if (materialBrokenImages) add('Broken image render', `${materialBrokenImages} visible image(s) did not load. Screenshot evidence; there is no page-text quote for a missing image.`);
  view.issues = issues;
  return view;
}

export function buildReport(result) {
  const presentation = result.presentation || presentResult(result);
  const evidence = (item, addressEvidence = false) => item.evidence ? addressEvidence && evidenceIsAddress(item.evidence)
    ? `\n  Address reached: ${item.evidence}`
    : `\n  Exact visible text: “${item.evidence}”` : '';
  const lines = ['LINK CHECK', `Address tested: ${result.inputUrl}`, `Checked at: ${result.completedAt || result.startedAt || 'Not available'}`, `Result: ${presentation.verdict}`, presentation.reason];
  if (presentation.flags.length) lines.push('', 'ADDRESS NOTES', ...presentation.flags.map(flag => `- ${flag.kind}: ${flag.message}${evidence(flag, flag.kind === 'Different address')}`));
  for (const view of result.views || []) {
    const plain = presentation.views.find(item => item.name === view.name);
    if (!plain) continue;
    lines.push('', view.name === 'phone' ? 'PHONE' : 'DESKTOP', `Page address: ${view.finalUrl || 'Not available'}`, `How it loaded: ${plain.loadSummary}`, `Result: ${plain.verdict}`, plain.reason, `Page title: ${view.title || '(No page title)'}`, `Checked at: ${plain.checkedAt || 'Not available'}`, `Screenshot: ${view.screenshot ? 'Available in the app. Pictures are not included in this text copy.' : 'Not available because this check could not capture the page.'}`);
    if (plain.notices.length) lines.push('NOTES', ...plain.notices.map(item => `- ${item.kind}: ${item.message}${evidence(item)}`));
    if (plain.humanChecks.length) lines.push('CHECK FOR YOURSELF', ...plain.humanChecks.map(item => `- ${item.kind}: ${item.message}${evidence(item)}`));
    lines.push(view.state === 'complete' ? 'PAGE TEXT' : 'PAGE TEXT — THIS CHECK DID NOT FINISH', view.text || '(No page text available.)');
  }
  lines.push('', 'Details for a developer', presentation.developerDetails);
  return lines.join('\n');
}
