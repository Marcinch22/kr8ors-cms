import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { runCli } from '../src/cli.mjs';
import { startGateway } from './helpers.mjs';

describe('shell, config and site routes', () => {
  let gw;
  before(async () => { gw = await startGateway(); });
  after(async () => { await gw.close(); });

  test('GET / serves the shell with security headers', async () => {
    const r = await gw.request('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /text\/html/);
    assert.match(r.text, /shell\.js/);
    const csp = r.headers['content-security-policy'];
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /connect-src 'self' https:\/\/www\.githubstatus\.com/);
    assert.doesNotMatch(csp, /unsafe-eval/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  });

  test('shell assets, popup page and Sveltia bundle are served with the right types', async () => {
    assert.match((await gw.request('GET', '/shell.js')).headers['content-type'], /text\/javascript/);
    assert.match((await gw.request('GET', '/shell.css')).headers['content-type'], /text\/css/);
    const popup = await gw.request('GET', '/auth/authorize?provider=github&site_id=x&scope=repo');
    assert.equal(popup.status, 200);
    assert.match(popup.text, /auth\.js/);
    const bundle = await gw.request('HEAD', '/vendor/sveltia-cms/sveltia-cms.js');
    assert.equal(bundle.status, 200);
    assert.match(bundle.headers['content-type'], /text\/javascript/);
    assert.equal((await gw.request('GET', '/vendor/sveltia-cms/../package.json')).status, 400);
    assert.equal((await gw.request('GET', '/vendor/sveltia-cms/nope.js')).status, 404);
    assert.equal((await gw.request('GET', '/test/login-flow.test.mjs')).status, 404);
  });

  test('GET /config.yml injects the backend block pointing at the gateway', async () => {
    const r = await gw.request('GET', '/config.yml', { headers: { host: 'localhost:9999' } });
    assert.equal(r.status, 200);
    assert.match(r.text, /backend:\n {2}name: github\n {2}repo: "kr8ors\/pilot-site"\n {2}branch: "main"/);
    assert.match(r.text, /api_root: "http:\/\/localhost:9999\/github"/);
    assert.match(r.text, /graphql_api_root: "http:\/\/localhost:9999\/github\/graphql"/);
    assert.match(r.text, /base_url: "http:\/\/localhost:9999"/);
    assert.match(r.text, /auth_endpoint: auth\/authorize/);
    assert.match(r.text, /app_title: "Kawiarnia Pilot"/);
    assert.match(r.text, /site_url: "https:\/\/pilot\.test"/);
    assert.match(r.text, /collections:/);
  });

  test('GET /api/site and /healthz', async () => {
    const site = await gw.request('GET', '/api/site');
    assert.deepEqual(site.json, { id: 'pilot', name: 'Kawiarnia Pilot', siteUrl: 'https://pilot.test', logoUrl: null, trustNote: null });
    assert.deepEqual((await gw.request('GET', '/healthz')).json, { ok: true });
  });

  test('CLI lists sites', () => {
    assert.match(runCli(['sites'], gw.env), /pilot\tkr8ors\/pilot-site@main\tcms\.pilot\.test/);
  });
});

describe('production host mapping', () => {
  let gw;
  before(async () => { gw = await startGateway({ production: true }); });
  after(async () => { await gw.close(); });

  test('only registered hosts are served; ?site= is ignored', async () => {
    assert.equal((await gw.request('GET', '/api/site', { headers: { host: 'cms.pilot.test' } })).status, 200);
    assert.equal((await gw.request('GET', '/api/site?site=pilot', { headers: { host: 'evil.test' } })).status, 404);
  });
});
