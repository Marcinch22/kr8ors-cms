import { LIMITS } from './config.mjs';
import { confirmLink, LOGIN_COOKIE, loginCookieHeader, pollLogin, readCookie, startLogin, verifyCode } from './auth.mjs';
import { getEditor } from './db.mjs';
import { clientIp, readFields, sendJson } from './http-utils.mjs';
import { findSession, refreshSession, revokeSession, tokenFromRequest, userFor } from './sessions.mjs';
import { buildConfigYml } from './static.mjs';

export const SESSION_EXPIRED = 'Sesja wygasła. Zaloguj się ponownie.';

const publicSite = (site) => ({ id: site.id, name: site.name, siteUrl: site.siteUrl ?? null,
  logoUrl: site.logoUrl ?? null, trustNote: site.trustNote ?? null });

/** JSON-only POSTs: a cross-site HTML form cannot send application/json without a CORS preflight. */
const isJson = (req) => String(req.headers['content-type'] ?? '').startsWith('application/json');

async function apiStart(ctx, req, res, site) {
  if (!isJson(req)) return sendJson(res, 415, { message: 'Nieprawidłowe zapytanie.' });
  const { email } = await readFields(req, LIMITS.maxJsonBodyBytes);
  const result = startLogin(ctx, { site, email, ip: clientIp(req, ctx.config.trustProxy) });
  const headers = result.cookie ? { 'set-cookie': loginCookieHeader(result.cookie, ctx.config.publicScheme === 'https') } : {};
  return sendJson(res, result.status, result.body, headers);
}

async function apiVerify(ctx, req, res, site) {
  if (!isJson(req)) return sendJson(res, 415, { message: 'Nieprawidłowe zapytanie.' });
  const { loginId, code } = await readFields(req, LIMITS.maxJsonBodyBytes);
  const result = verifyCode(ctx, { site, loginId, code });
  if (result.status === 200) ctx.log('login', { site: site.id, via: 'code' });
  return sendJson(res, result.status, result.body);
}

async function confirmPost(ctx, req, res, site) {
  const fields = await readFields(req, LIMITS.maxJsonBodyBytes);
  const ok = confirmLink(ctx, { site, loginId: fields.l, linkSecret: fields.t, cookie: readCookie(req, LOGIN_COOKIE) });
  ctx.log('link_confirm', { site: site.id, ok });
  res.writeHead(303, { location: `/auth/confirm?ok=${ok ? 1 : 0}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end();
}

/** POST /auth/access_token: Sveltia's refresh call. OAuth-style answers, as Sveltia expects. */
async function accessToken(ctx, req, res, site) {
  const fields = await readFields(req, LIMITS.maxJsonBodyBytes);
  if (fields.grant_type !== 'refresh_token') return sendJson(res, 400, { error: 'unsupported_grant_type' });
  const pair = refreshSession(ctx.db, site, fields.refresh_token);
  if (!pair) return sendJson(res, 400, { error: 'invalid_grant', error_description: SESSION_EXPIRED });
  return sendJson(res, 200, { access_token: pair.token, refresh_token: pair.refreshToken, token_type: 'bearer' });
}

function sessionInfo(ctx, req, res, site) {
  const session = findSession(ctx.db, site, tokenFromRequest(req));
  if (!session) return sendJson(res, 401, { message: SESSION_EXPIRED });
  const editor = getEditor(ctx.db, site.id, session.editor.email);
  return sendJson(res, 200, { user: userFor(site.id, editor), site: publicSite(site) });
}

function logout(ctx, req, res, site) {
  const session = findSession(ctx.db, site, tokenFromRequest(req));
  if (session) revokeSession(ctx.db, session.id);
  return sendJson(res, 200, { ok: true });
}

function configYml(ctx, res, site, origin) {
  const text = buildConfigYml(site, origin);
  res.writeHead(200, { 'content-type': 'text/yaml; charset=utf-8', 'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/**
 * Login, session and config routes.
 * @returns {Promise<boolean>} Whether the request was handled.
 */
export async function routeAuth(ctx, req, res, { site, rawPath, url, origin }) {
  const key = `${req.method} ${rawPath}`;
  switch (key) {
    case 'GET /config.yml': configYml(ctx, res, site, origin); return true;
    case 'GET /api/site': sendJson(res, 200, publicSite(site)); return true;
    case 'POST /api/auth/start': await apiStart(ctx, req, res, site); return true;
    case 'POST /api/auth/verify': await apiVerify(ctx, req, res, site); return true;
    case 'GET /api/auth/poll': {
      const result = pollLogin(ctx, { site, loginId: url.searchParams.get('l'), pollSecret: url.searchParams.get('p') });
      if (result.body.status === 'confirmed') ctx.log('login', { site: site.id, via: 'link' });
      sendJson(res, result.status, result.body);
      return true;
    }
    case 'GET /api/session': sessionInfo(ctx, req, res, site); return true;
    case 'POST /api/auth/logout': logout(ctx, req, res, site); return true;
    case 'POST /auth/access_token': await accessToken(ctx, req, res, site); return true;
    case 'POST /auth/confirm': await confirmPost(ctx, req, res, site); return true;
    // The popup Sveltia opens, and the page behind the email link; both are shell pages.
    case 'GET /auth/authorize': return ctx.static.shell(res, 'auth.html');
    case 'GET /auth/confirm': return ctx.static.shell(res, 'confirm.html');
    default: return false;
  }
}
