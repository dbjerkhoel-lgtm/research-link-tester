import {chromium} from 'playwright';
import {createSafeProxy, normalizeUrl, resolvePublic} from './proxy.mjs';
import {extractVisible} from './visible.js';
import {analyzeView, buildReport, domainFlag} from './analyze.mjs';
import {presentResult} from './presentation.mjs';

const configs = [
  {name: 'desktop', viewport: {width: 1440, height: 1000}, isMobile: false, hasTouch: false},
  {name: 'phone', viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}
];
const errorText = error => String(error?.message || error).split('\nCall log:')[0].slice(0, 1400);

// Warnings about interpretation are different from content the renderer could
// not inspect. Keep both visible, but only concrete gaps prevent a clean check.
export function hasBlockingLimitations(limitations = []) {
  const manualInterpretation = /^(?:Business identity:|Date context |Canvas (?:content |graphics )|Text baked into images |A large SVG graphic |A large positioned layer may obscure|Text covered by an unrelated positioned layer was omitted)/i;
  return limitations.some(message => !manualInterpretation.test(message));
}

export function diagnosticBlocksRender({mainDocument = false, resourceType = '', mainContentAffected = false} = {}) {
  return mainDocument || resourceType === 'stylesheet' || mainContentAffected;
}

function inspectRenderHealth() {
  const rendered = element => {
    for (let current = element; current; current = current.parentElement) {
      const css = getComputedStyle(current);
      if (css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0 || css.contentVisibility === 'hidden') return false;
    }
    return true;
  };
  const paintArea = element => {
    const box = element.getBoundingClientRect();
    let left = Math.max(0, box.left), right = Math.min(innerWidth, box.right);
    let top = Math.max(-scrollY, box.top), bottom = Math.min(Math.max(document.documentElement.scrollHeight, innerHeight) - scrollY, box.bottom);
    for (let current = element.parentElement; current && current !== document.body && current !== document.documentElement; current = current.parentElement) {
      const css = getComputedStyle(current), bounds = current.getBoundingClientRect();
      if (/hidden|clip|scroll|auto/.test(css.overflowX)) {
        left = Math.max(left, bounds.left + current.clientLeft);
        right = Math.min(right, bounds.left + current.clientLeft + current.clientWidth);
      }
      if (/hidden|clip|scroll|auto/.test(css.overflowY)) {
        top = Math.max(top, bounds.top + current.clientTop);
        bottom = Math.min(bottom, bounds.top + current.clientTop + current.clientHeight);
      }
    }
    return Math.max(0, right - left) * Math.max(0, bottom - top);
  };
  const chromeOnly = 'h1,h2,h3,h4,h5,h6,nav,[role="navigation"],header,footer,aside,button,input,textarea,select,script,style,template';
  const hasVisual = (root, includeControls = true) => [...root.querySelectorAll(includeControls ? 'img,video,canvas,svg,iframe,input,textarea,select,button' : 'img,video,canvas,svg,iframe')].some(element => {
    if (!includeControls && element.closest(chromeOnly)) return false;
    if (!rendered(element)) return false;
    if (paintArea(element) < 256) return false;
    return element.tagName !== 'IMG' || (element.complete && element.naturalWidth > 0);
  });
  const scopes = [...document.querySelectorAll('main,[role="main"]')].filter(rendered);
  if (!scopes.length) scopes.push(...[...document.querySelectorAll('#root,#app')].filter(rendered));
  const scope = scopes[0];
  const visual = scope ? hasVisual(scope, false) : false;
  let substantiveText = false;
  let loadingText = false;
  if (scope) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let visited = 0;
    while (walker.nextNode() && ++visited <= 50000) {
      const node = walker.currentNode, parent = node.parentElement;
      const value = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!value || !/[\p{L}\p{N}]/u.test(value) || !parent || parent.closest(chromeOnly) || !rendered(parent)) continue;
      const css = getComputedStyle(parent);
      if (Number.parseFloat(css.fontSize) === 0 || css.color === 'transparent' || /rgba\([^)]*,\s*0\s*\)$/.test(css.color)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (![...range.getClientRects()].some(box => box.width > 0 && box.height > 0 && box.right > 0 && box.left < innerWidth)) continue;
      if (/^(?:loading(?:\b[^.!?]*)?|please wait(?:\b[^.!?]*)?|just a moment|initializing(?:\b[^.!?]*)?)[.!?…\s]*$/i.test(value)) loadingText = true;
      else substantiveText = true;
    }
  }
  const brokenImages = [...document.images].filter(element => element.complete && !element.naturalWidth && rendered(element) && paintArea(element) > 0).map(element => {
    const area = paintArea(element);
    const inMain = Boolean(element.closest('main,[role="main"]'));
    return {url: element.currentSrc || element.src, material: area >= 20000 || (inMain && area >= 10000)};
  });
  return {
    visualContent: document.body ? hasVisual(document.body) : false,
    mainContentMissing: Boolean(scope) && !substantiveText && !loadingText && !visual,
    mainContentLoading: Boolean(scope) && loadingText && !substantiveText && !visual,
    brokenImages
  };
}

