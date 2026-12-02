#!/usr/bin/env node
// Demo of the editor for a site, without login or GitHub: Sveltia's in-browser test repository is
// seeded with the site's content, so a client can try editing and nothing reaches the live site.
// Usage: node scripts/demo-server.mjs [siteDir] [port]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import yaml from 'js-yaml';

import { generate } from '../packages/astro-sync/src/index.mjs';
import { createStatic } from '../packages/gateway/src/static.mjs';
import { createVendorMirror } from '../packages/gateway/src/vendor-mirror.mjs';

const siteDir = path.resolve(process.argv[2] ?? 'examples/pilot-site');
const port = Number(process.argv[3] ?? 4410);
const origin = `http://127.0.0.1:${port}`;
const vendor = createStatic();
const mirror = createVendorMirror({ cacheDir: path.resolve('data/vendor-cache') });
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.yml': 'application/yaml', '.png': 'image/png', '.md': 'text/markdown', '.html': 'text/html', '.css': 'text/css', '.map': 'application/json' };

const { config, manifest } = generate(siteDir, { write: false });
const demoConfig = { backend: { name: 'test-repo' }, ...config };
const seedFiles = [...manifest.collections.map((c) => c.folder), manifest.media.folder].flatMap((folder) => listFiles(folder));

function listFiles(rel) {
  const full = path.join(siteDir, rel);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(`${rel}/${e.name}`) : [`${rel}/${e.name}`]);
}

const page = `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Demo edycji strony</title>
<link rel="cms-config-url" type="application/yaml" href="/config.yml">
<link rel="cms-seed-url" href="/seed/manifest.json">
<script src="/demo-prefs.js"></script>
<script src="/vendor/sveltia-cms/sveltia-cms.js"></script>
</head><body></body></html>`;
// Polish UI from the first visit; Sveltia reads this preference before rendering.
// Polish UI from the first visit; Sveltia reads this preference before rendering.
const prefsScript = `try { const k = 'sveltia-cms.prefs'; const p = JSON.parse(localStorage.getItem(k) || '{}'); p.locale = 'pl'; localStorage.setItem(k, JSON.stringify(p)); } catch {}`;

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function serveFile(res, base, rel) {
  const full = path.resolve(base, rel);
  if (!full.startsWith(path.resolve(base)) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    return send(res, 404, 'text/plain', 'Not found');
  }
  send(res, 200, TYPES[path.extname(full)] ?? 'application/octet-stream', fs.readFileSync(full));
}

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '/index.html') return send(res, 200, 'text/html; charset=utf-8', page);
  if (p === '/demo-prefs.js') return send(res, 200, 'text/javascript', prefsScript);
  if (p === '/config.yml') return send(res, 200, 'application/yaml; charset=utf-8', yaml.dump(demoConfig));
  if (p === '/seed/manifest.json') return send(res, 200, 'application/json', JSON.stringify({ files: seedFiles }));
  if (p.startsWith('/seed/') && seedFiles.includes(p.slice(6))) return serveFile(res, siteDir, p.slice(6));
  if (p.startsWith('/vendor/sveltia-cms/') && vendor.vendor(res, p.slice('/vendor/sveltia-cms/'.length), req.method, origin)) return undefined;
  if (p.startsWith('/vendor/')) return mirror.serve(res, req.url, origin).then((served) => served || send(res, 404, 'text/plain', 'Not found'));
  return send(res, 404, 'text/plain', 'Not found');
}).listen(port, '127.0.0.1', () => {
  console.log(`Demo: http://127.0.0.1:${port}/ (${seedFiles.length} files from ${siteDir})`);
});
