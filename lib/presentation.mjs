const unique = items => items.filter((item, index) => items.findIndex(other =>
  other.kind === item.kind && other.message === item.message && other.evidence === item.evidence) === index);
const withEvidence = (item, source) => source?.evidence ? {...item, evidence: source.evidence} : item;

export const evidenceIsAddress = value => typeof value === 'string' && /^https?:\/\//i.test(value) && !/\s/.test(value);

function presentIssue(issue) {
  if (issue.kind === 'Page self-label') {
    const evidence = issue.evidence || '';
    const label = /\bpreview\b/i.test(evidence) ? 'preview'
      : /\bdemo\b/i.test(evidence) ? 'demo'
        : /\bsample\b/i.test(evidence) ? 'sample'
          : /\bplaceholder\b/i.test(evidence) ? 'placeholder'
            : /\btemplate\b/i.test(evidence) ? 'template'
              : /\bexample\b/i.test(evidence) ? 'example' : null;
    return withEvidence(label ? {
      kind: 'Page labels itself',
      message: `This page labels itself as ${label === 'example' ? 'an' : 'a'} ${label}. Check whether it is ready for customers before relying on it.`
    } : {
      kind: 'Payment warning',
      message: 'This page tells visitors not to send payment. Do not treat it as a page ready to take customer payments.'
    }, issue);
  }
  const wording = {
    'Placeholder text': ['Sample wording', 'Visitors can see unfinished sample wording. Check it before treating the page as a reliable description of the business.'],
    'Coming soon': ['Coming soon', 'Visitors are told that something is coming soon. Check whether that message still matches what the business offers.'],
    'Parked or for-sale domain': ['Address for sale', 'Visitors see a message offering this address or website for sale. It may no longer be the business page you intended to visit.'],
    'Visible error': ['Page problem', 'Visitors see a message saying the page has a problem. They may be unable to find the information they came for.'],
    'Potential stale date': ['Date to check', 'A past date appears beside wording that suggests it is current or upcoming. Check it before using the page as evidence of current activity.'],
    'Blank or non-text render': ['Empty page', 'No readable page text or substantial pictures were found. Check the screenshot before relying on the page.'],
    'Broken image render': ['Missing picture', 'A large picture did not appear. Visitors may miss information or see an unfinished page.']
  };
  const [kind, message] = wording[issue.kind] || ['Something to check', 'The checks found something that needs a person’s attention. Compare the quoted wording with the screenshot before relying on it.'];
  return withEvidence({kind, message}, issue);
}

function presentDiagnostic(diagnostic, blocking, pageLoaded) {
  if (/favicon/i.test(diagnostic) && /404|failed|did not load|not found|ERR_/i.test(diagnostic)) return {
    kind: 'Missing tab icon',
    message: pageLoaded
      ? 'The little icon that shows on the browser tab is missing. It does not stop the page loading; it just looks less finished.'
      : 'The little icon that shows on the browser tab is missing. The page did not finish opening, so the rest of the page needs a separate check.'
  };
  if (!blocking && /permissions?-policy|unrecognized feature|unrecognized.*setting/i.test(diagnostic)) return {
    kind: 'Browser setting',
    message: pageLoaded
      ? 'The browser noted a setting it did not recognize. It did not stop the page opening during this check.'
      : 'The browser noted a setting it did not recognize. This check did not finish opening the page, so its effect could not be confirmed.'
  };
  if (blocking && /stylesheet/i.test(diagnostic)) return {
    kind: 'Page appearance',
    message: 'Part of the page did not load. Its layout or appearance may be incomplete, so compare the screenshot before using it.'
  };
  if (blocking) return {
    kind: 'Missing page content',
    message: 'Part of the page did not load. Check the screenshot before relying on its information or trying important actions.'
  };
  return {
    kind: 'Background notice',
    message: pageLoaded
      ? 'The browser reported a problem in the background. The page still loaded, but a person should check any important actions before relying on them.'
      : 'The browser reported a problem while opening the page. This check cannot confirm that the page works.'
  };
}

