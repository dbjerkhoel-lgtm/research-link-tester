import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {chromium} from 'playwright';
import {renderView, testUrl} from '../lib/renderer.mjs';
import {buildReport} from '../lib/analyze.mjs';
import {presentResult} from '../lib/presentation.mjs';

test('real Chromium rendering, visibility, evidence, redirect, and failures', {timeout: 90000}, async t => {
  const pending = new Set();
  const server = http.createServer((req, res) => {
    if (['/minor-asset.json', '/missing-favicon.ico', '/missing.css', '/missing-content.json', '/missing-icon.png', '/missing-hero.png'].includes(req.url)) {
      res.writeHead(404, {'Content-Type': 'text/plain'}); return res.end('Missing fixture resource');
    }
    if (req.url === '/pixel.svg') { res.writeHead(200, {'Content-Type':'image/svg+xml'}); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="orange"/></svg>'); }
    if (req.url === '/self-label' || req.url === '/hidden-self-label') {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      const label = 'CLIENT PREVIEW Example collection · Please do not send payment';
      const notice = req.url === '/self-label'
        ? `<div id="notice"></div><script>setTimeout(()=>{const banner=document.createElement('p');banner.textContent=${JSON.stringify(label)};document.querySelector('#notice').append(banner)},100)</script>`
        : `<p style="display:none">${label}</p><p style="opacity:0">${label}</p><template><p>${label}</p></template>`;
      return res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Acme services</title><main><h1>Acme services</h1><p>We provide custom business services. Contact our team to discuss your next project.</p>${notice}</main>`);
    }
    if (['/missing-heading-main','/missing-retry-main','/optional-loading'].includes(req.url)) {
      res.writeHead(200, {'Content-Type':'text/html'});
      const ready = req.url === '/optional-loading' ? '<p>We provide complete custom business services, with a clear quote and a personal project plan for every customer.</p>' : '';
      const retry = req.url === '/missing-retry-main' ? '<button>Retry</button>' : '';
      return res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Content health fixture</title><main><h1>Products</h1>${ready}<p>Loading…</p>${retry}<script>fetch('/missing-content.json').then(r=>{if(!r.ok)throw Error('Content unavailable')})</script></main>`);
    }
    if (['/minor', '/missing-style', '/missing-main-content', '/image-note', '/small-broken-image', '/large-broken-image'].includes(req.url)) {
      res.writeHead(200, {'Content-Type':'text/html'});
      const extras = {
        '/minor': '<link rel="icon" href="/missing-favicon.ico"><script>fetch("/minor-asset.json")</script>',
        '/missing-style': '<link rel="stylesheet" href="/missing.css">',
        '/missing-main-content': '<script>fetch("/missing-content.json").then(r=>{if(!r.ok)throw Error("Main content unavailable")})</script>',
        '/image-note': '<img src="/pixel.svg" width="80" height="80" alt="Decorative swatch">',
        '/small-broken-image': '<img src="/missing-icon.png" width="16" height="16" alt="">',
        '/large-broken-image': '<img src="/missing-hero.png" width="1000" height="600" alt="Product catalog">'
      };
      const copy = req.url === '/missing-main-content' ? 'Loading…' : 'We provide custom business services. Contact our team to discuss your next project.';
      return res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Calibration fixture</title><h1>Acme services</h1><main>${copy}${extras[req.url]}</main>`);
    }
    if (req.url === '/busy') { res.writeHead(200, {'Content-Type': 'text/html'}); return res.end('<h1>Still loading</h1><script>fetch("/slow")</script>'); }
    if (req.url === '/slow') { pending.add(res); res.on('close', ()=>pending.delete(res)); return; }
    if (req.url === '/redirect') { res.writeHead(302, {Location: '/clean'}); return res.end(); }
    if (req.url === '/overlay' || req.url === '/pointer-overlay') {
      res.writeHead(200, {'Content-Type':'text/html'});
      return res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><title>Overlay fixture</title><h1>HIDDEN_UNDER_OVERLAY</h1><p style="margin-top:1800px">HIDDEN_BELOW_OVERLAY</p><iframe srcdoc="<h1>HIDDEN_FRAME_UNDER_OVERLAY</h1>"></iframe><div style="position:fixed;inset:0;background:white;z-index:9999;'+(req.url === '/pointer-overlay' ? 'pointer-events:none;' : '')+'"><h1>Visible overlay message</h1><p>Review this overlay</p></div>');
    }
    res.writeHead(req.url === '/404' ? 404 : 200, {'Content-Type': 'text/html'});
    if (req.url === '/clean') return res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><title>Acme</title><style>.phone{display:none}@media(max-width:500px){.phone{display:block}.desktop{display:none}}</style><h1>Acme Consulting</h1><p id="js">WAITING</p><p class="desktop">Desktop content</p><p class="phone">Phone content</p><p style="display:none">HIDDEN Lorem ipsum</p><div style="opacity:0">HIDDEN coming soon</div><div style="visibility:hidden"><span style="visibility:visible">Visible override</span>HIDDEN ancestor text</div><div style="overflow:hidden;height:0">HIDDEN for sale</div><script>setTimeout(()=>document.querySelector("#js").textContent="JavaScript actually executed",100)</script>');
    if (req.url === '/issues') return res.end('<h1>Example business</h1><p>Lorem ipsum visible evidence</p><p>This domain is for sale</p><p>Upcoming event: January 8, 2020</p><p>Copyright 2017</p>');
    if (req.url === '/404') return res.end('<h1>404 not found</h1>');
    res.end('<html><body></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({channel:'chromium',headless:true});
  const desktop = {name:'desktop',viewport:{width:1440,height:1000},isMobile:false,hasTouch:false};
  const phone = {name:'phone',viewport:{width:390,height:844},isMobile:true,hasTouch:true};
  const render = (path, config=desktop)=>renderView(browser, base+path, config, []);
  try {
    await t.test('JavaScript and hidden sentinel exclusion at both sizes', async()=>{
      const d=await render('/clean'), p=await render('/clean',phone);
      for (const view of [d,p]) { assert.equal(view.state,'complete'); assert.equal(view.status,200); assert.match(view.text,/JavaScript actually executed/); assert.doesNotMatch(view.text,/HIDDEN|WAITING/); assert.match(view.text,/Visible override/); assert.equal(view.issues.length,0); assert.ok(view.screenshot.length>1000); assert.ok(view.renderedAt); }
      assert.match(d.text,/Desktop content/); assert.doesNotMatch(d.text,/Phone content/);
      assert.match(p.text,/Phone content/); assert.doesNotMatch(p.text,/Desktop content/);
    });
    await t.test('exact visible issue quotes and no copyright false-positive',async()=>{
      const view=await render('/issues');
      assert.ok(view.issues.some(x=>x.kind==='Placeholder text' && x.evidence==='Lorem ipsum visible evidence'));
      assert.ok(view.issues.some(x=>x.kind==='Parked or for-sale domain'));
      assert.ok(view.issues.some(x=>x.kind==='Potential stale date'));
      for(const issue of view.issues) assert.ok(view.text.includes(issue.evidence));
      assert.ok(!view.issues.some(x=>x.evidence==='Copyright 2017'));
    });
    await t.test('JavaScript page self-labels reach both view verdicts and the report; hidden labels stay excluded',async()=>{
      const evidence = 'CLIENT PREVIEW Example collection · Please do not send payment';
      const labelled = [];
      const hidden = [];
      for (const config of [desktop,phone]) {
        const visible = await render('/self-label',config);
        assert.equal(visible.state,'complete');
        assert.ok(visible.text.includes(evidence), visible.text);
        assert.ok(visible.issues.some(issue=>issue.kind==='Page self-label' && issue.evidence===evidence),JSON.stringify(visible.issues));
        labelled.push(visible);
        const concealed = await render('/hidden-self-label',config);
        assert.equal(concealed.state,'complete');
        assert.match(concealed.text,/Acme services/);
        assert.doesNotMatch(concealed.text,/CLIENT PREVIEW|Example collection|send payment/);
        assert.equal(concealed.issues.length,0);
        assert.equal(concealed.reviewRequired,false);
        hidden.push(concealed);
      }
      const result = {inputUrl:base+'/self-label',startedAt:labelled[0].attemptedAt,completedAt:labelled[1].renderedAt,browser:browser.version(),flags:[],views:labelled};
      result.presentation = presentResult(result);
      assert.equal(result.presentation.verdict,'Needs a human look');
      assert.ok(result.presentation.views.every(view=>view.verdict==='Needs a human look'));
      assert.ok(result.presentation.views.every(view=>view.notices.some(notice=>notice.evidence===evidence)));
      assert.ok(buildReport(result).includes(`Exact visible text: “${evidence}”`));
      const hiddenPresentation = presentResult({...result,views:hidden});
      assert.equal(hiddenPresentation.verdict,'Looks clean');
      assert.ok(hiddenPresentation.views.every(view=>view.verdict==='Looks clean'));
    });
    await t.test('normal and pointer-transparent fullscreen overlays exclude covered DOM and iframe text',async()=>{
      for (const path of ['/overlay','/pointer-overlay']) {
        const view=await render(path);
        assert.equal(view.state,'complete');
        assert.match(view.text,/Visible overlay message/);
        assert.match(view.text,/Review this overlay/);
        assert.doesNotMatch(view.text,/HIDDEN_UNDER_OVERLAY|HIDDEN_BELOW_OVERLAY|HIDDEN_FRAME_UNDER_OVERLAY/);
        assert.equal(view.reviewRequired,true);
        assert.ok(view.limitations.some(value=>/layer|overlap/i.test(value)));
      }
    });
    await t.test('final URL and final HTTP response',async()=>{const view=await render('/redirect');assert.equal(view.finalUrl,base+'/clean');assert.equal(view.status,200);const missing=await render('/404');assert.equal(missing.status,404);assert.match(missing.text,/404 not found/);});
    await t.test('minor resource 404 is named exactly without blocking clean views or reports', async()=>{
      for (const config of [desktop,phone]) {
        const view=await render('/minor',config);
        assert.equal(view.state,'complete'); assert.equal(view.reviewRequired,false); assert.equal(view.issues.length,0);
        assert.ok(view.diagnostics.some(value=>value.includes(base+'/minor-asset.json') && /404/.test(value)), JSON.stringify(view.diagnostics));
        const report=buildReport({inputUrl:base+'/minor',startedAt:view.attemptedAt,completedAt:view.renderedAt,browser:browser.version(),verdict:'looks clean — automated checks passed.',flags:[],views:[view]});
        assert.match(report,/Looks clean/);
        assert.match(report,/minor-asset\.json/); assert.match(report,/Business identity: needs a human look/);
      }
    });
    await t.test('normal image and identity interpretation caveats remain separate from completed checks', async()=>{
      const view=await render('/image-note'); assert.equal(view.state,'complete'); assert.equal(view.reviewRequired,false); assert.equal(view.issues.length,0);
      assert.ok(view.limitations.some(value=>/no OCR/i.test(value))); assert.ok(view.limitations.some(value=>/Business identity/i.test(value)));
    });
    await t.test('minor broken icon is diagnostic while missing large content image blocks', async()=>{
      const minor=await render('/small-broken-image'); assert.equal(minor.reviewRequired,false); assert.equal(minor.issues.length,0);
      assert.ok(minor.diagnostics.some(value=>value.includes(base+'/missing-icon.png')));
      const material=await render('/large-broken-image'); assert.equal(material.reviewRequired,true);
      assert.ok(material.diagnostics.some(value=>value.includes(base+'/missing-hero.png')));
    });
    await t.test('missing stylesheet, document, and main content remain verdict blocking', async()=>{
      for (const path of ['/missing-style','/404','/missing-main-content','/missing-heading-main','/missing-retry-main']) {
        const view=await render(path); assert.equal(view.reviewRequired,true,path); assert.ok(view.diagnostics.length,path);
      }
    });
    await t.test('an optional loading widget does not hide fully rendered main content', async()=>{
      const view=await render('/optional-loading'); assert.equal(view.reviewRequired,false); assert.equal(view.issues.length,0);
      assert.ok(view.diagnostics.some(value=>value.includes(base+'/missing-content.json')));
    });
    await t.test('blank page has screenshot evidence without invented quote',async()=>{const view=await render('/blank');assert.equal(view.text,'');assert.ok(view.issues.length);assert.ok(!view.issues[0].evidence);});
    await t.test('networkidle timeout is incomplete, with actual error',async()=>{const view=await render('/busy');assert.equal(view.state,'incomplete');assert.equal(view.reviewRequired,true);assert.match(view.error,/Timeout|timeout/);assert.ok(view.screenshot);});
    await t.test('production URL tester blocks private destinations with copyable failure report',async()=>{const result=await testUrl('http://127.0.0.1');assert.ok(result.views.every(x=>x.state==='failed'));assert.match(result.report,/blocked|Private/);assert.equal(result.verdict,'Needs a human look');assert.ok(result.completedAt);});
  } finally {await browser.close();for(const res of pending)res.destroy();await new Promise(resolve=>server.close(resolve));}
});
