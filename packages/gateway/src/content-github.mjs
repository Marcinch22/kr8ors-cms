// Upstream calls for the content API. Every URL is built from the registry's owner/repo and checked
// paths; every write goes through checkCommit, the same guard the Sveltia proxy uses.
import { HttpError } from './http-utils.mjs';
import { checkCommit } from './proxy-graphql.mjs';
import { UPSTREAM_DOWN, upstreamHeaders } from './proxy-rest.mjs';

const BLOB_TEXT = '... on Blob { text isTruncated }';

const COMMIT_MUTATION = `mutation($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid committedDate } } }`;

async function upstreamFetch(ctx, site, url, { accept = 'application/vnd.github+json', ...init } = {}) {
  let response;
  try {
    const token = await ctx.tokens.getUpstreamToken(site);
    const headers = upstreamHeaders({ headers: { accept } }, token);
    if (init.body) headers['content-type'] = 'application/json';
    response = await ctx.fetchImpl(url, { ...init, headers, redirect: 'manual' });
  } catch (error) {
    ctx.log('upstream_error', { site: site.id, reason: error.message });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  if (response.status === 401) {
    ctx.tokens.forget(site);
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  return response;
}

/** Raw GraphQL call: returns `{data, errors}` as GitHub sent it. */
async function graphql(ctx, site, query, variables) {
  const response = await upstreamFetch(ctx, site, `${ctx.upstreamBase}/graphql`, {
    method: 'POST', accept: 'application/json', body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    ctx.log('upstream_error', { site: site.id, reason: `graphql HTTP ${response.status}` });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  return response.json();
}

/** GraphQL query that must succeed; GitHub errors become a 502 with the usual message. */
async function query(ctx, site, text, variables) {
  const body = await graphql(ctx, site, text, { owner: site.owner, name: site.repoName, ...variables });
  if (body.errors?.length || !body.data) {
    ctx.log('upstream_error', { site: site.id, reason: `graphql: ${String(body.errors?.[0]?.message).slice(0, 120)}` });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  return body.data;
}

const entryFields = (withText) => `type oid object { ${withText ? BLOB_TEXT : ''} ... on Tree { entries { name type oid ${withText ? `object { ${BLOB_TEXT} }` : ''} } } }`;

function toEntry(file) {
  if (!file) return null;
  if (file.type === 'tree') {
    const entries = (file.object?.entries ?? []).map((e) => ({ name: e.name, type: e.type, oid: e.oid,
      text: e.object?.isTruncated ? null : e.object?.text ?? null }));
    return { type: 'tree', oid: file.oid, entries };
  }
  return { type: file.type, oid: file.oid, text: file.object?.isTruncated ? null : file.object?.text ?? null };
}

/**
 * Branch head plus one path (file or folder) read in the same query, so both come from one commit.
 * @returns {Promise<{ head: string, committedDate: string, entry: object | null }>}
 */
export async function readAtHead(ctx, site, filePath, { withText = true } = {}) {
  const text = `query($owner: String!, $name: String!, $ref: String!, $path: String!) {
    repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { oid ... on Commit {
      committedDate file(path: $path) { ${entryFields(withText)} } } } } } }`;
  const data = await query(ctx, site, text, { ref: `refs/heads/${site.branch}`, path: filePath });
  const target = data.repository?.ref?.target;
  if (!target) throw new Error('branch not found');
  return { head: target.oid, committedDate: target.committedDate, entry: toEntry(target.file) };
}

/** Head commit of the site branch. */
export async function readHead(ctx, site) {
  const text = `query($owner: String!, $name: String!, $ref: String!) {
    repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { oid ... on Commit { committedDate } } } } }`;
  const target = (await query(ctx, site, text, { ref: `refs/heads/${site.branch}` })).repository?.ref?.target;
  if (!target) throw new Error('branch not found');
  return { head: target.oid, committedDate: target.committedDate };
}

/** Names in several folders at the head, one query: `{ folder: [names] }`. */
export async function listFolders(ctx, site, folders) {
  const vars = folders.map((_, i) => `$p${i}: String!`).join(', ');
  const fields = folders.map((_, i) => `c${i}: file(path: $p${i}) { object { ... on Tree { entries { name type } } } }`).join('\n');
  const text = `query($owner: String!, $name: String!, $ref: String!${vars ? `, ${vars}` : ''}) {
    repository(owner: $owner, name: $name) { ref(qualifiedName: $ref) { target { oid ... on Commit { ${fields} } } } } }`;
  const variables = { ref: `refs/heads/${site.branch}` };
  folders.forEach((folder, i) => { variables[`p${i}`] = folder; });
  const target = (await query(ctx, site, text, variables)).repository?.ref?.target;
  if (!target) throw new Error('branch not found');
  return Object.fromEntries(folders.map((folder, i) => [folder,
    (target[`c${i}`]?.object?.entries ?? []).filter((e) => e.type === 'blob').map((e) => e.name)]));
}

/** A file's text at one commit plus that commit's date; null when either is missing. */
export async function readAtCommit(ctx, site, commitOid, filePath) {
  const text = `query($owner: String!, $name: String!, $expr: String!, $path: String!) {
    repository(owner: $owner, name: $name) { object(expression: $expr) { ... on Commit {
      oid committedDate file(path: $path) { type object { ${BLOB_TEXT} } } } } } }`;
  const data = await query(ctx, site, text, { expr: commitOid, path: filePath });
  const commit = data.repository?.object;
  if (!commit?.oid || commit.file?.type !== 'blob' || typeof commit.file.object?.text !== 'string') return null;
  if (commit.file.object.isTruncated) return null;
  return { text: commit.file.object.text, committedDate: commit.committedDate };
}

const isStale = (error) => error?.type === 'STALE_DATA' || /expected branch to point to/i.test(String(error?.message));

/**
 * Commit additions and deletions on the site branch, after the shared write guard.
 * @param {{ head: string, additions?: { path: string, bytes: Buffer }[], deletions?: string[], headline: string }} change
 * @returns {Promise<{ commit: string } | { stale: true }>}
 */
export async function commitFiles(ctx, site, { head, additions = [], deletions = [], headline }) {
  const input = {
    branch: { repositoryNameWithOwner: site.repo, branchName: site.branch },
    expectedHeadOid: head,
    message: { headline },
    fileChanges: {
      additions: additions.map((a) => ({ path: a.path, contents: a.bytes.toString('base64') })),
      deletions: deletions.map((p) => ({ path: p })),
    },
  };
  let problems;
  try {
    problems = await checkCommit(ctx, site, input);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    ctx.log('guard_error', { site: site.id, reason: error.message });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  if (problems.length) throw new HttpError(422, `Nie zapisano zmian. ${problems.join(' ')}`);
  const body = await graphql(ctx, site, COMMIT_MUTATION, { input });
  if (body.errors?.length) {
    if (body.errors.some(isStale)) return { stale: true };
    ctx.log('commit_failed', { site: site.id, reason: String(body.errors[0]?.message).slice(0, 120) });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
  const commit = body.data?.createCommitOnBranch?.commit?.oid;
  if (!commit) throw new HttpError(502, UPSTREAM_DOWN);
  return { commit };
}

const repoUrl = (ctx, site, tail) => `${ctx.upstreamBase}/repos/${encodeURIComponent(site.owner)}/${encodeURIComponent(site.repoName)}/${tail}`;
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

/** GET a REST resource of the site repo; `{ status, body }` with parsed JSON (null when not JSON). */
export async function restJson(ctx, site, tail, params = {}) {
  const search = new URLSearchParams(params).toString();
  const response = await upstreamFetch(ctx, site, `${repoUrl(ctx, site, tail)}${search ? `?${search}` : ''}`);
  let body = null;
  try { body = await response.json(); } catch { /* not JSON */ }
  return { status: response.status, body };
}

/** Commits that touched one file on the site branch, newest first. */
export async function fileHistory(ctx, site, filePath) {
  const { status, body } = await restJson(ctx, site, 'commits', { sha: site.branch, path: filePath, per_page: '30' });
  if (status !== 200 || !Array.isArray(body)) throw new HttpError(502, UPSTREAM_DOWN);
  return body;
}

/** Raw bytes of a file on the site branch; null when missing. */
export async function readRawFile(ctx, site, filePath) {
  const url = `${repoUrl(ctx, site, `contents/${encodePath(filePath)}`)}?ref=${encodeURIComponent(site.branch)}`;
  const response = await upstreamFetch(ctx, site, url, { accept: 'application/vnd.github.raw+json' });
  if (response.status === 404) return null;
  if (!response.ok) throw new HttpError(502, UPSTREAM_DOWN);
  // A folder answers with a plain JSON listing even in raw mode; a file answers with the GitHub
  // raw media type (`application/vnd.github.raw+json`), which also contains "json".
  if (String(response.headers.get('content-type')).startsWith('application/json')) return null;
  return Buffer.from(await response.arrayBuffer());
}
