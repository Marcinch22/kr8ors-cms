#!/usr/bin/env node
// Dev-only mock of the gateway for clicking through Studio (never served by the gateway).
// Serves packages/shell at / and packages/studio at /studio/, fakes the content API in memory.
// Login: any e-mail; the link counts as opened on the first poll, or type the code 123456.
// Usage: node packages/studio/dev/mock-server.mjs [siteDir] [port]
// MOCK_STATUS=unknown|failed changes what /api/status reports after a publish.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSeed } from './mock-data.mjs';
import { validateEntry } from '../lib/validate.js';
import { slugify } from '../lib/slug.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const studioDir = path.resolve(here, '..');
const shellDir = path.resolve(here, '../../shell');
const siteDir = path.resolve(process.argv[2] ?? path.join(here, '../../../examples/pilot-site'));
const port = Number(process.argv[3] ?? 8791);
const MODE = process.env.MOCK_STATUS ?? 'normal';
const BUILD_MS = 8000;

const { schema, entries, media } = loadSeed(siteDir);
const site = { id: 'pilot', name: 'Kawiarnia Pilot', siteUrl: 'https://example.com/', logoUrl: null, trustNote: null };
const user = { name: 'Anna Kowalska', email: 'anna@kawiarnia-pilot.example' };
const history = new Map();
let head = { commit: sha(), at: Date.now() - 3 * 3600_000 };

function sha() {
  return crypto.randomBytes(20).toString('hex');
}

function versions(c, id) {
  const key = `${c}/${id}`;
  if (!history.has(key)) {
    const current = entries.get(c)?.get(id);
    history.set(key, current ? [{ sha: sha(), date: new Date(head.at).toISOString(), author: 'Kr8ors', message: 'Zmiana', snapshot: structuredClone(current) }] : []);
  }
  return history.get(key);
}

