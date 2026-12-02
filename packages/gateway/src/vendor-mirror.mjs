import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/*
 * Sveltia loads fonts and helper libraries from unpkg.com and cdn.jsdelivr.net at runtime. Editors'
 * browsers must not contact those US CDNs (GDPR: the request carries the editor's IP address), so the
 * gateway rewrites those origins to /vendor/<mirror>/ and fetches each file once, server-side, into a
 * disk cache. Only a fixed set of content types is served, so a mirrored package can never deliver
 * HTML or SVG on the CMS origin.
 */
export const MIRRORS = {
  unpkg: { upstream: 'https://unpkg.com', prefix: '/vendor/unpkg' },
  jsdelivr: { upstream: 'https://cdn.jsdelivr.net', prefix: '/vendor/jsdelivr' },
};

const ALLOWED_TYPES = [
  ['application/javascript', 'text/javascript; charset=utf-8'],
  ['text/javascript', 'text/javascript; charset=utf-8'],
  ['text/css', 'text/css; charset=utf-8'],
  ['application/json', 'application/json; charset=utf-8'],
  ['font/woff2', 'font/woff2'],
  ['font/woff', 'font/woff'],
  ['application/wasm', 'application/wasm'],
];
const REWRITABLE = /javascript|css|json/;
const SAFE_PATH = /^[A-Za-z0-9@._+:~=?&%/-]+$/;

/** Replace the CDN origins in a text file with this gateway's mirror paths. */
export function rewriteCdnUrls(text, origin) {
  let out = text;
  for (const { upstream, prefix } of Object.values(MIRRORS)) out = out.split(upstream).join(`${origin}${prefix}`);
  return out;
}

function allowedType(contentType = '') {
  const base = contentType.split(';')[0].trim().toLowerCase();
  return ALLOWED_TYPES.find(([type]) => type === base)?.[1] ?? null;
}

export function createVendorMirror({ cacheDir, fetchImpl = globalThis.fetch }) {
  mkdirSync(cacheDir, { recursive: true });
  const fileFor = (url) => path.join(cacheDir, createHash('sha256').update(url).digest('hex'));

  async function load(url) {
    const file = fileFor(url);
    if (existsSync(`${file}.json`)) {
      return { ...JSON.parse(readFileSync(`${file}.json`, 'utf8')), body: readFileSync(file) };
    }
    const response = await fetchImpl(url, { redirect: 'manual' });
    const location = response.headers.get('location');
    const entry = { status: response.status, location, type: allowedType(response.headers.get('content-type')) };
    // Unversioned URLs redirect to the current version; caching that would hide upgrades, but the
    // Sveltia bundle is pinned, so its URLs are versioned and the redirect target is stable.
    const body = Buffer.from(await response.arrayBuffer());
    if (response.status === 200 && entry.type) {
      writeFileSync(file, body);
      writeFileSync(`${file}.json`, JSON.stringify(entry));
    }
    return { ...entry, body };
  }

  /**
   * Serve /vendor/<mirror>/<rest>. Returns false when the path is not a mirror path.
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawPathWithQuery Path plus query string as received.
   * @param {string} origin Public origin of this gateway, used to rewrite nested CDN URLs.
   */
  async function serve(res, rawPathWithQuery, origin) {
    const mirror = Object.values(MIRRORS).find((m) => rawPathWithQuery.startsWith(`${m.prefix}/`));
    if (!mirror) return false;
    const rest = rawPathWithQuery.slice(mirror.prefix.length);
    if (!SAFE_PATH.test(rest) || rest.includes('..') || rest.includes('//')) return notFound(res);
    const entry = await load(`${mirror.upstream}${rest}`);
    if (entry.status >= 300 && entry.status < 400 && entry.location?.startsWith('/')) {
      res.writeHead(302, { location: `${mirror.prefix}${entry.location}`, 'cache-control': 'public, max-age=3600' });
      res.end();
      return true;
    }
    if (entry.status !== 200 || !entry.type) return notFound(res);
    const body = REWRITABLE.test(entry.type) ? Buffer.from(rewriteCdnUrls(entry.body.toString('utf8'), origin)) : entry.body;
    res.writeHead(200, {
      'content-type': entry.type,
      'content-length': body.length,
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
    return true;
  }

  return { serve };
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ message: 'Nie znaleziono.' }));
  return true;
}
