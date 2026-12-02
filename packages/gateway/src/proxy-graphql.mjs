import { validateFile, isPathAllowed, cleanPath } from '../../astro-sync/src/validate.mjs';

import { LIMITS } from './config.mjs';
import { analyzeGraphql } from './graphql-guard.mjs';
import { API_HEADERS, HttpError, readBody, sendJson } from './http-utils.mjs';
import { UPSTREAM_DOWN, upstreamHeaders } from './proxy-rest.mjs';

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_FILES = 500;
const TREE_CACHE_SIZE = 20;
const PATH_REFUSED = 'Tego pliku nie można zmienić w CMS.';

/** GraphQL-shaped refusal with HTTP 200: Sveltia reads `errors` and shows the message. */
const gqlError = (res, message) => sendJson(res, 200, { errors: [{ message }] });

/** Check the input's branch target and shape before looking at any file. */
function checkTarget(input, site) {
  const { branch, expectedHeadOid, fileChanges } = input;
  if (!branch || typeof branch !== 'object' || 'id' in branch) return 'Zapis musi wskazywać repozytorium strony.';
  if (String(branch.repositoryNameWithOwner).toLowerCase() !== site.repo.toLowerCase()) return 'To repozytorium nie należy do tej strony.';
  if (branch.branchName !== site.branch) return `Zmiany można zapisać tylko w gałęzi ${site.branch}.`;
  if (typeof expectedHeadOid !== 'string' || !/^[0-9a-f]{40}$/.test(expectedHeadOid)) return 'Nieprawidłowe zapytanie.';
  if (!fileChanges || typeof fileChanges !== 'object') return 'Nieprawidłowe zapytanie.';
  const additions = fileChanges.additions ?? [];
  const deletions = fileChanges.deletions ?? [];
  if (!Array.isArray(additions) || !Array.isArray(deletions)) return 'Nieprawidłowe zapytanie.';
  if (additions.length + deletions.length > MAX_FILES) return 'Za dużo plików w jednym zapisie.';
  return null;
}

/** Decode each addition once; refuse broken base64 and files over the size limit. */
function decodeAdditions(additions) {
  const files = [];
  for (const item of additions) {
    if (!item || typeof item.path !== 'string' || typeof item.contents !== 'string') return { error: 'Nieprawidłowe zapytanie.' };
    if (item.contents.length % 4 !== 0 || !BASE64_RE.test(item.contents)) return { error: 'Plik ma nieprawidłowe kodowanie.' };
    const bytes = Buffer.from(item.contents, 'base64');
    if (bytes.length > LIMITS.maxFileBytes) return { error: `Plik ${item.path} jest za duży (najwyżej 10 MB).` };
    files.push({ path: item.path, bytes });
  }
  return { files };
}

/**
 * Whether a file exists at the commit the mutation builds on. The tree of expectedHeadOid is exact
 * (and immutable, so it can be cached); Sveltia may have committed an image in an earlier split
 * commit, which this tree already contains.
 */
export function repoFileChecker(ctx, site, oid) {
  let tree;
  const loadTree = async () => {
    const cached = ctx.treeCache.get(`${site.repo}@${oid}`);
    if (cached) return cached;
    const token = await ctx.tokens.getUpstreamToken(site);
    const response = await ctx.fetchImpl(
      `${ctx.upstreamBase}/repos/${site.owner}/${site.repoName}/git/trees/${oid}?recursive=1`,
      { headers: upstreamHeaders({ headers: { accept: 'application/vnd.github+json' } }, token) },
    );
    if (!response.ok) throw new Error(`tree HTTP ${response.status}`);
    const body = await response.json();
    const result = body.truncated ? null : new Set(body.tree.filter((e) => e.type === 'blob').map((e) => e.path));
    if (ctx.treeCache.size >= TREE_CACHE_SIZE) ctx.treeCache.delete(ctx.treeCache.keys().next().value);
    if (result) ctx.treeCache.set(`${site.repo}@${oid}`, result);
    return result;
  };
  const lookupOne = async (p) => {
    const token = await ctx.tokens.getUpstreamToken(site);
    const url = `${ctx.upstreamBase}/repos/${site.owner}/${site.repoName}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${oid}`;
    const response = await ctx.fetchImpl(url, { headers: upstreamHeaders({ headers: {} }, token) });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`contents HTTP ${response.status}`);
    return true;
  };
  return async (p) => {
    tree ??= await loadTree();
    return tree ? tree.has(p) : lookupOne(p);
  };
}