export async function renderView(browser, inputUrl, config, proxyDiagnostics = []) {
  const view = {...config, state: 'failed', attemptedAt: new Date().toISOString(), renderedAt: null, finalUrl: null, status: null, title: '', text: '', screenshot: null, issues: [], diagnostics: [], blockingDiagnostics: [], limitations: [], reviewRequired: false};
  const candidateFailures = new Set();
  const candidate = message => { if (candidateFailures.size < 25) candidateFailures.add(message); };
  const note = (message, blocking = false) => {
    if (view.diagnostics.length < 25 && !view.diagnostics.includes(message)) view.diagnostics.push(message);
    if (blocking && view.blockingDiagnostics.length < 25 && !view.blockingDiagnostics.includes(message)) view.blockingDiagnostics.push(message);
  };
  const context = await browser.newContext({viewport: config.viewport, isMobile: config.isMobile, hasTouch: config.hasTouch, deviceScaleFactor: 1, javaScriptEnabled: true, serviceWorkers: 'block', acceptDownloads: false, ignoreHTTPSErrors: false, ...(config.isMobile ? {userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36'} : {})});
  const page = await context.newPage();
  const deadline = setTimeout(() => { view.error ||= 'Render exceeded the 55-second limit.'; context.close().catch(()=>{}); }, 55000);
  const beforeProxy = proxyDiagnostics.length;
  page.on('pageerror', error => {
    const message = `JavaScript error: ${errorText(error)}${error.stack ? `\n${error.stack}` : ''}`;
    candidate(message); note(message);
  });
  page.on('console', message => {
    if (!['error', 'warning'].includes(message.type())) return;
    const location = message.location();
    const source = location.url ? ` — ${location.url}:${(location.lineNumber ?? 0) + 1}:${(location.columnNumber ?? 0) + 1}` : ' — source location unavailable';
    const diagnostic = `Console ${message.type()}: ${message.text().slice(0, 500)}${source}`;
    if (message.type() === 'error') candidate(diagnostic);
    note(diagnostic);
  });
  page.on('requestfailed', request => {
    const diagnostic = `Resource failed (${request.resourceType()}): ${request.failure()?.errorText || 'unknown error'} — ${request.url()}`;
    const mainDocument = request.isNavigationRequest() && request.frame() === page.mainFrame();
    const blocking = diagnosticBlocksRender({mainDocument, resourceType: request.resourceType()});
    if (['script', 'xhr', 'fetch', 'document'].includes(request.resourceType())) candidate(diagnostic);
    note(diagnostic, blocking);
  });
  page.on('response', response => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
      view.status = response.status();
      if (response.status() >= 400) note(`Document HTTP ${response.status()}: ${response.url()}`, true);
    }
    else if (response.status() >= 400) {
      const resourceType = response.request().resourceType();
      const diagnostic = `Resource HTTP ${response.status()} (${resourceType}): ${response.url()}`;
      if (['script', 'xhr', 'fetch', 'document'].includes(resourceType)) candidate(diagnostic);
      note(diagnostic, diagnosticBlocksRender({resourceType}));
    }
  });
  page.on('dialog', dialog => { note(`A ${dialog.type()} dialog was dismissed: ${dialog.message().slice(0, 300)}`); dialog.dismiss().catch(()=>{}); });
  page.on('download', download => { note('A download was blocked; this is not a rendered web page.'); download.cancel().catch(()=>{}); });
  context.on('page', popup => { if (popup !== page) { note('A popup was blocked.'); popup.close().catch(()=>{}); } });
  try {
    let settled = false;
    try {
      await page.goto(inputUrl, {waitUntil: 'domcontentloaded', timeout: 25000});
      await page.waitForLoadState('networkidle', {timeout: 14000});
      // Activate a bounded amount of normal lazy-loading without clicking or
      // removing consent banners. Long or infinite pages stay explicitly partial.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      if (height > 12000) view.limitations.push('Page is longer than 12,000 pixels. Lazy-load scrolling and screenshot capture stop at that limit.');
      const end = Math.min(height, 12000);
      for (let y = config.viewport.height; y < end; y += config.viewport.height) {
        await page.evaluate(y => scrollTo(0, y), y);
        await page.waitForTimeout(100);
      }
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForLoadState('networkidle', {timeout: 8000});
      await page.evaluate(() => Promise.race([document.fonts?.ready || Promise.resolve(), new Promise(resolve => setTimeout(resolve, 2000))]));
      await page.waitForTimeout(650);
      await page.waitForLoadState('networkidle', {timeout: 5000});
      settled = true;
    } catch (error) {
      view.error = errorText(error);
      view.state = view.status !== null ? 'incomplete' : 'failed';
      view.limitations.push('The browser did not finish loading and settling. Any screenshot or text below is an incomplete browser snapshot, not a successful page load.');
    }
    if (!page.isClosed() && view.status !== null) {
      view.finalUrl = /^https?:\/\//i.test(page.url()) ? page.url() : null;
      view.title = await page.title();
      const extracted = await extractVisible(page);
      view.text = extracted.text;
      view.headings = extracted.headings;
      view.stats = extracted.stats;
      view.limitations.push(...extracted.limitations);
      if (extracted.truncated || hasBlockingLimitations(extracted.limitations)) view.reviewRequired = true;
      if (extracted.truncated && !view.limitations.some(item => /truncat|limit/i.test(item))) view.limitations.push('Visible text was truncated; this is not a complete text inventory.');
      const health = await page.evaluate(inspectRenderHealth);
      view.visualContent = health.visualContent;
      view.materialBrokenImages = health.brokenImages.filter(image => image.material).length;
      for (const image of health.brokenImages) note(`Visible image did not load: ${image.url}`, image.material);
      view.mainContentAffected = health.mainContentMissing || health.mainContentLoading || (!view.text.trim() && !health.visualContent);
      if (candidateFailures.size && view.mainContentAffected) {
        for (const diagnostic of candidateFailures) note(diagnostic, true);
        note('The rendered main content remained blank or in a loading state after browser settling.', true);
      }
      const dimensions = await page.evaluate(() => ({width: innerWidth, height: document.documentElement.scrollHeight}));
      const shotHeight = Math.max(config.viewport.height, Math.min(dimensions.height, 12000));
      view.screenshot = 'data:image/png;base64,' + (await page.screenshot({type: 'png', clip: {x: 0, y: 0, width: config.viewport.width, height: shotHeight}, animations: 'allow', timeout: 7000})).toString('base64');
      view.renderedAt = new Date().toISOString();
      if (settled) view.state = 'complete';
      if (dimensions.height > 12000) view.limitations.push('Screenshot includes the first 12,000 pixels; content below may be absent or not lazy-loaded.');
    }
  } catch (error) {
    view.error ||= errorText(error);
    if (view.status !== null) view.state = 'incomplete';
  } finally {
    clearTimeout(deadline);
    for (const diagnostic of proxyDiagnostics.slice(beforeProxy)) note(`Network policy: ${diagnostic}`, /network limit|64 MB/i.test(diagnostic));
    await context.close().catch(()=>{});
  }
  // These are concrete gaps in the performed checks. The standing identity and
  // date-context caveats below do not by themselves suppress a clean check.
  view.reviewRequired ||= view.state !== 'complete' || Boolean(view.blockingDiagnostics.length) || hasBlockingLimitations(view.limitations);
  view.limitations.push('Business identity: needs a human look. Compare the visible business name with the intended business; a URL alone does not prove identity.');
  view.limitations.push('Date context that is ambiguous or not recognized by the date checks needs a human look. Copyright years alone are not treated as stale.');
  if (view.stats?.canvas) view.limitations.push('Canvas graphics contain pixels, not readable DOM text; inspect the screenshot.');
  return analyzeView(view, new Date(view.renderedAt || Date.now()));
}

export async function testUrl(raw) {
  const inputUrl = normalizeUrl(raw);
  const result = {inputUrl, startedAt: new Date().toISOString(), completedAt: null, browser: '', verdict: '', flags: [], views: []};
  const proxyDiagnostics = [];
  let proxy;
  let browser;
  try {
    await resolvePublic(new URL(inputUrl).hostname);
    proxy = await createSafeProxy(message => { if (proxyDiagnostics.length < 100) proxyDiagnostics.push(message); });
    browser = await chromium.launch({channel: 'chromium', headless: true, proxy: {server: proxy.url, bypass: '<-loopback>'}, args: ['--proxy-bypass-list=<-loopback>', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], timeout: 20000});
    result.browser = browser.version();
    for (const config of configs) result.views.push(await renderView(browser, inputUrl, config, proxyDiagnostics));
    for (const view of result.views) {
      const changed = domainFlag(inputUrl, view.finalUrl);
      if (changed && !result.flags.some(x=>x.evidence === changed.evidence)) result.flags.push(changed);
      for (const issue of view.issues.filter(x=>x.kind === 'Parked or for-sale domain')) if (!result.flags.some(x=>x.evidence === issue.evidence)) result.flags.push(issue);
      if (view.headings?.length) result.flags.push({kind: `${view.name} business identity — needs a human look`, message: 'Visible heading supplied for comparison with the entered address; intended business is not independently verified.', evidence: view.headings[0]});
    }
    if (result.views[0].finalUrl !== result.views[1].finalUrl) result.flags.push({kind: 'Views differ', message: 'Desktop and phone ended on different URLs. Needs a human look.'});
  } catch (error) {
    const failure = errorText(error);
    for (const config of configs.slice(result.views.length)) result.views.push({
      ...config, state: 'failed', attemptedAt: new Date().toISOString(), renderedAt: null,
      finalUrl: null, status: null, title: '', text: '', screenshot: null, issues: [],
      diagnostics: [], blockingDiagnostics: [], limitations: ['No rendered page was obtained. No raw HTML or text-only fallback was used.'],
      error: `Browser render failed: ${failure}`, reviewRequired: true
    });
  } finally { if (browser) await browser.close().catch(()=>{}); if (proxy) await proxy.close().catch(()=>{}); }
  const issues = result.views.some(x=>x.issues.length);
  const incomplete = result.views.some(x=>x.reviewRequired);
  const linkReview = result.flags.some(flag => ['Different domain', 'Views differ'].includes(flag.kind));
  result.verdict = issues ? 'Issues found — needs a human look.' : incomplete ? 'needs a human look — rendering or load checks were incomplete.' : linkReview ? 'needs a human look — review the destination URL flags.' : 'looks clean — automated checks passed.';
  result.completedAt = new Date().toISOString();
  result.presentation = presentResult(result);
  result.verdict = result.presentation.verdict;
  result.reason = result.presentation.reason;
  result.report = buildReport(result);
  return result;
}
