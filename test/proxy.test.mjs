import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {normalizeUrl, publicAddress, resolvePublic, createSafeProxy} from '../lib/proxy.mjs';

test('one ordinary public URL is normalized without losing its path or query', () => {
  assert.equal(normalizeUrl(' example.com/about?x=1#team '), 'https://example.com/about?x=1#team');
  assert.equal(normalizeUrl('HTTPS://EXAMPLE.COM:443/'), 'https://example.com/');
  assert.equal(normalizeUrl('http://example.com:80/'), 'http://example.com/');
});

test('credentials, multiple URLs, malformed input, and non-web protocols are rejected', () => {
  const invalid = [
    null, {}, ['https://example.com'], '', '   ', 'a'.repeat(2049),
    'https://user:secret@example.com/', 'https://user@example.com/',
    'https://example.com https://other.example/', 'https://example.com\nhttps://other.example/',
    'javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd', 'ftp://example.com/',
    'mailto:user@example.com', 'ws://example.com/', 'https://example.com:8080/', 'https://'
  ];
  for (const value of invalid) assert.throws(() => normalizeUrl(value), undefined, JSON.stringify(value));
});

test('only global unicast addresses are eligible for browser connections', () => {
  for (const address of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(publicAddress(address), true, address);
  }
  for (const address of [
    '127.0.0.1', '127.1', '0.0.0.0', '10.0.0.1', '172.16.0.1', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1',
    '198.18.0.1', '224.0.0.1', '255.255.255.255', '240.0.0.1',
    '::', '::1', 'fc00::1', 'fd00::1', 'fe80::1', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::ffff:169.254.169.254',
    '300.1.1.1', 'not-an-ip'
  ]) assert.equal(publicAddress(address), false, address);
});

test('private destination names and IP literals never reach a DNS resolver', async () => {
  let lookups = 0;
  const resolver = async () => { lookups++; return [{address: '8.8.8.8', family: 4}]; };
  for (const host of ['localhost', 'service.local', 'db.internal', 'host.lan', 'router.home', 'name.test', 'name.invalid', '127.0.0.1', '[::1]', '[::ffff:127.0.0.1]']) {
    await assert.rejects(resolvePublic(host, resolver), /blocked/);
  }
  assert.equal(lookups, 0);
});

test('DNS selection validates every answer before returning a pinned public address', async () => {
  const first = {address: '8.8.8.8', family: 4};
  const resolver = async (host, options) => {
    assert.equal(host, 'business.example');
    assert.deepEqual(options, {all: true, verbatim: true});
    return [first, {address: '1.1.1.1', family: 4}];
  };
  assert.deepEqual(await resolvePublic('Business.Example', resolver), first);
  for (const records of [[], [{address: '10.0.0.1', family: 4}], [first, {address: '127.0.0.1', family: 4}], [first, {address: '::ffff:192.168.0.1', family: 6}]]) {
    await assert.rejects(resolvePublic('business.example', async () => records), /blocked/);
  }
});

test('a later DNS answer is revalidated so a public-to-private rebind is rejected', async () => {
  let calls = 0;
  const rebindingResolver = async () => [{address: ++calls === 1 ? '8.8.8.8' : '169.254.169.254', family: 4}];
  assert.equal((await resolvePublic('changing.example', rebindingResolver)).address, '8.8.8.8');
  await assert.rejects(resolvePublic('changing.example', rebindingResolver), /blocked/);
  assert.equal(calls, 2);
});

test('literal public IPs are validated directly and DNS errors propagate', async () => {
  assert.deepEqual(await resolvePublic('[2606:4700:4700::1111]', () => { throw new Error('DNS must not run'); }), {address: '2606:4700:4700::1111', family: 6});
  await assert.rejects(resolvePublic('missing.example', async () => { throw new Error('getaddrinfo ENOTFOUND missing.example'); }), /ENOTFOUND/);
});

test('actual proxy refuses private HTTP requests before creating an upstream connection', async () => {
  const blocks = [];
  const proxy = await createSafeProxy(message => blocks.push(message));
  try {
    const address = new URL(proxy.url);
    const result = await new Promise((resolve, reject) => {
      const request = http.request({hostname: address.hostname, port: address.port, path: 'http://127.0.0.1/private', method: 'GET', timeout: 3000}, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({status: response.statusCode, body}));
      });
      request.on('error', reject);
      request.on('timeout', () => request.destroy(new Error('Local proxy test timed out')));
      request.end();
    });
    assert.equal(result.status, 403);
    assert.match(result.body, /blocked/);
    assert.ok(blocks.some(message => /blocked/.test(message)));
  } finally { await proxy.close(); }
});

test('actual proxy refuses a private HTTPS CONNECT tunnel', async () => {
  const blocks = [];
  const proxy = await createSafeProxy(message => blocks.push(message));
  try {
    const address = new URL(proxy.url);
    const status = await new Promise((resolve, reject) => {
      const request = http.request({hostname: address.hostname, port: address.port, path: '[::ffff:127.0.0.1]:443', method: 'CONNECT', timeout: 3000});
      request.on('connect', (response, socket) => { socket.destroy(); resolve(response.statusCode); });
      request.on('error', reject);
      request.on('timeout', () => request.destroy(new Error('Local CONNECT test timed out')));
      request.end();
    });
    assert.equal(status, 403);
    assert.ok(blocks.some(message => /blocked/.test(message)));
  } finally { await proxy.close(); }
});
