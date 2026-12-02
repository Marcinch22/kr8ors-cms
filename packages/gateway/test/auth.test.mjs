import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { runCli } from '../src/cli.mjs';
import { cookieFrom, EDITOR, lastMail, loginByCode, startGateway } from './helpers.mjs';

describe('email login', () => {
  let gw;
  before(async () => { gw = await startGateway(); });
  after(async () => { await gw.close(); });
  beforeEach(() => gw.gateway.ctx.db.exec('DELETE FROM rate_events'));

  test('full login by code returns tokens, user and a working session', async () => {
    const start = await gw.request('POST', '/api/auth/start', { body: { email: 'Anna@Kawiarnia.test ' } });
    assert.equal(start.status, 200);
    assert.ok(start.json.loginId && start.json.pollSecret);
    const cookie = String(start.headers['set-cookie']);
    assert.match(cookie, /k8login=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    await gw.gateway.ctx.mailer.idle();
    const mail = lastMail(gw.dataDir);
    assert.match(mail.text, /Subject: Kod logowania do edycji strony Kawiarnia Pilot/);
    assert.match(mail.code, /^\d{6}$/);
    // The link host comes from the registry, never from the request's Host header.
    assert.ok(mail.link.startsWith('http://cms.pilot.test/auth/confirm?l='));
    const verify = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code: mail.code } });
    assert.equal(verify.status, 200);
    assert.match(verify.json.token, /^k8a_/);
    assert.match(verify.json.refreshToken, /^k8r_/);
    assert.equal(verify.json.user.email, EDITOR);
    assert.equal(verify.json.user.name, 'Anna Nowak');
    const session = await gw.request('GET', '/api/session', { headers: { authorization: `Bearer ${verify.json.token}` } });
    assert.equal(session.status, 200);
    assert.equal(session.json.user.email, EDITOR);
    const again = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code: mail.code } });
    assert.equal(again.status, 400, 'a code works once');
  });

  test('unknown email gets the same answer and no mail', async () => {
    await gw.gateway.ctx.mailer.idle();
    const before = lastMail(gw.dataDir)?.count ?? 0;
    const start = await gw.request('POST', '/api/auth/start', { body: { email: 'obcy@example.com' } });
    assert.equal(start.status, 200);
    assert.deepEqual(Object.keys(start.json).sort(), ['loginId', 'pollSecret']);
    assert.ok(cookieFrom(start));
    await gw.gateway.ctx.mailer.idle();
    assert.equal(lastMail(gw.dataDir)?.count ?? 0, before);
    const verify = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code: '123456' } });
    assert.equal(verify.status, 400);
  });

  test('five wrong codes lock the login, even for the right code', async () => {
    const start = await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } });
    await gw.gateway.ctx.mailer.idle();
    const { code } = lastMail(gw.dataDir);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      const r = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code: wrong } });
      assert.equal(r.status, 400);
      assert.match(r.json.message, /kod|prób/i);
    }
    const right = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code } });
    assert.equal(right.status, 400);
  });

  test('expired code is refused', async () => {
    const start = await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } });
    await gw.gateway.ctx.mailer.idle();
    const { code } = lastMail(gw.dataDir);
    gw.gateway.ctx.db.prepare('UPDATE logins SET expires_at = ? WHERE id = ?').run(Date.now() - 1, start.json.loginId);
    const r = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code } });
    assert.equal(r.status, 400);
  });

  test('rate limits: 3 starts per email, 20 per IP, 10 wrong codes per email per day', async () => {
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } })).status, 200);
    }
    const fourth = await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } });
    assert.equal(fourth.status, 429);
    assert.match(fourth.json.message, /Spróbuj ponownie/);
    // Strangers hit the same limit, so a 429 does not reveal who is an editor.
    for (let i = 0; i < 3; i += 1) await gw.request('POST', '/api/auth/start', { body: { email: 'x@example.com' } });
    assert.equal((await gw.request('POST', '/api/auth/start', { body: { email: 'x@example.com' } })).status, 429);

    gw.gateway.ctx.db.exec('DELETE FROM rate_events');
    for (let i = 0; i < 20; i += 1) {
      assert.equal((await gw.request('POST', '/api/auth/start', { body: { email: `u${i}@example.com` } })).status, 200);
    }
    assert.equal((await gw.request('POST', '/api/auth/start', { body: { email: 'u99@example.com' } })).status, 429);

    gw.gateway.ctx.db.exec('DELETE FROM rate_events');
    let status;
    for (let round = 0; round < 3; round += 1) {
      const start = await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } });
      for (let i = 0; i < 4; i += 1) {
        status = (await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code: 'abcdef' } })).status;
      }
    }
    assert.equal(status, 429, 'the 11th wrong code of the day is refused');
  });

  test('start and verify accept only JSON (no cross-site form posts)', async () => {
    const r = await gw.request('POST', '/api/auth/start', { body: 'email=anna@kawiarnia.test', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(r.status, 415);
  });
});

