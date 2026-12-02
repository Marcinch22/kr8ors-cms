import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createAppJwt, createTokenProvider } from '../src/upstream-token.mjs';

const site = { repo: 'kr8ors/pilot-site', owner: 'kr8ors', repoName: 'pilot-site' };

test('GitHub App mode: RS256 JWT, installation lookup, repo-scoped token without workflows, cached', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'k8-app-'));
  const keyPath = path.join(dir, 'app.pem');
  writeFileSync(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const body = url.endsWith('/installation') ? { id: 42 } : { token: 'ghs_installation', expires_at: new Date(Date.now() + 3600e3).toISOString() };
    return new Response(JSON.stringify(body), { status: url.endsWith('/installation') ? 200 : 201 });
  };
  const provider = createTokenProvider({ githubAppId: '123', githubAppPrivateKeyPath: keyPath, upstreamBase: 'https://gh.test', fetchImpl });
  assert.equal(provider.mode, 'app');
  assert.equal(await provider.getUpstreamToken(site), 'ghs_installation');
  assert.equal(await provider.getUpstreamToken(site), 'ghs_installation');
  assert.equal(calls.length, 2, 'second call is served from the cache');
  assert.equal(calls[0].url, 'https://gh.test/repos/kr8ors/pilot-site/installation');
  assert.equal(calls[1].url, 'https://gh.test/app/installations/42/access_tokens');
  const minted = JSON.parse(calls[1].init.body);
  assert.deepEqual(minted.repositories, ['pilot-site']);
  assert.equal(minted.permissions.contents, 'write');
  assert.equal(minted.permissions.workflows, undefined);

  const jwt = calls[0].init.headers.authorization.replace('Bearer ', '');
  const [head, payload, signature] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(head, 'base64url')).alg, 'RS256');
  assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '123');
  assert.ok(createVerify('RSA-SHA256').update(`${head}.${payload}`).verify(publicKey, Buffer.from(signature, 'base64url')));
  rmSync(dir, { recursive: true, force: true });
});

test('pilot mode uses GITHUB_TOKEN; no credentials fails closed', async () => {
  assert.equal(await createTokenProvider({ githubToken: 'ghp_x' }).getUpstreamToken(site), 'ghp_x');
  await assert.rejects(createTokenProvider({}).getUpstreamToken(site), /No GitHub credentials/);
  assert.ok(createAppJwt('1', generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey).split('.').length === 3);
});
