import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NETWORK_ERROR,
  GENERIC_ERROR,
  POLL_INTERVAL_MS,
  POLL_LIMIT_MS,
  buildSveltiaUser,
  callApi,
  fillDigits,
  formatSuccessMessage,
  isCodeComplete,
  isHandshakeEcho,
  isPlausibleEmail,
  mergePrefs,
  parsePastedCode,
  resendLabel,
  checkSveltiaUser,
  startPolling,
} from '../login-flow.js';

const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..');

test('DOM modules import without a DOM', async () => {
  await import('../login-view.js');
  await import('../confirm.js');
});

test('confirmView picks the form, success or failure state', async () => {
  const { confirmView } = await import('../confirm.js');
  assert.deepEqual(confirmView('?l=L1&t=T%2B1'), { view: 'form', l: 'L1', t: 'T+1' });
  assert.deepEqual(confirmView('?ok=1'), { view: 'ok' });
  assert.deepEqual(confirmView('?ok=0'), { view: 'fail' });
  assert.deepEqual(confirmView('?l=L1'), { view: 'fail' });
  assert.deepEqual(confirmView(''), { view: 'fail' });
});

test('parsePastedCode accepts six digits wrapped in text', () => {
  assert.deepEqual(parsePastedCode('123456'), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(parsePastedCode(' 123 456 '), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(parsePastedCode('Twój kod: 12-34-56'), ['1', '2', '3', '4', '5', '6']);
  assert.equal(parsePastedCode('12345'), null);
  assert.equal(parsePastedCode('1234567'), null);
  assert.equal(parsePastedCode(undefined), null);
});

test('fillDigits handles typing, partial paste, full paste and clearing', () => {
  const empty = ['', '', '', '', '', ''];
  assert.deepEqual(fillDigits(empty, 0, '7'), { digits: ['7', '', '', '', '', ''], focus: 1 });
  assert.deepEqual(fillDigits(empty, 4, '98'), { digits: ['', '', '', '', '9', '8'], focus: 5 });
  assert.deepEqual(fillDigits(empty, 4, '987'), { digits: ['', '', '', '', '9', '8'], focus: 5 });
  assert.deepEqual(fillDigits(empty, 3, '654321'), {
    digits: ['6', '5', '4', '3', '2', '1'],
    focus: 5,
  });
  assert.deepEqual(fillDigits(['1', '2', '', '', '', ''], 1, 'a'), {
    digits: ['1', '', '', '', '', ''],
    focus: 1,
  });
});

test('isCodeComplete needs exactly six single digits', () => {
  assert.equal(isCodeComplete(['1', '2', '3', '4', '5', '6']), true);
  assert.equal(isCodeComplete(['1', '2', '3', '4', '5', '']), false);
  assert.equal(isCodeComplete(['1', '2', '3', '4', '5']), false);
});

test('isPlausibleEmail', () => {
  assert.equal(isPlausibleEmail(' anna@firma.pl '), true);
  assert.equal(isPlausibleEmail('anna@firma'), false);
  assert.equal(isPlausibleEmail('anna firma.pl'), false);
});

test('mergePrefs keeps other keys and survives bad JSON', () => {
  const merged = JSON.parse(mergePrefs('{"theme":"dark","locale":"en"}', { locale: 'pl' }));
  assert.deepEqual(merged, { theme: 'dark', locale: 'pl' });
  assert.deepEqual(JSON.parse(mergePrefs('not json', { locale: 'pl' })), { locale: 'pl' });
  assert.deepEqual(JSON.parse(mergePrefs(null, { locale: 'pl' })), { locale: 'pl' });
  assert.deepEqual(JSON.parse(mergePrefs('[1,2]', { locale: 'pl' })), { locale: 'pl' });
});

test('buildSveltiaUser has the shape Sveltia reads', () => {
  const user = buildSveltiaUser('tok', 'ref', { name: 'Anna', login: 'anna', email: 'a@f.pl' });
  assert.deepEqual(user, {
    backendName: 'github',
    token: 'tok',
    refreshToken: 'ref',
    name: 'Anna',
    login: 'anna',
    email: 'a@f.pl',
  });
  assert.equal(buildSveltiaUser('tok', undefined, undefined).name, '');
  assert.equal(buildSveltiaUser('tok', null, {}).refreshToken, '');
});

test('handshake messages match the Decap popup protocol', () => {
  const message = formatSuccessMessage('abc"123', 'r1');
  assert.equal(message, 'authorization:github:success:{"token":"abc\\"123","refreshToken":"r1"}');
  // Same parse the CMS side uses: provider, result, JSON payload.
  const [, provider, result, payload] = message.match(/^authorization:(\w+):(\w+):(.+)/);
  assert.equal(provider, 'github');
  assert.equal(result, 'success');
  assert.deepEqual(JSON.parse(payload), { token: 'abc"123', refreshToken: 'r1' });
  assert.equal(isHandshakeEcho('authorizing:github'), true);
  assert.equal(isHandshakeEcho('authorization:github'), true);
  assert.equal(isHandshakeEcho('authorizing:gitlab'), false);
  assert.equal(isHandshakeEcho({}), false);
});

test('checkSveltiaUser signs out only without a token and follows refreshes', () => {
  const user = (fields) => JSON.stringify({ backendName: 'github', ...fields });
  assert.deepEqual(checkSveltiaUser(user({ token: 'a' }), 'a'), { action: 'keep' });
  assert.deepEqual(checkSveltiaUser(user({ token: 'b', refreshToken: 'r2' }), 'a'), {
    action: 'sync',
    token: 'b',
    refreshToken: 'r2',
  });
  assert.deepEqual(checkSveltiaUser(user({ token: 'b' }), null), {
    action: 'sync',
    token: 'b',
    refreshToken: null,
  });
  assert.deepEqual(checkSveltiaUser(null, 'a'), { action: 'signOut' });
  assert.deepEqual(checkSveltiaUser('{broken', 'a'), { action: 'signOut' });
  assert.deepEqual(checkSveltiaUser(user({ token: '' }), 'a'), { action: 'signOut' });
  assert.deepEqual(checkSveltiaUser(user({}), 'a'), { action: 'signOut' });
});

test('resendLabel counts down in whole seconds', () => {
  assert.equal(resendLabel(30000), 'Wyślij kod ponownie (za 30 s)');
  assert.equal(resendLabel(1), 'Wyślij kod ponownie (za 1 s)');
  assert.equal(resendLabel(0), 'Wyślij kod ponownie');
});

const reply = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('callApi returns data, gateway message, or the network message', async () => {
  const calls = [];
  const spy = async (url, init) => {
    calls.push({ url, init });
    return reply(200, { loginId: 'L' })();
  };
  const ok = await callApi('/api/auth/start', { method: 'POST', body: { email: 'a@f.pl' }, fetchImpl: spy });
  assert.deepEqual(ok, { ok: true, status: 200, data: { loginId: 'L' } });
  assert.equal(calls[0].init.body, '{"email":"a@f.pl"}');
  await callApi('/api/session', { token: 'T', fetchImpl: spy });
  assert.equal(calls[1].init.headers.Authorization, 'Bearer T');

  const bad = await callApi('/x', { fetchImpl: reply(400, { message: 'Kod jest nieprawidłowy.' }) });
  assert.deepEqual(bad, { ok: false, status: 400, message: 'Kod jest nieprawidłowy.' });
  const noMessage = await callApi('/x', { fetchImpl: reply(400, null) });
  assert.equal(noMessage.message, GENERIC_ERROR);
  const server = await callApi('/x', { fetchImpl: reply(500, { message: 'stack trace' }) });
  assert.equal(server.message, GENERIC_ERROR);
  const offline = await callApi('/x', { fetchImpl: async () => { throw new TypeError('fail'); } });
  assert.deepEqual(offline, { ok: false, status: 0, message: NETWORK_ERROR });
});

function fakeClock() {
  let time = 0;
  let pending = null;
  return {
    now: () => time,
    schedule: (fn, ms) => {
      pending = { fn, at: time + ms };
      return 1;
    },
    cancel: () => {
      pending = null;
    },
    async step() {
      const job = pending;
      pending = null;
      time = job.at;
      await job.fn();
    },
    hasPending: () => pending !== null,
  };
}

test('startPolling signs in once the link is confirmed', async () => {
  const clock = fakeClock();
  const answers = [
    { status: 'pending' },
    { status: 'confirmed', token: 'T', refreshToken: 'R', user: { login: 'a' } },
  ];
  const urls = [];
  let confirmed = null;
  startPolling({
    loginId: 'L 1',
    pollSecret: 'P&2',
    onConfirmed: (data) => { confirmed = data; },
    fetchImpl: async (url) => {
      urls.push(url);
      return reply(200, answers.shift())();
    },
    ...clock,
  });
  await clock.step();
  assert.equal(confirmed, null);
  await clock.step();
  assert.deepEqual(confirmed, { token: 'T', refreshToken: 'R', user: { login: 'a' } });
  assert.equal(clock.hasPending(), false);
  assert.equal(urls[0], '/api/auth/poll?l=L%201&p=P%262');
});

test('startPolling gives up after 30 minutes and stops on 4xx', async () => {
  const clock = fakeClock();
  let expired = false;
  startPolling({
    loginId: 'L',
    pollSecret: 'P',
    onConfirmed: () => assert.fail('should not confirm'),
    onExpired: () => { expired = true; },
    fetchImpl: reply(200, { status: 'pending' }),
    ...clock,
  });
  const ticks = POLL_LIMIT_MS / POLL_INTERVAL_MS;
  for (let i = 0; i < ticks; i += 1) await clock.step();
  assert.equal(expired, true);
  assert.equal(clock.hasPending(), false);

  const clock2 = fakeClock();
  startPolling({ loginId: 'L', pollSecret: 'P', onConfirmed: () => {}, fetchImpl: reply(404, {}), ...clock2 });
  await clock2.step();
  assert.equal(clock2.hasPending(), false);

  const clock3 = fakeClock();
  startPolling({ loginId: 'L', pollSecret: 'P', onConfirmed: () => {}, fetchImpl: reply(429, {}), ...clock3 });
  await clock3.step();
  assert.equal(clock3.hasPending(), true);
});

test('stop() halts polling', async () => {
  const clock = fakeClock();
  const stop = startPolling({ loginId: 'L', pollSecret: 'P', onConfirmed: () => {}, fetchImpl: reply(200, {}), ...clock });
  stop();
  assert.equal(clock.hasPending(), false);
});

function shellFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? shellFiles(path) : [path];
  });
}

test('house style: no em dashes and files under 300 lines', () => {
  for (const file of shellFiles(shellDir)) {
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes(String.fromCharCode(0x2014)), false, `em dash in ${file}`);
    assert.ok(text.split('\n').length <= 300, `${file} is over 300 lines`);
  }
});