describe('link confirmation and polling', () => {
  let gw;
  before(async () => { gw = await startGateway(); });
  after(async () => { await gw.close(); });

  const params = (link) => new URL(link).searchParams;

  test('GET shows the page only; POST confirms only with the k8login cookie; poll then logs in once', async () => {
    const start = await gw.request('POST', '/api/auth/start', { body: { email: EDITOR } });
    const cookie = cookieFrom(start);
    await gw.gateway.ctx.mailer.idle();
    const link = params(lastMail(gw.dataDir).link);
    const poll = () => gw.request('GET', `/api/auth/poll?l=${start.json.loginId}&p=${start.json.pollSecret}`);

    const page = await gw.request('GET', `/auth/confirm?l=${link.get('l')}&t=${link.get('t')}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /Potwierdź logowanie/);
    assert.equal((await poll()).json.status, 'pending', 'a GET (link scanner) must not confirm');

    const form = `l=${link.get('l')}&t=${link.get('t')}`;
    const formHeaders = { 'content-type': 'application/x-www-form-urlencoded' };
    const noCookie = await gw.request('POST', '/auth/confirm', { body: form, headers: formHeaders });
    assert.equal(noCookie.status, 303);
    assert.equal(noCookie.headers.location, '/auth/confirm?ok=0');
    const otherCookie = await gw.request('POST', '/auth/confirm', { body: form, headers: { ...formHeaders, cookie: 'k8login=forged' } });
    assert.equal(otherCookie.headers.location, '/auth/confirm?ok=0');
    assert.equal((await poll()).json.status, 'pending');

    const badPoll = await gw.request('GET', `/api/auth/poll?l=${start.json.loginId}&p=wrong`);
    assert.equal(badPoll.status, 404);

    const ok = await gw.request('POST', '/auth/confirm', { body: form, headers: { ...formHeaders, cookie: `k8login=${cookie}` } });
    assert.equal(ok.headers.location, '/auth/confirm?ok=1');
    const confirmed = await poll();
    assert.equal(confirmed.json.status, 'confirmed');
    assert.match(confirmed.json.token, /^k8a_/);
    assert.match(confirmed.json.refreshToken, /^k8r_/);
    assert.equal(confirmed.json.user.email, EDITOR);
    assert.equal((await poll()).status, 404, 'the confirmed login is used up');
  });
});

describe('sessions', () => {
  let gw;
  before(async () => { gw = await startGateway(); });
  after(async () => { await gw.close(); });
  beforeEach(() => gw.gateway.ctx.db.exec('DELETE FROM rate_events'));

  const refresh = (refreshToken) => gw.request('POST', '/auth/access_token',
    { body: { grant_type: 'refresh_token', client_id: '', refresh_token: refreshToken } });

  test('refresh rotates both tokens; reusing an old refresh token revokes the session', async () => {
    const login = await loginByCode(gw);
    const first = await refresh(login.refreshToken);
    assert.equal(first.status, 200);
    assert.match(first.json.access_token, /^k8a_/);
    assert.notEqual(first.json.refresh_token, login.refreshToken);
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: login.token })).status, 401, 'old access token is replaced');
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: first.json.access_token })).status, 200);

    const reuse = await refresh(login.refreshToken);
    assert.equal(reuse.status, 400);
    assert.equal(reuse.json.error, 'invalid_grant');
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: first.json.access_token })).status, 401);
    assert.equal((await refresh(first.json.refresh_token)).status, 400);
  });

  test('expired access token gives 401 so Sveltia refreshes', async () => {
    const login = await loginByCode(gw);
    gw.gateway.ctx.db.prepare('UPDATE sessions SET access_expires = ?').run(Date.now() - 1);
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: login.token })).status, 401);
    const next = await refresh(login.refreshToken);
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: next.json.access_token })).status, 200);
  });

  test('logout revokes the session', async () => {
    const login = await loginByCode(gw);
    const out = await gw.request('POST', '/api/auth/logout', { headers: { authorization: `Bearer ${login.token}` } });
    assert.equal(out.status, 200);
    assert.equal((await gw.request('GET', '/api/session', { token: login.token })).status, 401);
    assert.equal((await gw.request('GET', '/github/api/v3/user', { token: login.token })).status, 401);
    assert.equal((await refresh(login.refreshToken)).status, 400);
  });

  test('removing an editor ends their sessions', async () => {
    const login = await loginByCode(gw);
    runCli(['editor', 'remove', 'pilot', EDITOR], gw.env);
    assert.equal((await gw.request('GET', '/api/session', { token: login.token })).status, 401);
    runCli(['editor', 'add', 'pilot', EDITOR, '--name', 'Anna Nowak'], gw.env);
    assert.match(runCli(['editor', 'list', 'pilot'], gw.env), /anna@kawiarnia\.test/);
  });
});
