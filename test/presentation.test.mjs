import test from 'node:test';
import assert from 'node:assert/strict';
import {presentResult} from '../lib/presentation.mjs';
import {buildReport} from '../lib/analyze.mjs';

const timestamp = '2026-11-28T18:00:00.000Z';
const jargon = /\b(?:console|render(?:ed|ing|s)?|DOM|redirect(?:ed|ing|s)?|status code|HTTP)\b/i;
function fixture() {
  return {
    inputUrl: 'https://example.com/', startedAt: timestamp, completedAt: timestamp,
    browser: '159.0.8154.6', flags: [],
    views: ['desktop', 'phone'].map(name => ({
      name, viewport: name === 'desktop' ? {width:1440,height:1000} : {width:390,height:844},
      state:'complete', attemptedAt:timestamp, renderedAt:timestamp, finalUrl:'https://example.com/',
      status:200, title:'Example business', text:'We create personal gifts for your family.',
      screenshot:'data:image/png;base64,cGl4ZWxz', issues:[], diagnostics:[], blockingDiagnostics:[],
      limitations:['Business identity: needs a human look. Compare the visible business name with the intended business; a URL alone does not prove identity.'],
      reviewRequired:false, headings:['Example business'], stats:{images:0,brokenImages:0,canvas:0}
    }))
  };
}
function prepare(result) {
  result.presentation=presentResult(result);
  result.verdict=result.presentation.verdict;
  result.reason=result.presentation.reason;
  return result;
}
function ownedCopy(p) {
  return [p.verdict,p.reason,...p.flags.flatMap(x=>[x.kind,x.message]),...p.views.flatMap(v=>[v.loadSummary,v.verdict,v.reason,...v.notices.flatMap(x=>[x.kind,x.message]),...v.humanChecks.flatMap(x=>[x.kind,x.message])])].join('\n');
}

test('a clean page has one plain verdict and a separate standing business check',()=>{
  const result=prepare(fixture()), p=result.presentation;
  assert.equal(p.verdict,'Looks clean'); assert.ok(p.reason.trim());
  assert.doesNotMatch(ownedCopy(p),jargon);
  for(const v of p.views) { assert.equal(v.verdict,'Looks clean'); assert.match(v.loadSummary,/loads fine/i); assert.ok(v.humanChecks.length); }
});

test('a missing tab icon explains customer impact and keeps its exact technical evidence below',()=>{
  const result=fixture();
  const diagnostic='Console error: Failed to load resource: the server responded with a status of 404 () — https://example.com/favicon.ico:1:1';
  result.views[0].diagnostics.push(diagnostic); prepare(result);
  assert.equal(result.verdict,'Looks clean'); assert.doesNotMatch(ownedCopy(result.presentation),jargon);
  const notes=result.presentation.views[0].notices.map(x=>x.message).join('\n');
  assert.match(notes,/little (?:tab )?icon|icon.*browser tab/i); assert.match(notes,/does not stop|still (?:loads|works)|keeps working/i);
  assert.ok(result.presentation.developerDetails.includes(diagnostic));
  assert.ok(result.presentation.developerDetails.includes('https://example.com/favicon.ico'));
});

test('technical errors never become the business-facing failure explanation',()=>{
  const result=fixture();
  Object.assign(result.views[0],{state:'failed',status:null,text:'',screenshot:null,finalUrl:null,renderedAt:null,error:'page.goto: net::ERR_CONNECTION_REFUSED',reviewRequired:true});
  prepare(result); assert.equal(result.verdict,'Needs a human look');
  assert.doesNotMatch(ownedCopy(result.presentation),jargon); assert.doesNotMatch(ownedCopy(result.presentation),/ERR_CONNECTION_REFUSED|page\.goto/);
  assert.ok(result.presentation.developerDetails.includes('page.goto: net::ERR_CONNECTION_REFUSED'));
});

test('a different destination is explained plainly without changing address evidence',()=>{
  const result=fixture(); const address='https://other.example.org/';
  result.flags.push({kind:'Different domain',message:'Entered example.com; landed on example.org.',evidence:address});
  result.views.forEach(v=>v.finalUrl=address); prepare(result);
  assert.equal(result.verdict,'Needs a human look'); assert.doesNotMatch(ownedCopy(result.presentation),jargon);
  assert.ok(result.presentation.flags.some(flag=>flag.evidence===address));
  assert.match(result.presentation.flags.map(x=>x.message).join('\n'),/different page|somewhere else/i);
});

test('visible issue quotes and page words are preserved even when they contain technical words',()=>{
  const result=fixture(); const quote='404 Not Found — this page has moved.';
  result.views[0].issues=[{kind:'Visible error',message:'The rendered page contains an error message.',evidence:quote}];
  result.views[0].text=`Business page\n${quote}`; prepare(result);
  assert.equal(result.verdict,'Needs a human look'); assert.doesNotMatch(ownedCopy(result.presentation),jargon);
  assert.ok(result.presentation.views[0].notices.some(x=>x.evidence===quote));
  const report=buildReport(result); assert.ok(report.includes(quote)); assert.ok(report.includes(result.views[0].text));
});

test('the copied report is plain above a final developer section, with timestamps and facts retained',()=>{
  const result=prepare(fixture());
  const report=buildReport(result), marker=/details for a developer/i.exec(report);
  assert.ok(marker,'Report needs a final developer section');
  const main=report.slice(0,marker.index), developer=report.slice(marker.index);
  assert.doesNotMatch(main,jargon); assert.match(main,/Looks clean/); assert.ok(main.includes(timestamp));
  assert.match(developer,/200/); assert.ok(developer.includes(result.browser));
  assert.ok(developer.includes('1440')); assert.ok(developer.includes('390'));
  assert.doesNotMatch(report,/cGl4ZWxz/,'Image pixels must not flood the copied text');
});

test('a failed stylesheet explains the changed customer view and retains the exact failed address',()=>{
  const result=fixture();
  const diagnostic='Resource HTTP 404 (stylesheet): https://example.com/theme.css';
  result.views[0].diagnostics=[diagnostic]; result.views[0].blockingDiagnostics=[diagnostic]; result.views[0].reviewRequired=true;
  prepare(result); assert.equal(result.verdict,'Needs a human look'); assert.doesNotMatch(ownedCopy(result.presentation),jargon);
  assert.match(result.presentation.views[0].notices.map(x=>x.message).join('\n'),/layout|styling|appearance|look wrong|page looks|look as intended/i);
  assert.ok(result.presentation.developerDetails.includes(diagnostic));
});

test('a visible error message does not turn a completed opening into an unobserved load failure',()=>{
  const result=fixture(); const quote='Something went wrong. Please try again.';
  result.views[0].issues=[{kind:'Visible error',message:'The rendered page contains an error message.',evidence:quote}];
  prepare(result); assert.equal(result.verdict,'Needs a human look');
  assert.doesNotMatch(result.presentation.views[0].loadSummary,/did not load|could not open/i);
  assert.ok(result.presentation.views[0].notices.some(x=>x.evidence===quote));
});

test('background icon notes do not claim a failed page works',()=>{
  const result=fixture();
  Object.assign(result.views[0],{state:'failed',status:null,text:'',screenshot:null,finalUrl:null,renderedAt:null,error:'net::ERR_TIMED_OUT',reviewRequired:true,diagnostics:['Resource HTTP 404: https://example.com/favicon.ico']});
  prepare(result); const message=result.presentation.views[0].notices.map(x=>x.message).join('\n');
  assert.doesNotMatch(message,/page still (?:loaded|opened|works)|page kept working|did not stop the page working/i);
});