/**
 * Run the write guard over one createCommitOnBranch input.
 * @returns {Promise<string[]>} Polish messages; empty when the commit may go through.
 */
export async function checkCommit(ctx, site, input) {
  const targetProblem = checkTarget(input, site);
  if (targetProblem) return [targetProblem];
  const { files, error } = decodeAdditions(input.fileChanges.additions ?? []);
  if (error) return [error];
  const deletions = input.fileChanges.deletions ?? [];
  if (deletions.some((d) => !d || typeof d.path !== 'string' || !isPathAllowed(site.rules, d.path).allowed)) {
    return [PATH_REFUSED];
  }
  const added = new Set(files.map((f) => f.path));
  const removed = new Set(deletions.map((d) => d.path).filter((p) => !added.has(p)));
  const inRepo = repoFileChecker(ctx, site, input.expectedHeadOid);
  const fileExists = async (p) => added.has(p) || (!removed.has(p) && inRepo(p));
  const messages = new Set();
  for (const file of files) {
    if (!cleanPath(file.path)) {
      messages.add(PATH_REFUSED);
      continue;
    }
    const verdict = await validateFile(site.rules, file.path, file.bytes.toString('utf8'), { fileExists });
    if (!verdict.ok) verdict.errors.forEach((e) => messages.add(e.message));
  }
  return [...messages];
}

async function forwardGraphql(ctx, res, site, payload) {
  let upstream;
  try {
    const token = await ctx.tokens.getUpstreamToken(site);
    const headers = { ...upstreamHeaders({ headers: { accept: 'application/json' } }, token), 'content-type': 'application/json' };
    upstream = await ctx.fetchImpl(`${ctx.upstreamBase}/graphql`, { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'manual' });
  } catch (error) {
    ctx.log('upstream_error', { site: site.id, reason: error.message });
    return sendJson(res, 502, { message: UPSTREAM_DOWN });
  }
  if (upstream.status === 401) {
    ctx.tokens.forget(site);
    return sendJson(res, 502, { message: UPSTREAM_DOWN });
  }
  const body = Buffer.from(await upstream.arrayBuffer());
  res.writeHead(upstream.status, { ...API_HEADERS, 'content-type': 'application/json; charset=utf-8',
    'content-length': body.length });
  res.end(body);
}

/** POST /github/graphql after the session check. */
export async function handleGraphql(ctx, req, res, { site, session }) {
  let body;
  try {
    body = JSON.parse((await readBody(req, LIMITS.maxGraphqlBodyBytes)).toString('utf8'));
  } catch (error) {
    const message = error instanceof HttpError ? 'Zapis jest za duży (najwyżej 20 MB naraz).' : 'Nieprawidłowe zapytanie.';
    return gqlError(res, message);
  }
  const verdict = analyzeGraphql(body, site);
  if (!verdict.ok) {
    ctx.log('graphql_refused', { site: site.id, session: session.id, reason: verdict.reason });
    return gqlError(res, verdict.message);
  }
  if (verdict.kind === 'mutation') {
    let messages;
    try {
      messages = await checkCommit(ctx, site, verdict.input);
    } catch (error) {
      ctx.log('guard_error', { site: site.id, reason: error.message });
      return sendJson(res, 502, { message: UPSTREAM_DOWN });
    }
    if (messages.length) {
      ctx.log('write_refused', { site: site.id, session: session.id, count: messages.length });
      return gqlError(res, `Nie zapisano zmian. ${messages.join(' ')}`);
    }
    ctx.log('write_allowed', { site: site.id, session: session.id, files: verdict.input.fileChanges.additions?.length ?? 0 });
  }
  // Forward exactly what was checked, re-serialised, so GitHub cannot read a different document.
  const payload = { query: body.query, variables: body.variables ?? {} };
  if (typeof body.operationName === 'string') payload.operationName = body.operationName;
  return forwardGraphql(ctx, res, site, payload);
}
