import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRefresher, refreshTokens } from '../login-flow.js';

const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const reply = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('advanced page keeps the Sveltia boot; the main page loads Studio', () => {
  const index = readFileSync(join(shellDir, 'index.html'), 'utf8');
  const advanced = readFileSync(join(shellDir, 'advanced.html'), 'utf8');
  assert.match(index, /id="k8-app"/);
  assert.match(advanced, /src="\/advanced\.js"/);
  assert.match(readFileSync(join(shellDir, 'advanced.js'), 'utf8'), /sveltia-cms\.js/);
  const shell = readFileSync(join(shellDir, 'shell.js'), 'utf8');
  assert.match(shell, /import\('\/studio\/app\.js'\)/);
  assert.doesNotMatch(shell, /sveltia-cms\.js|loadSveltia/);
});

test('refreshTokens posts the refresh token and reads the OAuth-style answer', async () => {
  const seen = [];
  const ok = await refreshTokens('R1', {
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return reply(200, { access_token: 'T2', refresh_token: 'R2', token_type: 'bearer' })();
    },
  });
  assert.deepEqual(ok, { ok: true, token: 'T2', refreshToken: 'R2' });
  assert.equal(seen[0].url, '/auth/access_token');
  assert.equal(seen[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(seen[0].init.body), { grant_type: 'refresh_token', refresh_token: 'R1' });
  assert.deepEqual(await refreshTokens('R1', { fetchImpl: reply(400, { error: 'invalid_grant' }) }), { ok: false, ended: true });
  assert.deepEqual(await refreshTokens('R1', { fetchImpl: async () => { throw new TypeError('x'); } }), { ok: false, ended: false });
  assert.deepEqual(await refreshTokens(null), { ok: false, ended: true });
});

test('createRefresher shares one request, stores the new pair, reports an ended session', async () => {
  let calls = 0;
  const stored = [];
  let ended = 0;
  const refresh = createRefresher({
    readRefresh: () => 'R1',
    store: (t, r) => stored.push([t, r]),
    onEnded: () => { ended += 1; },
    fetchImpl: async () => { calls += 1; return reply(200, { access_token: 'T2', refresh_token: 'R2' })(); },
  });
  assert.deepEqual(await Promise.all([refresh(), refresh()]), ['T2', 'T2']);
  assert.equal(calls, 1);
  assert.deepEqual(stored, [['T2', 'R2']]);
  const dead = createRefresher({ readRefresh: () => 'R', store: () => {}, onEnded: () => { ended += 1; }, fetchImpl: reply(400, {}) });
  assert.equal(await dead(), null);
  assert.equal(ended, 1);
});
