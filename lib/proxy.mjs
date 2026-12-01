import http from 'node:http';
import net from 'node:net';
import {lookup} from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

export function normalizeUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('Enter one URL, up to 2,048 characters.');
  const value = raw.trim();
  if (!value || /\s/.test(value)) throw new Error('Enter one URL with no spaces or line breaks.');
  const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only public HTTP and HTTPS pages can be rendered.');
  if (url.username || url.password) throw new Error('URLs containing credentials are not supported.');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('Only standard web ports 80 and 443 are supported.');
  return url.href;
}

export function publicAddress(address) {
  try {
    let parsed = ipaddr.parse(address);
    if (parsed.kind() === 'ipv6' && parsed.isIPv4MappedAddress()) parsed = parsed.toIPv4Address();
    return parsed.range() === 'unicast';
  } catch { return false; }
}

export async function resolvePublic(hostname, resolver = lookup) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || /\.(localhost|local|internal|home|lan|test|invalid)$/.test(host)) throw new Error('Private or local destinations are blocked.');
  const results = net.isIP(host) ? [{address: host, family: net.isIP(host)}] : await resolver(host, {all: true, verbatim: true});
  if (!results.length || results.some(item => !publicAddress(item.address))) throw new Error('Private, reserved, or mixed public/private DNS destinations are blocked.');
  return results[0];
}

// DNS is checked for every connection and the selected public IP is pinned to
// the socket. Chromium never resolves and reconnects to an unchecked address.
export async function createSafeProxy(onBlocked = () => {}) {
  const sockets = new Set();
  let transferred = 0;
  let stopped = false;
  const stop = () => { stopped = true; for (const socket of sockets) socket.destroy(); };
  const track = socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.setTimeout(30000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', chunk => { transferred += chunk.length; if (transferred > 64 * 1024 * 1024) { onBlocked('Page exceeded the 64 MB network limit.'); stop(); } });
  };
  const deny = (res, reason) => { onBlocked(reason); if (!res.destroyed) res.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); };
  const server = http.createServer(async (req, res) => {
    try {
      if (stopped) throw new Error('Network limit reached.');
      const target = new URL(normalizeUrl(req.url));
      if (target.protocol !== 'http:') throw new Error('Unsupported proxy request.');
      const resolved = await resolvePublic(target.hostname);
      const headers = {...req.headers, host: target.host};
      delete headers['proxy-authorization']; delete headers['proxy-connection'];
      const upstream = http.request({hostname: resolved.address, family: resolved.family, port: Number(target.port || 80), method: req.method, path: target.pathname + target.search, headers, timeout: 25000}, response => {
        res.writeHead(response.statusCode, response.headers); response.pipe(res);
      });
      upstream.on('socket', track);
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      upstream.on('timeout', () => upstream.destroy());
      req.pipe(upstream);
    } catch (error) { onBlocked(error.message); res.writeHead(403); res.end('Destination blocked by public-web policy.'); }
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {}); });
  server.on('connect', async (req, client, head) => {
    try {
      if (stopped) throw new Error('Network limit reached.');
      const target = new URL(`https://${req.url}`);
      if ((target.port || '443') !== '443' || target.username || target.password) throw new Error('Only standard HTTPS destinations are supported.');
      const resolved = await resolvePublic(target.hostname);
      if (client.destroyed || stopped) return;
      const upstream = net.connect({host: resolved.address, family: resolved.family, port: 443});
      track(upstream);
      upstream.once('connect', () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head.length) upstream.write(head); client.pipe(upstream); upstream.pipe(client); });
      upstream.once('error', () => deny(client, 'A public HTTPS connection failed.'));
      client.once('close', () => upstream.destroy());
    } catch (error) { deny(client, error.message); }
  });
  server.on('upgrade', (req, socket) => deny(socket, 'Unencrypted WebSocket connection blocked.'));
  server.on('clientError', (_, socket) => socket.destroy());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {url: `http://127.0.0.1:${server.address().port}`, close: async () => { stop(); await new Promise(resolve => server.close(resolve)); }};
}