function presentLimit(limit) {
  if (/^Business identity:/i.test(limit)) return {kind: 'Business identity', message: 'Confirm that the business shown here is the one you meant to research. An address by itself cannot establish who runs the page.'};
  if (/^Date context /i.test(limit)) return {kind: 'Date context', message: 'Older dates can describe history or completed events. Check any date you intend to use as evidence of current activity.'};
  if (/^Canvas |^Text baked into images |^A large SVG graphic /i.test(limit)) return {kind: 'Words inside pictures', message: 'Read any words inside pictures or graphics in the screenshots. They may not appear in the page text below.'};
  if (/^Text covered by an unrelated positioned layer/i.test(limit)) return {kind: 'Overlapping content', message: 'Some words are covered by another part of the page. The text below leaves them out; use the screenshot to judge what a visitor sees.'};
  if (/^A large positioned layer may obscure/i.test(limit)) return {kind: 'Overlapping content', message: 'Some parts of the page overlap. Use the screenshot to check that important information is easy to see.'};
  if (/full-screen positioned layer/i.test(limit)) return {kind: 'Page covered', message: 'A full-page panel covers the page underneath. Only the words in that panel could be checked, so the underlying page still needs a person’s review.'};
  if (/12,000|too long|truncat|80,000|50,000|extraction limit/i.test(limit)) return {kind: 'Long page', message: 'This page was too long to check in full. Information farther down may be missing from the screenshots or page text.'};
  if (/embedded frame|embedded content/i.test(limit)) return {kind: 'Part not checked', message: 'Some parts within the page could not be checked. Review the screenshots before relying on the complete page.'};
  if (/generated content/i.test(limit)) return {kind: 'Words to check', message: 'Some words or symbols shown by the page could not be copied reliably. Use the screenshots to check them.'};
  if (/content-visibility|not painted/i.test(limit)) return {kind: 'Content not yet shown', message: 'Some page content had not appeared when the check finished. The screenshots and text may not include everything a visitor could see after waiting or scrolling.'};
  if (/clip|omitted|overlap|pointer-transparent/i.test(limit)) return {kind: 'Words to check', message: 'Some words could not be checked reliably where parts of the page overlap or cut them off. Compare the screenshot before relying on the page text.'};
  return {kind: 'Check incomplete', message: 'Part of this check was incomplete. Review the screenshots before relying on the full page.'};
}

function presentFlag(flag) {
  if (flag.kind === 'Different domain') return withEvidence({kind: 'Different address', message: 'This address sends people to a different page. Check that this is the page you meant to send customers to.'}, flag);
  if (flag.kind === 'Views differ') return {kind: 'Different pages', message: 'The desktop and phone checks opened different addresses. Compare both pages before relying on the link.'};
  if (flag.kind === 'Parked or for-sale domain') return presentIssue(flag);
  return withEvidence({kind: 'Address to check', message: 'Check that the page at this address is the one you intended to visit.'}, flag);
}

function developerDetails(result) {
  const details = {...result};
  delete details.presentation;
  delete details.report;
  delete details.verdict;
  delete details.reason;
  details.views = (result.views || []).map(view => ({...view, text: 'See PAGE TEXT above; preserved verbatim', screenshot: view.screenshot ? {
    captured: true,
    contentType: /^data:([^;,]+)/i.exec(view.screenshot)?.[1] || 'unknown',
    encoding: 'data URL; image pixels omitted from this text copy',
    encodedCharacters: view.screenshot.length,
    viewport: view.viewport || null
  } : {captured: false}}));
  details.method = 'Fresh Chromium browser contexts execute JavaScript for desktop and phone independently. Network idle requires 500 ms without network connections, followed by a brief visual wait. There is no raw HTML or text-fetch fallback. Extracted content is visible DOM text; image, video, canvas and closed-shadow-root text is not read automatically. Reports and screenshots are not saved.';
  return JSON.stringify(details, null, 2);
}

