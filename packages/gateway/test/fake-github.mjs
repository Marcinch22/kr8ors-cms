// Fake api.github.com over the in-memory repo: records every request and answers the REST and
// GraphQL calls the gateway makes.
import http from 'node:http';

import { graphql } from 'graphql';

import { createFakeRepo, rootValue, SCHEMA } from './fake-repo.mjs';

const BASE = '/repos/kr8ors/pilot-site';

const commitJson = (c) => ({ sha: c.oid, commit: { message: c.message,
  author: { name: c.authorName, date: c.date }, committer: { name: 'GitHub', date: c.date } } });

/** REST routes under /repos/kr8ors/pilot-site; returns [status, body] or [status, Buffer, type]. */
function restRoute(repo, tail, params, accept) {
  if (tail === '') return [200, { full_name: 'kr8ors/pilot-site', private: true, permissions: { push: false } }];
  const tree = /^\/git\/trees\/([^/]+)$/.exec(tail);
  if (tree) {
    const c = repo.resolveRev(tree[1]);
    // Unknown trees answer empty, as the older proxy tests expect.
    return [200, { truncated: false, tree: c ? [...c.files.keys()].map((p) => ({ path: p, type: 'blob' })) : [] }];
  }
  const contents = /^\/contents\/(.+)$/.exec(tail);
  if (contents) {
    const filePath = contents[1].split('/').map(decodeURIComponent).join('/');
    const c = repo.resolveRev(params.get('ref') ?? 'main');
    const blob = c?.files.get(filePath);
    if (!blob) return [404, { message: 'Not Found' }];
    if (String(accept).includes('raw')) return [200, blob.bytes, 'application/vnd.github.raw+json; charset=utf-8'];
    return [200, { path: filePath, sha: blob.sha, encoding: 'base64', content: blob.bytes.toString('base64') }];
  }
  if (tail === '/commits') {
    const from = repo.resolveRev(params.get('sha') ?? 'main');
    return [200, (params.get('path') ? repo.historyOf(params.get('path'), from.oid) : [from]).map(commitJson)];
  }
  return signalRoute(repo, tail, params);
}

/** Commit statuses, check runs and deployments set by the tests in repo.signals. */
function signalRoute(repo, tail, params) {
  const statusMatch = /^\/commits\/([0-9a-f]{40})\/(status|check-runs)$/.exec(tail);
  if (statusMatch) {
    const s = repo.signals.get(statusMatch[1]) ?? {};
    if (statusMatch[2] === 'status') return [200, { state: 'pending', total_count: (s.statuses ?? []).length, statuses: s.statuses ?? [] }];
    return [200, { total_count: (s.checkRuns ?? []).length, check_runs: s.checkRuns ?? [] }];
  }
  if (tail === '/deployments') {
    const s = repo.signals.get(params.get('sha')) ?? {};
    return [200, (s.deployments ?? []).map((d) => ({ id: d.id, sha: params.get('sha'), created_at: d.created_at }))];
  }
  const dep = /^\/deployments\/(\d+)\/statuses$/.exec(tail);
  if (dep) {
    for (const s of repo.signals.values()) {
      const found = (s.deployments ?? []).find((d) => String(d.id) === dep[1]);
      if (found) return [200, found.statuses ?? []];
    }
  }
  return [404, { message: 'Not Found' }];
}

async function graphqlRoute(repo, body) {
  const { query, variables } = JSON.parse(body);
  const result = await graphql({ schema: SCHEMA, source: query, rootValue: rootValue(repo), variableValues: variables });
  const out = { data: result.data ?? null };
  if (result.errors?.length) out.errors = result.errors.map((e) => ({ message: e.message }));
  return out;
}

/**
 * Start the fake GitHub.
 * @param {{ enforceHead?: boolean }} [options] Passed to the in-memory repo.
 */
export async function startFakeGithub(options = {}) {
  const requests = [];
  const repo = createFakeRepo(options);
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const send = (status, value, type = 'application/json') => {
        const payload = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
        res.writeHead(status, { 'content-type': type, 'set-cookie': 'gh=1', etag: '"e1"' });
        res.end(payload);
      };
      const url = new URL(req.url, 'http://github.invalid');
      if (req.url === '/graphql') return send(200, await graphqlRoute(repo, body));
      if (url.pathname === BASE || url.pathname.startsWith(`${BASE}/`)) {
        return send(...restRoute(repo, url.pathname.slice(BASE.length), url.searchParams, req.headers.accept));
      }
      return send(404, { message: 'Not Found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, repo, close: () => new Promise((r) => server.close(r)) };
}
