import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXPIRED_ERROR, GENERIC_ERROR, NETWORK_ERROR, createApi, historyList, serverFieldErrors } from '../api-client.js';
import { homeStatusLine, publishPhase, publishText } from '../lib/status-text.js';
import { watchPublish } from '../lib/publish-watch.js';

const studioDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, blob: async () => 'BLOB' });

test('api client sends the Bearer token and retries once after 401 with a refreshed token', async () => {
  const calls = [];
  let token = 'old';
  let refreshes = 0;
  const api = createApi({
    getToken: () => token,
    refresh: async () => { refreshes += 1; token = 'new'; return 'new'; },
    fetchImpl: async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization, body: init.body });
      return init.headers.Authorization === 'Bearer old' ? reply(401, { message: 'x' }) : reply(200, { ok: 1 });
    },
  });
  const [a, b] = await Promise.all([api.entries('blog'), api.save('pages', 'home', { sha: 's' })]);
  assert.deepEqual(a, { ok: true, status: 200, data: { ok: 1 } });
  assert.equal(b.ok, true);
  assert.equal(refreshes, 1, 'parallel 401s share one refresh');
  assert.deepEqual(calls.map((c) => c.auth), ['Bearer old', 'Bearer old', 'Bearer new', 'Bearer new']);
  assert.equal(calls[1].url, '/api/content/pages/home');
  assert.equal(calls[1].body, '{"sha":"s"}');
});

test('api client: expired session, Polish network error, gateway message, 5xx', async () => {
  const expired = createApi({ getToken: () => 't', refresh: async () => null, fetchImpl: async () => reply(401, {}) });
  assert.deepEqual(await expired.content(), { ok: false, status: 401, message: EXPIRED_ERROR, expired: true });
  const offline = createApi({ getToken: () => 't', fetchImpl: async () => { throw new TypeError('down'); } });
  assert.deepEqual(await offline.status(), { ok: false, status: 0, message: NETWORK_ERROR });
  const conflict = createApi({ fetchImpl: async () => reply(409, { message: 'Plik się zmienił.' }) });
  assert.equal((await conflict.entry('a', 'b')).message, 'Plik się zmienił.');
  const broken = createApi({ fetchImpl: async () => reply(500, { message: 'stack' }) });
  assert.equal((await broken.content()).message, GENERIC_ERROR);
  const blob = createApi({ fetchImpl: async (url) => { assert.equal(url, '/api/media?path=src%2Fa%20b.png'); return reply(200); } });
  assert.deepEqual(await blob.mediaBlob('src/a b.png'), { ok: true, status: 200, data: 'BLOB' });
});

test('server field errors and history answers are normalised', () => {
  assert.deepEqual(serverFieldErrors({ errors: [
    { field: 'sections[1].heading', message: 'A' },
    { field: '/sections/2/image', message: 'B' },
    { field: 'title', message: 'C' },
    { field: 'title', message: 'D' },
    { field: 'sections.heading', tile: 0, message: 'Kafelek 1 (Baner główny): E' },
  ] }), { 'sections.1.heading': 'A', 'sections.2.image': 'B', title: 'C', 'sections.0.heading': 'Kafelek 1 (Baner główny): E' });
  assert.deepEqual(serverFieldErrors(null), {});
  assert.deepEqual(historyList([{ sha: 'a' }]), [{ sha: 'a' }]);
  assert.deepEqual(historyList({ history: [{ sha: 'b' }] }), [{ sha: 'b' }]);
  assert.deepEqual(historyList('x'), []);
});

test('status texts follow the contract', () => {
  assert.equal(publishPhase({ state: 'building', commit: 'aaa' }, 'bbb'), 'building');
  assert.equal(publishPhase({ state: 'live', commit: 'abc123' }, 'abc123'), 'live');
  assert.equal(publishPhase({ state: 'live', commit: 'old' }, 'abc123'), 'building', 'older commit still live');
  assert.equal(publishPhase({ state: 'failed', commit: 'abc123' }, 'abc'), 'failed');
  assert.equal(publishPhase({ state: 'unknown' }, 'abc'), 'unknown');
  assert.equal(publishText('live'), 'Na żywo');
  assert.equal(publishText('failed'), 'Zmiana nie weszła. Poprzednia wersja działa.');
  assert.equal(publishText('unknown'), 'Zapisano. Strona zaktualizuje się w ciągu kilku minut.');
  const now = Date.parse('2026-12-02T12:00:00Z');
  assert.deepEqual(homeStatusLine({ state: 'live', updatedAt: '2026-12-02T11:55:00Z' }, now),
    { tone: 'ok', text: 'Strona działa, ostatnia zmiana 5 min temu' });
  assert.equal(homeStatusLine({ state: 'building' }).text, 'Strona się buduje');
  assert.equal(homeStatusLine(null).tone, 'none');
});

function fakeClock() {
  let time = 0;
  let pending = null;
  return {
    now: () => time,
    schedule: (fn, ms) => { pending = { fn, at: time + ms }; return 1; },
    cancel: () => { pending = null; },
    async step() { const job = pending; pending = null; time = job.at; await job.fn(); },
    hasPending: () => pending !== null,
  };
}

test('watchPublish polls until our commit is live, then stops', async () => {
  const clock = fakeClock();
  const answers = [
    { ok: false, status: 0 },
    { ok: true, data: { state: 'building', commit: 'c2' } },
    { ok: true, data: { state: 'live', commit: 'c2' } },
  ];
  const phases = [];
  watchPublish({ getStatus: async () => answers.shift(), commit: 'c2', onPhase: (p) => phases.push(p), ...clock });
  for (let i = 0; i < 3; i += 1) await clock.step();
  assert.deepEqual(phases, ['saved', 'building', 'live']);
  assert.equal(clock.hasPending(), false);
});

test('watchPublish gives up after 10 minutes with the honest text', async () => {
  const clock = fakeClock();
  const phases = [];
  watchPublish({
    getStatus: async () => ({ ok: true, data: { state: 'building', commit: 'c' } }),
    commit: 'c', onPhase: (p) => phases.push(p), ...clock,
  });
  for (let i = 0; i < 120; i += 1) await clock.step();
  assert.equal(phases.at(-1), 'timeout');
  assert.equal(clock.hasPending(), false);
});

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test('house style: no em dashes, files under 300 lines, no CDN or bare imports', () => {
  for (const file of files(studioDir)) {
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes(String.fromCharCode(0x2014)), false, `em dash in ${file}`);
    assert.ok(text.split('\n').length <= 300, `${file} is over 300 lines`);
    if (!file.endsWith('.js') || file.includes(`${join('studio', 'dev')}`)) continue;
    assert.doesNotMatch(text, /https?:\/\/(unpkg|cdn|esm\.sh)/, `CDN in ${file}`);
    assert.doesNotMatch(text, /from\s*["']preact|from\s*["']htm/, `bare import in ${file}`);
  }
});

test('UI modules import in Node without a DOM', async () => {
  await import('../app.js');
});