export function presentResult(result) {
  const views = (result.views || []).map(view => {
    const issues = view.issues || [];
    const blocking = view.blockingDiagnostics || [];
    const needsLook = view.state !== 'complete' || Boolean(view.reviewRequired) || Boolean(blocking.length) || Boolean(issues.length);
    const notices = issues.map(presentIssue);
    for (const diagnostic of view.diagnostics || []) {
      // A known setting warning without an observed effect belongs in the
      // developer details, rather than interrupting the business-facing notes.
      if (!blocking.includes(diagnostic) && /permissions?-policy|unrecognized feature|unrecognized.*setting/i.test(diagnostic)) continue;
      notices.push(presentDiagnostic(diagnostic, blocking.includes(diagnostic), view.state === 'complete'));
    }
    for (const diagnostic of blocking) if (!(view.diagnostics || []).includes(diagnostic)) notices.push(presentDiagnostic(diagnostic, true, view.state === 'complete'));
    if (view.error) notices.unshift({kind: 'Page did not finish opening', message: 'The browser could not finish opening the page. The screenshot or text may be incomplete, so this check cannot confirm that the page works.'});
    const humanChecks = (view.limitations || []).map(presentLimit);
    const identity = (result.flags || []).find(flag => flag.kind?.startsWith(`${view.name} business identity`));
    if (identity) {
      const item = presentLimit('Business identity:');
      const existing = humanChecks.findIndex(check => check.kind === item.kind);
      if (existing >= 0) humanChecks[existing] = withEvidence(item, identity);
      else humanChecks.push(withEvidence(item, identity));
    }
    const loadMissing = view.state !== 'complete' || Boolean(blocking.length) || Boolean(view.materialBrokenImages) || issues.some(issue => ['Blank or non-text render', 'Broken image render'].includes(issue.kind));
    const visibleProblem = issues.some(issue => issue.kind === 'Visible error');
    return {
      name: view.name,
      loadSummary: view.state === 'failed' ? 'Could not open this page' : loadMissing ? 'Part of the page did not load' : visibleProblem ? 'Shows a page problem' : 'Loads fine',
      verdict: needsLook ? 'Needs a human look' : 'Looks clean',
      reason: issues.length ? presentIssue(issues[0]).message : view.state !== 'complete'
        ? 'This check could not finish opening the page. Review what is available before relying on it.'
        : view.reviewRequired || blocking.length
          ? 'Part of the page or this check was incomplete. Review the screenshot before relying on it.'
          : 'The page loads fine on this screen size.',
      notices: unique(notices), humanChecks: unique(humanChecks),
      checkedAt: view.renderedAt || view.attemptedAt || result.startedAt || null
    };
  });
  const rawFlags = (result.flags || []).filter(flag => !/business identity/i.test(flag.kind || ''));
  const linkReview = rawFlags.some(flag => ['Different domain', 'Views differ'].includes(flag.kind));
  const selfLabel = (result.views || []).flatMap(view => view.issues || []).find(issue => issue.kind === 'Page self-label');
  const needsLook = !views.length || views.some(view => view.verdict !== 'Looks clean') || linkReview;
  const reason = selfLabel ? presentIssue(selfLabel).message
    : linkReview ? 'Check the address notes before relying on this link.'
    : views.some(view => view.verdict !== 'Looks clean') ? 'Review the notes below before relying on this page. The checks found a problem or could not check everything.'
      : !views.length ? 'The check did not produce a page to review.'
        : views.some(view => view.name === 'desktop') && views.some(view => view.name === 'phone')
          ? 'The page loads fine on a computer and phone.' : 'The page loads fine in the completed check.';
  return {verdict: needsLook ? 'Needs a human look' : 'Looks clean', reason, flags: unique(rawFlags.map(presentFlag)), views, developerDetails: developerDetails(result)};
}
