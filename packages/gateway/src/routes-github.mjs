import { drain, sendJson } from './http-utils.mjs';
import { handleGraphql } from './proxy-graphql.mjs';
import { handleRest } from './proxy-rest.mjs';
import { SESSION_EXPIRED } from './routes-auth.mjs';
import { findSession, tokenFromRequest } from './sessions.mjs';

const REST_PREFIX = '/github/api/v3/';

/**
 * /github/* : the only way the browser reaches GitHub. A 401 here makes Sveltia call
 * /auth/access_token and retry once with the new token.
 */
export async function routeGithub(ctx, req, res, { site, rawPath, url }) {
  const session = findSession(ctx.db, site, tokenFromRequest(req));
  if (!session) {
    await drain(req);
    return sendJson(res, 401, { message: SESSION_EXPIRED });
  }
  if (rawPath === '/github/graphql') {
    if (req.method !== 'POST') return sendJson(res, 405, { message: 'Nieprawidłowe zapytanie.' });
    return handleGraphql(ctx, req, res, { site, session });
  }
  if (rawPath.startsWith(REST_PREFIX) && rawPath.length > REST_PREFIX.length) {
    return handleRest(ctx, req, res, { site, session, restPath: rawPath.slice(REST_PREFIX.length), search: url.search });
  }
  await drain(req);
  return sendJson(res, 403, { message: 'Ta operacja nie jest dostępna w edytorze.' });
}
