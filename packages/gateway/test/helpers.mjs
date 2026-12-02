// Test helpers: a fake GitHub, a gateway wired to it with a temp data dir, and a raw HTTP client
// (fetch would normalise `..` and drop the Host header, which the tests need to control).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCli } from '../src/cli.mjs';
import { createServer } from '../src/server.mjs';

export const PILOT_CMS = fileURLToPath(new URL('../../../examples/pilot-site/cms', import.meta.url));
export const HEAD_OID = 'a'.repeat(40);
export const EDITOR = 'anna@kawiarnia.test';
export const UPSTREAM_TOKEN = 'ghp_pilot_test_token';

const PILOT_TREE = [
  'src/content/blog/otwieramy-ogrodek.md',
  'src/content/team/anna.json',
  'src/assets/uploads/kawiarnia.png',
  'src/assets/uploads/anna.png',
  'src/content.config.ts',
];

/** Fake api.github.com: records every request and answers the few routes the gateway uses. */
export async function startFakeGithub() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const json = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json', 'set-cookie': 'gh=1', etag: '"e1"' });
        res.end(JSON.stringify(value));
      };
      if (req.url === '/repos/kr8ors/pilot-site') return json(200, { full_name: 'kr8ors/pilot-site', private: true, permissions: { push: false } });
      if (req.url.startsWith(`/repos/kr8ors/pilot-site/git/trees/${HEAD_OID}`)) {
        return json(200, { truncated: false, tree: PILOT_TREE.map((p) => ({ path: p, type: 'blob' })) });
      }
      if (req.url.startsWith('/repos/kr8ors/pilot-site/git/trees/')) return json(200, { truncated: false, tree: [] });
      if (req.url === '/graphql') {
        const isMutation = /^\s*mutation/.test(JSON.parse(body).query);
        return json(200, isMutation ? { data: { createCommitOnBranch: { commit: { oid: 'b'.repeat(40) } } } } : { data: { repository: { id: 'R1' } } });
      }
      return json(404, { message: 'Not Found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

/** Gateway with the pilot site registered through the CLI code path, plus one editor. */
export async function startGateway(extra = {}) {
  const fake = await startFakeGithub();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'k8-gw-'));
  const env = { DATA_DIR: dataDir };
  runCli(['site', 'add', 'pilot', '--name', 'Kawiarnia Pilot', '--host', 'cms.pilot.test', '--repo', 'kr8ors/pilot-site',
    '--branch', 'main', '--site-url', 'https://pilot.test', '--from', PILOT_CMS], env);
  runCli(['editor', 'add', 'pilot', EDITOR, '--name', 'Anna Nowak'], env);
  const gateway = createServer({ dataDir, upstreamBase: fake.url, githubToken: UPSTREAM_TOKEN, githubAppId: null,
    production: false, publicScheme: 'http', smtpUrl: null, quiet: true, env: {}, ...extra });
  const { port } = await gateway.listen(0, '127.0.0.1');
  return {
    port, dataDir, fake, gateway, env,
    request: (method, rawPath, options = {}) => rawRequest(port, method, rawPath, options),
    close: async () => {
      await gateway.close();
      await fake.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** HTTP request that sends the path exactly as given. */
export function rawRequest(port, method, rawPath, { headers = {}, body, token } = {}) {
  return new Promise((resolve, reject) => {
    const all = { host: 'localhost', ...headers };
    if (token) all.authorization = `token ${token}`;
    let payload = body;
    if (body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body)) {
      payload = JSON.stringify(body);
      all['content-type'] ??= 'application/json';
    }
    if (payload !== undefined) all['content-length'] = Buffer.byteLength(payload);
    const req = http.request({ host: '127.0.0.1', port, method, path: rawPath, headers: all }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** Newest mail in the dev outbox. */
export function lastMail(dataDir) {
  const dir = path.join(dataDir, 'outbox');
  let files;
  try { files = readdirSync(dir).sort(); } catch { return null; }
  if (!files.length) return null;
  const text = readFileSync(path.join(dir, files.at(-1)), 'utf8');
  const code = /: (\d{6})\n/.exec(text)?.[1];
  const link = /(https?:\/\/\S+\/auth\/confirm\?\S+)/.exec(text)?.[1];
  return { text, code, link, count: files.length };
}

export const cookieFrom = (res) => /k8login=([^;]+)/.exec(String(res.headers['set-cookie'] ?? ''))?.[1];

/** Full login by code; returns {token, refreshToken, user}. */
export async function loginByCode(gw, email = EDITOR) {
  const start = await gw.request('POST', '/api/auth/start', { body: { email } });
  await gw.gateway.ctx.mailer.idle();
  const { code } = lastMail(gw.dataDir);
  const verify = await gw.request('POST', '/api/auth/verify', { body: { loginId: start.json.loginId, code } });
  return verify.json;
}

/** Requests the fake GitHub saw since `from`. */
export const upstreamSince = (gw, from) => gw.fake.requests.slice(from);
