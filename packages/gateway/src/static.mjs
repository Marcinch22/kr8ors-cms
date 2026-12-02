import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rewriteCdnUrls } from './vendor-mirror.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/*
 * Why each CSP source is there (checked in the Sveltia 5.1.0 bundle):
 * - No eval or new Function in the bundle, so script-src needs no 'unsafe-eval'.
 * - No CDN hosts: Sveltia's runtime downloads from unpkg.com and cdn.jsdelivr.net (UI strings,
 *   fonts, helper libraries) are rewritten to the gateway's /vendor/ mirror (vendor-mirror.mjs).
 * - 'unsafe-inline' in style-src: Svelte injects component CSS as <style> elements at runtime.
 * - blob: for image previews and the PDF worker.
 */
export const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://avatars.githubusercontent.com https://raw.githubusercontent.com",
  "font-src 'self'",
  "connect-src 'self' https://www.githubstatus.com",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const COMMON = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

export function htmlHeaders() {
  return { ...COMMON, 'content-security-policy': HTML_CSP, 'cache-control': 'no-cache',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()' };
}

/** Folder of the Sveltia browser bundle. The package exports only ".", so resolve it and step out. */
export function sveltiaDistDir() {
  const entry = createRequire(import.meta.url).resolve('@sveltia/cms');
  return path.join(path.dirname(entry), '..', 'dist');
}

export const defaultShellDir = () => fileURLToPath(new URL('../../shell/', import.meta.url));

/**
 * Static file server for the shell (top-level files only, listed once at start) and the Sveltia
 * bundle under /vendor/sveltia-cms/.
 */
export function createStatic({ shellDir = defaultShellDir(), vendorDir = sveltiaDistDir() } = {}) {
  const shellFiles = new Set(readdirSync(shellDir).filter((f) => statSync(path.join(shellDir, f)).isFile()));
  const rewritten = new Map();
  const send = (res, file, cacheControl, method, origin) => {
    const ext = path.extname(file).toLowerCase();
    const type = TYPES[ext] ?? 'application/octet-stream';
    let body = readFileSync(file);
    if (origin && (ext === '.js' || ext === '.css')) {
      const key = `${origin}|${file}`;
      if (!rewritten.has(key)) rewritten.set(key, Buffer.from(rewriteCdnUrls(body.toString('utf8'), origin)));
      body = rewritten.get(key);
    }
    const headers = ext === '.html' ? htmlHeaders() : { ...COMMON, 'cache-control': cacheControl };
    res.writeHead(200, { ...headers, 'content-type': type, 'content-length': body.length });
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  };
  return {
    hasShell: (name) => shellFiles.has(name),
    /** Serve a shell file by name; false when there is no such file. */
    shell(res, name, method = 'GET') {
      if (!shellFiles.has(name)) return false;
      return send(res, path.join(shellDir, name), 'no-cache', method);
    },
    /** Serve /vendor/sveltia-cms/<rel>; false when the file is missing or outside the bundle. */
    vendor(res, rel, method = 'GET', origin = null) {
      const segments = rel.split('/');
      if (segments.some((s) => !/^[A-Za-z0-9_.-]+$/.test(s) || s.startsWith('.'))) return false;
      const file = path.join(vendorDir, ...segments);
      if (!file.startsWith(vendorDir + path.sep) || !existsSync(file) || !statSync(file).isFile()) return false;
      // The bundle is pinned to one version, so browsers may keep it for a day.
      return send(res, file, 'public, max-age=86400', method, origin);
    },
  };
}

const y = (value) => JSON.stringify(String(value));

/** CMS config: the registry copy plus the backend block that points Sveltia at this gateway. */
export function buildConfigYml(site, origin) {
  const lines = [
    '# Backend block injected by the Kr8ors CMS gateway.',
    'backend:',
    '  name: github',
    `  repo: ${y(site.repo)}`,
    `  branch: ${y(site.branch)}`,
    `  api_root: ${y(`${origin}/github`)}`,
    `  graphql_api_root: ${y(`${origin}/github/graphql`)}`,
    `  base_url: ${y(origin)}`,
    '  auth_endpoint: auth/authorize',
    `app_title: ${y(site.name)}`,
  ];
  if (site.siteUrl) lines.push(`site_url: ${y(site.siteUrl)}`, `display_url: ${y(site.siteUrl)}`);
  if (site.logoUrl) lines.push('logo:', `  src: ${y(site.logoUrl)}`);
  return `${lines.join('\n')}\n${site.configYml}`;
}
