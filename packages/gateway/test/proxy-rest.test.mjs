import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { loginByCode, startGateway, UPSTREAM_TOKEN, upstreamSince } from './helpers.mjs';

describe('REST proxy', () => {
  let gw;
  let token;
  before(async () => {
    gw = await startGateway();
    ({ token } = await loginByCode(gw));
  });
  after(async () => { await gw.close(); });

  test('requests without a session get 401', async () => {
    const r = await gw.request('GET', '/github/api/v3/repos/kr8ors/pilot-site');
    assert.equal(r.status, 401);
    assert.equal((await gw.request('GET', '/github/api/v3/repos/kr8ors/pilot-site', { token: 'k8a_nope' })).status, 401);
  });

  test('/user and /user/repository_invitations are answered locally', async () => {
    const from = gw.fake.requests.length;
    const user = await gw.request('GET', '/github/api/v3/user', { token });
    assert.equal(user.status, 200);
    assert.equal(user.json.email, 'anna@kawiarnia.test');
    assert.equal(user.json.login, 'anna@kawiarnia.test');
    assert.equal(user.json.avatar_url, null);
    assert.equal(typeof user.json.id, 'number');
    const inv = await gw.request('GET', '/github/api/v3/user/repository_invitations', { token });
    assert.deepEqual(inv.json, []);
    assert.equal(upstreamSince(gw, from).length, 0);
  });

  test('GET repo is forwarded with the server token and gets push permission', async () => {
    const from = gw.fake.requests.length;
    const r = await gw.request('GET', '/github/api/v3/repos/kr8ors/pilot-site', { token, headers: { cookie: 'a=b', 'x-evil': '1' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.permissions, { admin: false, maintain: false, push: true, triage: false, pull: true });
    assert.equal(r.headers['set-cookie'], undefined, 'upstream Set-Cookie is stripped');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    const [seen] = upstreamSince(gw, from);
    assert.equal(seen.headers.authorization, `Bearer ${UPSTREAM_TOKEN}`);
    assert.equal(seen.headers.cookie, undefined);
    assert.equal(seen.headers['x-evil'], undefined);
  });

  test('allowlisted reads pass, with only known query keys', async () => {
    const from = gw.fake.requests.length;
    const r = await gw.request('GET', '/github/api/v3/repos/kr8ors/pilot-site/git/trees/main?recursive=1&evil=x', { token });
    assert.equal(r.status, 200);
    assert.equal(upstreamSince(gw, from)[0].url, '/repos/kr8ors/pilot-site/git/trees/main?recursive=1');
  });

  test('another repository is refused and never reaches GitHub', async () => {
    const from = gw.fake.requests.length;
    for (const p of ['/github/api/v3/repos/kr8ors/other-site', '/github/api/v3/repos/evil/pilot-site/git/trees/main',
      '/github/api/v3/orgs/kr8ors/repos', '/github/api/v3/repos/kr8ors/pilot-site/hooks']) {
      const r = await gw.request('GET', p, { token });
      assert.equal(r.status, 403, p);
    }
    assert.equal(upstreamSince(gw, from).length, 0);
  });

  test('path traversal and odd paths get 400/403 and never reach GitHub', async () => {
    const from = gw.fake.requests.length;
    const paths = [
      '/github/api/v3/repos/kr8ors/pilot-site/../other/git/trees/main',
      '/github/api/v3/repos/kr8ors/pilot-site/%2e%2e/other',
      '/github/api/v3/repos/kr8ors/pilot-site/%2E%2E/other',
      '/github/api/v3/repos/kr8ors%2fother/x',
      '/github/api/v3//evil.com/x',
      '/github/api/v3/repos/kr8ors/pilot-site/contents/a\\..\\b',
      '/github/api/v3/https://evil.com/repos',
      'http://evil.com/github/api/v3/repos/kr8ors/pilot-site',
    ];
    for (const p of paths) {
      const r = await gw.request('GET', p, { token });
      assert.ok([400, 403].includes(r.status), `${p} -> ${r.status}`);
    }
    assert.equal(upstreamSince(gw, from).length, 0);
  });

  test('REST writes are refused', async () => {
    const from = gw.fake.requests.length;
    const writes = [
      ['PUT', '/github/api/v3/repos/kr8ors/pilot-site/contents/src/content/blog/x.md'],
      ['DELETE', '/github/api/v3/repos/kr8ors/pilot-site/contents/src/content/blog/x.md'],
      ['POST', '/github/api/v3/repos/kr8ors/pilot-site/git/blobs'],
      ['POST', '/github/api/v3/repos/kr8ors/pilot-site/git/trees'],
      ['PATCH', '/github/api/v3/repos/kr8ors/pilot-site/git/refs/heads/main'],
      ['POST', '/github/api/v3/repos/kr8ors/pilot-site/dispatches'],
      ['POST', '/github/api/v3/repos/kr8ors/pilot-site/forks'],
    ];
    for (const [method, p] of writes) {
      const r = await gw.request(method, p, { token, body: { content: 'eA==' } });
      assert.equal(r.status, 403, `${method} ${p}`);
      assert.equal(typeof r.json.message, 'string');
    }
    assert.equal(upstreamSince(gw, from).length, 0);
  });
});
