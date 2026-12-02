import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { HEAD_OID, loginByCode, PILOT_CMS, startGateway, upstreamSince } from './helpers.mjs';
import { runCli } from '../src/cli.mjs';

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(32, 1)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe000104a464946', 'hex'), Buffer.alloc(32, 2)]);
const HOME = 'src/content/pages/home.json';

describe('content API: media, status, history and restore', () => {
  let gw;
  let token;
  before(async () => {
    gw = await startGateway({ statusCacheMs: 0 }, { enforceHead: true });
    ({ token } = await loginByCode(gw));
  });
  after(async () => { await gw.close(); });

  const api = (method, p, body) => gw.request(method, p, { body, headers: { authorization: `Bearer ${token}` } });
  const repo = () => gw.fake.repo;
  const upload = (filename, bytes) => api('POST', '/api/media', { filename, contentBase64: bytes.toString('base64') });

  test('uploads a PNG with a clean name, then picks a free name for the same file', async () => {
    const r = await upload('Ogródek Letni.PNG', PNG);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.path, 'src/assets/uploads/ogrodek-letni.png');
    assert.ok(repo().has('src/assets/uploads/ogrodek-letni.png'));
    assert.equal(repo().commits.get(repo().head).message, 'Zdjęcie: ogrodek-letni.png (Anna Nowak)');
    const again = await upload('ogrodek letni.png', PNG);
    assert.equal(again.json.path, 'src/assets/uploads/ogrodek-letni-2.png');
  });

  test('SVG, wrong magic bytes, bad base64 and files over 10 MB are refused', async () => {
    const from = gw.fake.requests.length;
    assert.equal((await upload('logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 415);
    assert.equal((await upload('zdjecie.png', JPEG)).status, 415);
    assert.equal((await upload('zdjecie.jpg', PNG)).status, 415);
    assert.equal((await api('POST', '/api/media', { filename: 'a.png', contentBase64: '@@@@' })).status, 400);
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
    const r = await upload('duze.png', big);
    assert.equal(r.status, 413);
    assert.match(r.json.message, /10 MB/);
    assert.equal(upstreamSince(gw, from).length, 0);
    assert.equal((await upload('zdjecie.jpg', JPEG)).status, 201);
  });

  test('lists the media folder for the photo picker', async () => {
    const r = await api('GET', '/api/media');
    const paths = r.json.images.map((i) => i.path);
    assert.ok(paths.includes('src/assets/uploads/kawiarnia.png'));
    assert.ok(paths.includes('src/assets/uploads/zdjecie.jpg'));
    assert.deepEqual(r.json.images.find((i) => i.name === 'anna.png'), { path: 'src/assets/uploads/anna.png', name: 'anna.png' });
  });

  test('reads image bytes only for clean image paths under src/', async () => {
    const r = await gw.request('GET', '/api/media?path=src/assets/uploads/ogrodek-letni.png', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'image/png');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
    assert.equal(r.headers['cache-control'], 'private, max-age=300');
    assert.equal(Number(r.headers['content-length']), PNG.length);
    for (const p of ['src/content.config.ts', 'cms/logo.png', 'src/../cms/x.png', '.github/x.png', 'package.json', '/src/a.png']) {
      assert.equal((await api('GET', `/api/media?path=${encodeURIComponent(p)}`)).status, 400, p);
    }
    assert.equal((await api('GET', '/api/media?path=src/assets/uploads/brak.png')).status, 404);
  });

  test('status maps statuses, check runs and deployments to live, building, failed, unknown', async () => {
    const at = (m) => `2026-06-01T12:${String(m).padStart(2, '0')}:00Z`;
    const set = (value) => repo().signals.set(repo().head, value);
    const state = async () => (await api('GET', '/api/status')).json;
    set({});
    const unknown = await state();
    assert.deepEqual({ ...unknown, updatedAt: undefined }, { state: 'unknown', commit: repo().head, updatedAt: undefined, siteUrl: 'https://pilot.test' });
    set({ checkRuns: [{ status: 'in_progress', started_at: at(1) }] });
    assert.equal((await state()).state, 'building');
    set({ deployments: [{ id: 7, created_at: at(1), statuses: [{ state: 'failure', created_at: at(3) }] }],
      statuses: [{ state: 'success', updated_at: at(2) }] });
    assert.equal((await state()).state, 'failed');
    set({ statuses: [{ state: 'success', updated_at: at(5) }],
      checkRuns: [{ status: 'completed', conclusion: 'success', completed_at: at(4) }] });
    const live = await state();
    assert.equal(live.state, 'live');
    assert.equal(live.updatedAt, at(5));
  });

  test('history names the editor from the commit message, else the git author', async () => {
    const page = (await api('GET', '/api/content/pages/home')).json;
    page.data.title = 'Kawiarnia Pilot: nowa wersja';
    assert.equal((await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha })).status, 200);
    const r = await api('GET', '/api/content/pages/home/history');
    assert.equal(r.status, 200);
    assert.equal(r.json[0].author, 'Anna Nowak');
    assert.match(r.json[0].message, /^Zmiana: Strony „Kawiarnia Pilot: nowa wersja”/);
    assert.deepEqual(r.json.at(-1), { sha: HEAD_OID, date: '2026-05-01T08:00:00Z', author: 'Kr8ors', message: 'Pierwsza wersja strony' });
  });

  test('restore makes a new commit with the old text and Polish time in the message', async () => {
    const original = repo().commits.get(HEAD_OID).files.get(HOME).bytes.toString('utf8');
    const before = repo().head;
    const r = await api('POST', '/api/content/pages/home/restore', { sha: HEAD_OID });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.notEqual(repo().head, before);
    assert.equal(repo().text(HOME), original);
    assert.equal(repo().commits.get(repo().head).message,
      'Przywrócenie: Strony „Kawiarnia Pilot: kawa i ciasta w sercu miasta” z 2026-05-01 10:00 (Anna Nowak)');
    assert.equal((await api('POST', '/api/content/pages/home/restore', { sha: 'f'.repeat(40) })).status, 404);
    assert.equal((await api('POST', '/api/content/pages/home/restore', { sha: 'main' })).status, 400);
  });

  test('restoring a version that no longer passes the guard is refused', async () => {
    const broken = JSON.parse(repo().text(HOME));
    broken.title = 'X'.repeat(71);
    const bad = repo().write(HOME, `${JSON.stringify(broken, null, 2)}\n`, 'Zmiana z zewnątrz');
    const page = (await api('GET', '/api/content/pages/home')).json;
    page.data.title = 'Poprawny tytuł';
    assert.equal((await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha })).status, 200);
    const head = repo().head;
    const r = await api('POST', '/api/content/pages/home/restore', { sha: bad.oid });
    assert.equal(r.status, 422);
    assert.equal(r.json.errors[0].field, 'title');
    assert.equal(repo().head, head);
  });
});

describe('content API: site without studio.json', () => {
  let gw;
  let cmsCopy;
  before(async () => {
    gw = await startGateway();
    cmsCopy = mkdtempSync(path.join(os.tmpdir(), 'k8-cms-'));
    cpSync(PILOT_CMS, cmsCopy, { recursive: true, filter: (src) => !src.endsWith('studio.json') });
    runCli(['site', 'update-rules', 'pilot', '--from', cmsCopy], gw.env);
    gw.gateway.ctx.registry.reload();
  });
  after(async () => {
    await gw.close();
    rmSync(cmsCopy, { recursive: true, force: true });
  });

  test('answers 404 with the contract message', async () => {
    const { token } = await loginByCode(gw);
    const r = await gw.request('GET', '/api/content', { headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.status, 404);
    assert.equal(r.json.message, 'Edytor nie jest jeszcze włączony dla tej strony.');
  });
});
