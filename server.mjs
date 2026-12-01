import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {testUrl} from './lib/renderer.mjs';

let active = false;
const attempts = new Map();
const assets = new Map([['/', ['index.html', 'text/html; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']], ['/style.css', ['style.css', 'text/css; charset=utf-8']]]);
const headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
const json = (res, status, data) => { res.writeHead(status, {...headers, 'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(data)); };
const server = http.createServer(async (req, res) => {
  req.setTimeout(150000);
  try {
    if (req.method === 'GET' && req.url === '/health') return json(res, 200, {ok: true, renderer: 'Chromium', savesReports: false});
    if (req.method === 'GET' && assets.has(req.url)) {
      const [file, type] = assets.get(req.url);
      const body = await readFile(fileURLToPath(new URL(`./public/${file}`, import.meta.url)));
      res.writeHead(200, {...headers, 'Content-Type': type}); res.end(body); return;
    }
    if (req.method !== 'POST' || req.url !== '/api/test') return json(res, 404, {error: 'Not found.'});
    const allowedOrigins = new Set([process.env.PUBLIC_ORIGIN, `https://${req.headers.host}`, `http://${req.headers.host}`]);
    if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return json(res, 403, {error: 'Cross-origin requests are not allowed.'});
    if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, {error: 'Send a JSON request.'});
    if (active) return json(res, 429, {error: 'A link is being rendered. Please try again in a moment.'});
    let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 4096) return json(res, 413, {error: 'The URL is too long.'}); }
    let input; try { input = JSON.parse(body); } catch { return json(res, 400, {error: 'Invalid request.'}); }
    if (!input || typeof input !== 'object' || typeof input.url !== 'string') return json(res, 400, {error: 'Enter one URL.'});
    // Body consumption yields to other requests; acquire the lock only after it
    // completes, with no await between this check and setting active below.
    if (active) return json(res, 429, {error: 'A link is being rendered. Please try again in a moment.'});
    // A small in-memory abuse limit; no URL, report, or screenshot is logged.
    const source = req.socket.remoteAddress;
    const now = Date.now();
    for (const [key, value] of attempts) if (now - value.start > 3600000) attempts.delete(key);
    const count = attempts.get(source) || {start: now, count: 0};
    if (count.count >= 60) return json(res, 429, {error: 'Hourly render limit reached. Please try later.'});
    count.count++; attempts.set(source, count); active = true;
    try { json(res, 200, await testUrl(input.url)); }
    catch (error) { json(res, 400, {error: `Browser test failed: ${String(error.message).slice(0, 1600)}. No text-only fallback was used.`, failedAt: new Date().toISOString()}); }
    finally { active = false; }
  } catch { if (!res.headersSent) json(res, 500, {error: 'The test could not complete. No text-only fallback was used.'}); else res.end(); }
});
server.requestTimeout = 150000;
server.headersTimeout = 10000;
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Link tester ready. Reports are not saved.'));
process.on('SIGTERM', () => server.close(()=>process.exit(0)));