function commit(c, id, value, message) {
  head = { commit: sha(), at: Date.now() };
  const list = versions(c, id);
  if (value) entries.get(c).set(id, structuredClone(value));
  list.unshift({ sha: sha(), date: new Date().toISOString(), author: user.name, message, snapshot: structuredClone(value) });
  return { sha: list[0].sha, commit: head.commit };
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:" });
  res.end(data);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif' };

function serveFile(res, base, rel) {
  const full = path.resolve(base, rel);
  if (!full.startsWith(base) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return send(res, 404, { message: 'Nie ma takiego pliku.' });
  send(res, 200, fs.readFileSync(full), TYPES[path.extname(full)] ?? 'application/octet-stream');
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return {};
  }
}

const collectionOf = (name) => schema.collections.find((c) => c.name === name);
const statusNow = () => {
  if (MODE === 'unknown') return { state: 'unknown', commit: head.commit, updatedAt: null, siteUrl: site.siteUrl };
  const building = Date.now() - head.at < BUILD_MS;
  const state = building ? 'building' : MODE === 'failed' ? 'failed' : 'live';
  return { state, commit: head.commit, updatedAt: new Date(head.at).toISOString(), siteUrl: site.siteUrl };
};

function summary(c, id, value) {
  const d = value.data;
  const image = c.fields.find((f) => f.widget === 'image');
  const date = c.fields.find((f) => f.widget === 'date');
  return { id, title: d[c.identifier] ?? id, date: date ? d[date.name] : undefined, image: image ? d[image.name] || undefined : undefined };
}

// A tile heading "BLAD" makes the mock answer 422 in the gateway's tile format.
function serverCheck(c, body) {
  const errors = Object.entries(validateEntry(c.fields, body.data, body.body)).map(([field, message]) => ({ field, message }));
  (body.data?.sections ?? []).forEach((t, i) => {
    if (t?.heading === 'BLAD') errors.push({ field: 'sections.heading', tile: i, message: `Kafelek ${i + 1}: serwer odrzucił ten nagłówek (test).` });
  });
  return errors;
}

async function entryRoutes(req, res, c, id, tail) {
  const list = entries.get(c.name);
  const current = list.get(id);
  if (!current) return send(res, 404, { message: 'Nie ma takiego wpisu.' });
  const label = `${c.label} „${current.data[c.identifier] ?? id}” (${user.name})`;
  if (req.method === 'GET' && !tail) return send(res, 200, { id, path: `${c.folder}/${id}.${c.extension}`, sha: versions(c.name, id)[0]?.sha, ...current });
  if (req.method === 'GET' && tail === 'history') return send(res, 200, versions(c.name, id).map(({ snapshot, ...v }) => v));
  if (req.method === 'POST' && tail === 'restore') {
    const { sha: wanted } = await readJson(req);
    const version = versions(c.name, id).find((v) => v.sha === wanted);
    if (!version?.snapshot) return send(res, 404, { message: 'Nie ma takiej wersji.' });
    return send(res, 200, commit(c.name, id, version.snapshot, `Przywrócenie: ${label}`));
  }
  if (req.method === 'PUT' && !tail) {
    const body = await readJson(req);
    if (body.sha !== versions(c.name, id)[0]?.sha) return send(res, 409, { message: 'Ktoś zmienił ten wpis w międzyczasie.' });
    const errors = serverCheck(c, body);
    if (errors.length) return send(res, 422, { message: 'Popraw zaznaczone pola.', errors });
    return send(res, 200, commit(c.name, id, { data: body.data, body: body.body }, `Zmiana: ${label}`));
  }
  if (req.method === 'DELETE' && !tail) {
    list.delete(id);
    head = { commit: sha(), at: Date.now() };
    return send(res, 200, { commit: head.commit });
  }
  return send(res, 405, { message: 'Ta operacja nie jest dostępna.' });
}

async function contentRoutes(req, res, parts) {
  const [, , cName, id, tail] = parts;
  if (!cName) {
    return send(res, 200, { site: { name: site.name, siteUrl: site.siteUrl },
      collections: schema.collections.map((c) => ({ name: c.name, label: c.label, icon: c.icon, count: entries.get(c.name).size })) });
  }
  if (cName === 'schema') return send(res, 200, schema);
  const c = collectionOf(cName);
  if (!c) return send(res, 404, { message: 'Nie ma takiej kolekcji.' });
  if (id) return entryRoutes(req, res, c, id, tail);
  if (req.method === 'GET') return send(res, 200, { entries: [...entries.get(c.name)].map(([k, v]) => summary(c, k, v)) });
  const body = await readJson(req);
  const newId = slugify(body.data?.[c.identifier]) || 'wpis';
  if (entries.get(c.name).has(newId)) return send(res, 409, { message: 'Wpis o takim tytule już istnieje.' });
  const errors = serverCheck(c, body);
  if (errors.length) return send(res, 422, { message: 'Popraw zaznaczone pola.', errors });
  return send(res, 201, { id: newId, ...commit(c.name, newId, { data: body.data, body: body.body }, `Nowy wpis: ${c.label} (${user.name})`) });
}

async function mediaRoutes(req, res, url) {
  if (req.method === 'POST') {
    const { filename, contentBase64 } = await readJson(req);
    const name = slugify(String(filename).replace(/\.[^.]+$/, '')) + path.extname(String(filename)).toLowerCase();
    const repoPath = `${schema.media.folder}/${name}`;
    media.set(repoPath, Buffer.from(contentBase64 ?? '', 'base64'));
    head = { commit: sha(), at: Date.now() };
    return send(res, 201, { path: repoPath, commit: head.commit });
  }
  const wanted = url.searchParams.get('path');
  if (!wanted) return send(res, 200, { images: [...media.keys()].map((p) => ({ path: p, name: p.split('/').pop() })) });
  const bytes = media.get(wanted);
  return bytes ? send(res, 200, bytes, TYPES[path.extname(wanted)] ?? 'application/octet-stream') : send(res, 404, { message: 'Nie ma takiego zdjęcia.' });
}

function authRoutes(req, res, key) {
  const pair = { token: `T-${sha()}`, refreshToken: `R-${sha()}`, user };
  switch (key) {
    case 'GET /api/site': return send(res, 200, site);
    case 'GET /api/session': return send(res, 200, { user, site });
    case 'POST /api/auth/start': return send(res, 200, { loginId: 'L1', pollSecret: 'P1' });
    case 'POST /api/auth/verify': return send(res, 200, pair);
    case 'GET /api/auth/poll': return send(res, 200, { status: 'confirmed', ...pair });
    case 'POST /api/auth/logout': return send(res, 200, { ok: true });
    case 'POST /auth/access_token': return send(res, 200, { access_token: pair.token, refresh_token: pair.refreshToken, token_type: 'bearer' });
    default: return false;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (authRoutes(req, res, `${req.method} ${url.pathname}`) !== false) return;
  if (url.pathname.startsWith('/api/')) {
    if (!String(req.headers.authorization ?? '').startsWith('Bearer ')) return send(res, 401, { message: 'Sesja wygasła.' });
    if (parts[1] === 'content') return contentRoutes(req, res, parts);
    if (parts[1] === 'media') return mediaRoutes(req, res, url);
    if (parts[1] === 'status') return send(res, 200, statusNow());
    return send(res, 404, { message: 'Nie ma takiego adresu.' });
  }
  if (parts[0] === 'studio') {
    if (['test', 'dev'].includes(parts[1])) return send(res, 404, { message: 'Nie ma takiego pliku.' });
    return serveFile(res, studioDir, parts.slice(1).join('/'));
  }
  return serveFile(res, shellDir, url.pathname === '/' ? 'index.html' : parts.join('/'));
});

server.listen(port, '127.0.0.1', () => console.log(`Studio mock: http://127.0.0.1:${port}/ (site ${siteDir})`));
