import { API_HEADERS, drain, sendJson } from './http-utils.mjs';
import { userFor } from './sessions.mjs';

// Deny by default: only these read routes under /repos/{owner}/{repo}/ reach GitHub. Tokens:
// '*' one segment, '**' one or more segments, 'SHA' a hex object id, 'NUM' a number.
const REPO_ROUTES = [
  [],
  ['git', 'trees', '**'],
  ['git', 'blobs', 'SHA'],
  ['git', 'ref', '**'],
  ['git', 'refs'],
  ['git', 'refs', '**'],
  ['git', 'commits', 'SHA'],
  ['commits'],
  ['commits', '*'],
  ['commits', '*', 'status'],
  ['commits', '*', 'statuses'],
  ['commits', '*', 'check-runs'],
  ['branches'],
  ['branches', '**'],
  ['contents'],
  ['contents', '**'],
  ['deployments'],
  ['deployments', 'NUM', 'statuses'],
  ['pulls'],
  ['pulls', 'NUM'],
  ['pulls', 'NUM', 'files'],
];
const QUERY_KEYS = new Set(['recursive', 'per_page', 'page', 'ref', 'sha', 'path', 'state', 'head', 'base',
  'environment', 'filter']);
const FORWARD_REQUEST_HEADERS = ['accept', 'if-none-match'];
const FORWARD_RESPONSE_HEADERS = ['content-type', 'etag', 'last-modified', 'x-ratelimit-limit',
  'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after'];
const SEGMENT_RE = /^[\p{L}\p{N}._@+ -]{1,255}$/u;
const READ_ONLY = 'Edytor może tylko czytać tę część repozytorium. Zmiany zapisuje się przez „Opublikuj”.';
const NOT_ALLOWED = 'Ta operacja nie jest dostępna w edytorze.';
export const UPSTREAM_DOWN = 'GitHub nie odpowiada. Spróbuj ponownie za chwilę.';

function tokenMatches(token, segment) {
  if (token === '*') return true;
  if (token === 'SHA') return /^[0-9a-f]{4,64}$/i.test(segment);
  if (token === 'NUM') return /^\d{1,12}$/.test(segment);
  return token === segment;
}

function routeMatches(route, tail) {
  if (route.at(-1) === '**') {
    const fixed = route.slice(0, -1);
    return tail.length > fixed.length && fixed.every((t, i) => tokenMatches(t, tail[i]));
  }
  return route.length === tail.length && route.every((t, i) => tokenMatches(t, tail[i]));
}

/** Decode and check each segment; the upstream URL is rebuilt only from these checked values. */
export function parseSegments(restPath) {
  const segments = [];
  for (const raw of restPath.split('/')) {
    let decoded;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!SEGMENT_RE.test(decoded) || decoded === '.' || decoded === '..') return null;
    segments.push(decoded);
  }
  return segments;
}

function cleanQuery(search) {
  const out = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(search)) {
    if (QUERY_KEYS.has(key) && value.length <= 200) out.append(key, value);
  }
  const text = out.toString();
  return text ? `?${text}` : '';
}

/**
 * Classify a REST call: answered here, forwarded, or refused.
 * @returns {{ kind: 'local', body: unknown } | { kind: 'forward', path: string, isRepo: boolean }
 *   | { kind: 'refuse', status: number, message: string }}
 */
export function planRest({ method, segments, site, session }) {
  const isRead = method === 'GET' || method === 'HEAD';
  if (segments.length === 1 && segments[0] === 'user') {
    return isRead ? { kind: 'local', body: userFor(site.id, session.editor) } : { kind: 'refuse', status: 403, message: NOT_ALLOWED };
  }
  if (segments.join('/') === 'user/repository_invitations') return { kind: 'local', body: [] };
  if (segments[0] !== 'repos' || segments.length < 3) return { kind: 'refuse', status: 403, message: NOT_ALLOWED };
  const [, owner, repo, ...tail] = segments;
  if (owner.toLowerCase() !== site.owner.toLowerCase() || repo.toLowerCase() !== site.repoName.toLowerCase()) {
    return { kind: 'refuse', status: 403, message: 'To repozytorium nie należy do tej strony.' };
  }
  if (!REPO_ROUTES.some((route) => routeMatches(route, tail))) return { kind: 'refuse', status: 403, message: NOT_ALLOWED };
  if (!isRead) return { kind: 'refuse', status: 403, message: READ_ONLY };
  const path = ['repos', site.owner, site.repoName, ...tail].map(encodeURIComponent).join('/');
  return { kind: 'forward', path: `/${path}`, isRepo: tail.length === 0 };
}

/** Upstream request headers: an allowlist plus the server-side token; nothing else from the browser. */
export function upstreamHeaders(req, token) {
  const headers = { 'user-agent': 'kr8ors-cms-gateway', 'x-github-api-version': '2022-11-28',
    authorization: `Bearer ${token}` };
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string' && value.length <= 300) headers[name] = value;
  }
  return headers;
}

function responseHeaders(upstream) {
  const headers = { ...API_HEADERS, vary: 'Authorization' };
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
}

/** The editor may push through the gateway, so Sveltia must see write access on the repo. */
function withEditorPermissions(buffer) {
  const repo = JSON.parse(buffer.toString('utf8'));
  repo.permissions = { admin: false, maintain: false, push: true, triage: false, pull: true };
  return Buffer.from(JSON.stringify(repo));
}

/** Handle /github/api/v3/* after the session and raw-path checks passed. */
export async function handleRest(ctx, req, res, { site, session, restPath, search }) {
  // Every REST call the gateway allows is a read; any body is thrown away unread by GitHub anyway.
  await drain(req);
  const segments = parseSegments(restPath);
  if (!segments) return sendJson(res, 400, { message: 'Nieprawidłowy adres.' });
  const plan = planRest({ method: req.method, segments, site, session });
  if (plan.kind === 'local') return sendJson(res, 200, plan.body);
  if (plan.kind === 'refuse') {
    ctx.log('rest_refused', { site: site.id, session: session.id, method: req.method, status: plan.status });
    return sendJson(res, plan.status, { message: plan.message });
  }
  let upstream;
  try {
    const token = await ctx.tokens.getUpstreamToken(site);
    upstream = await ctx.fetchImpl(`${ctx.upstreamBase}${plan.path}${cleanQuery(search)}`, {
      method: req.method, headers: upstreamHeaders(req, token), redirect: 'manual',
    });
  } catch (error) {
    ctx.log('upstream_error', { site: site.id, reason: error.message });
    return sendJson(res, 502, { message: UPSTREAM_DOWN });
  }
  if (upstream.status === 401) {
    // Our GitHub token went bad; a 401 here would make Sveltia think the editor's session expired.
    ctx.tokens.forget(site);
    return sendJson(res, 502, { message: UPSTREAM_DOWN });
  }
  let body = Buffer.from(await upstream.arrayBuffer());
  if (plan.isRepo && upstream.status === 200 && req.method === 'GET') body = withEditorPermissions(body);
  const headers = responseHeaders(upstream);
  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    return sendJson(res, 502, { message: UPSTREAM_DOWN });
  }
  if (upstream.status !== 304) headers['content-length'] = body.length;
  res.writeHead(upstream.status, headers);
  res.end(upstream.status === 304 || req.method === 'HEAD' ? undefined : body);
}
