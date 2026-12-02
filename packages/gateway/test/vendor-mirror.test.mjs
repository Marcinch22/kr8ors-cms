import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createVendorMirror, rewriteCdnUrls } from '../src/vendor-mirror.mjs';

const ORIGIN = 'https://cms.kawiarnia.pl';

function fakeResponse() {
  const res = { status: 0, headers: {}, body: null };
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  res.end = (body) => { res.body = body ? body.toString() : ''; };
  return res;
}

function fakeCdn(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const route = routes[url] ?? { status: 404, type: 'text/plain', body: '' };
    return new Response(route.body ?? '', {
      status: route.status ?? 200,
      headers: { 'content-type': route.type ?? 'text/plain', ...(route.location && { location: route.location }) },
    });
  };
  return { calls, fetchImpl };
}

const newMirror = (fetchImpl) =>
  createVendorMirror({ cacheDir: mkdtempSync(path.join(os.tmpdir(), 'k8-mirror-')), fetchImpl });

test('rewrites CDN origins to the gateway mirror', () => {
  const text = 'a="https://unpkg.com/x@1/i.js";b="https://cdn.jsdelivr.net/fontsource/f.woff2"';
  assert.equal(rewriteCdnUrls(text, ORIGIN), `a="${ORIGIN}/vendor/unpkg/x@1/i.js";b="${ORIGIN}/vendor/jsdelivr/fontsource/f.woff2"`);
});

test('serves a JS file once from the CDN, then from the cache, with nested URLs rewritten', async () => {
  const url = 'https://unpkg.com/lib@1.0.0/index.js';
  const cdn = fakeCdn({ [url]: { type: 'application/javascript', body: 'import "https://unpkg.com/dep@2/x.js";' } });
  const mirror = newMirror(cdn.fetchImpl);
  for (let i = 0; i < 2; i += 1) {
    const res = fakeResponse();
    assert.equal(await mirror.serve(res, '/vendor/unpkg/lib@1.0.0/index.js', ORIGIN), true);
    assert.equal(res.status, 200);
    assert.equal(res.body, `import "${ORIGIN}/vendor/unpkg/dep@2/x.js";`);
  }
  assert.equal(cdn.calls.length, 1);
});

test('refuses HTML and SVG from the CDN so the CMS origin never serves them', async () => {
  const cdn = fakeCdn({
    'https://unpkg.com/evil@1/page.html': { type: 'text/html', body: '<script>alert(1)</script>' },
    'https://unpkg.com/evil@1/pic.svg': { type: 'image/svg+xml', body: '<svg onload="alert(1)"/>' },
  });
  const mirror = newMirror(cdn.fetchImpl);
  for (const p of ['/vendor/unpkg/evil@1/page.html', '/vendor/unpkg/evil@1/pic.svg']) {
    const res = fakeResponse();
    await mirror.serve(res, p, ORIGIN);
    assert.equal(res.status, 404, p);
  }
});

test('keeps redirects inside the mirror and rejects traversal', async () => {
  const cdn = fakeCdn({ 'https://unpkg.com/lib': { status: 302, location: '/lib@1.0.0/index.js' } });
  const mirror = newMirror(cdn.fetchImpl);
  const res = fakeResponse();
  await mirror.serve(res, '/vendor/unpkg/lib', ORIGIN);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/vendor/unpkg/lib@1.0.0/index.js');
  const bad = fakeResponse();
  await mirror.serve(bad, '/vendor/unpkg/../../etc/passwd', ORIGIN);
  assert.equal(bad.status, 404);
  assert.equal(cdn.calls.length, 1);
});
