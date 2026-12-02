// Studio content API: /api/content/*, /api/media, /api/status. Bearer session on every route.
import { drain, HttpError, sendJson } from './http-utils.mjs';
import { ENTRY_ID_RE, entryPath, idFromName, readEntryText } from './content-files.mjs';
import { listFolders, readAtHead } from './content-github.mjs';
import { createEntry, deleteEntry, entryHistory, restoreEntry, saveEntry } from './content-write.mjs';
import { deployStatus } from './deploy-status.mjs';
import { routeMedia } from './routes-media.mjs';
import { SESSION_EXPIRED } from './routes-auth.mjs';
import { findSession, tokenFromRequest } from './sessions.mjs';

const NOT_ENABLED = 'Edytor nie jest jeszcze włączony dla tej strony.';
const NO_COLLECTION = 'Nie ma takiego rodzaju treści na tej stronie.';
const BAD_ID = 'Nieprawidłowy adres wpisu.';
export const NO_ENTRY = 'Nie znaleziono tego wpisu.';
const BAD_REQUEST = 'Nieprawidłowe zapytanie.';

/** Guard rules and Studio description of one collection; both must exist and agree on the folder. */
export function findCollection(site, name) {
  const studio = site.studio?.collections?.find((c) => c.name === name);
  const guard = site.rules.collections.find((c) => c.name === name);
  if (!studio || !guard || studio.folder !== guard.folder || studio.extension !== guard.extension) return null;
  return { studio, guard };
}

async function listCollections({ ctx, res, site }) {
  const pairs = site.studio.collections.map((c) => findCollection(site, c.name)).filter(Boolean);
  const names = await listFolders(ctx, site, pairs.map((p) => p.guard.folder));
  const collections = pairs.map(({ studio, guard }) => ({
    name: studio.name, label: studio.label, icon: studio.icon ?? 'list',
    count: names[guard.folder].filter((n) => idFromName(guard, n)).length,
  }));
  return sendJson(res, 200, { site: { name: site.name, siteUrl: site.siteUrl ?? null }, collections });
}

const firstField = (studio, widget) => studio.fields?.find((f) => f.widget === widget)?.name;

/** One list row: title from the identifier field, plus the first date and image field when set. */
function listRow({ studio, guard }, id, text) {
  const row = { id, title: id };
  try {
    const { data } = readEntryText(text ?? '', guard, entryPath(guard, id));
    if (data[studio.identifier] != null && data[studio.identifier] !== '') row.title = String(data[studio.identifier]);
    const dateField = firstField(studio, 'date');
    const imageField = firstField(studio, 'image');
    if (dateField && typeof data[dateField] === 'string') row.date = data[dateField];
    if (imageField && typeof data[imageField] === 'string') row.image = data[imageField];
  } catch {
    // A broken file still shows up in the list, so the editor can open and fix it.
  }
  return row;
}

async function listEntries({ ctx, res, site, coll }) {
  const { entry } = await readAtHead(ctx, site, coll.guard.folder);
  const files = entry?.type === 'tree' ? entry.entries.filter((e) => e.type === 'blob') : [];
  const entries = files
    .map((e) => ({ id: idFromName(coll.guard, e.name), text: e.text }))
    .filter((e) => e.id)
    .map((e) => listRow(coll, e.id, e.text));
  entries.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title, 'pl'));
  return sendJson(res, 200, { entries });
}

async function readEntry({ ctx, res, site, coll, id }) {
  const filePath = entryPath(coll.guard, id);
  const { entry } = await readAtHead(ctx, site, filePath);
  if (entry?.type !== 'blob' || entry.text == null) return sendJson(res, 404, { message: NO_ENTRY });
  let parsed;
  try {
    parsed = readEntryText(entry.text, coll.guard, filePath);
  } catch (error) {
    return sendJson(res, 422, { message: error.message, errors: [{ field: '', message: error.message }] });
  }
  return sendJson(res, 200, { id, path: filePath, sha: entry.oid, ...parsed });
}

const ENTRY_ROUTES = {
  'GET /': readEntry,
  'PUT /': saveEntry,
  'DELETE /': deleteEntry,
  'GET /history': entryHistory,
  'POST /restore': restoreEntry,
};

/** /api/content/... after the session and studio checks. */
async function routeContentPath(env, parts) {
  const { req, res, site } = env;
  if (parts.length === 0) return req.method === 'GET' ? listCollections(env) : methodNotAllowed(env);
  if (parts.length === 1 && parts[0] === 'schema') return req.method === 'GET' ? sendJson(res, 200, site.studio) : methodNotAllowed(env);
  const coll = findCollection(site, parts[0]);
  if (!coll) return drainAnd(env, 404, NO_COLLECTION);
  if (parts.length === 1) {
    if (req.method === 'GET') return listEntries({ ...env, coll });
    if (req.method === 'POST') return createEntry({ ...env, coll });
    return methodNotAllowed(env);
  }
  if (!ENTRY_ID_RE.test(parts[1]) || parts.length > 3) return drainAnd(env, 400, BAD_ID);
  const handler = ENTRY_ROUTES[`${req.method} /${parts[2] ?? ''}`];
  if (!handler) return methodNotAllowed(env);
  return handler({ ...env, coll, id: parts[1] });
}

async function drainAnd({ req, res }, status, message) {
  await drain(req);
  return sendJson(res, status, { message });
}

const methodNotAllowed = (env) => drainAnd(env, 405, BAD_REQUEST);

const isStudioApi = (rawPath) => rawPath === '/api/status' || rawPath === '/api/media'
  || rawPath === '/api/content' || rawPath.startsWith('/api/content/');

/**
 * Studio API routes.
 * @returns {Promise<boolean>} Whether the request was handled.
 */
export async function routeContent(ctx, req, res, { site, rawPath, url }) {
  if (!isStudioApi(rawPath)) return false;
  const env = { ctx, req, res, site, url };
  const session = findSession(ctx.db, site, tokenFromRequest(req));
  if (!session) {
    await drainAnd(env, 401, SESSION_EXPIRED);
    return true;
  }
  if (!site.studio) {
    await drainAnd(env, 404, NOT_ENABLED);
    return true;
  }
  env.session = session;
  try {
    if (rawPath === '/api/status') await (req.method === 'GET' ? deployStatus(env) : methodNotAllowed(env));
    else if (rawPath === '/api/media') await routeMedia(env);
    else await routeContentPath(env, rawPath.split('/').slice(3));
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    await drain(req);
    if (!res.headersSent) sendJson(res, error.status, { message: error.message });
  }
  return true;
}
