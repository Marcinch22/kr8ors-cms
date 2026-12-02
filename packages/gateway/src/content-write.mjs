// Writes for the Studio content API: save, create, delete, restore, plus the entry history.
// Each write: read the head, check the file sha, build the text, validateFile, commit with
// expectedHeadOid. A head that moved between read and commit is retried once.
import { validateFile } from '../../astro-sync/src/validate.mjs';

import { LIMITS } from './config.mjs';
import { blobSha, editorLabel, entryPath, entryTextFromStudio, messageText, readEntryText, slugify } from './content-files.mjs';
import { commitFiles, fileHistory, readAtCommit, readAtHead } from './content-github.mjs';
import { HttpError, readJsonObject, sendJson } from './http-utils.mjs';
import { repoFileChecker } from './proxy-graphql.mjs';
import { UPSTREAM_DOWN } from './proxy-rest.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
const STALE_ENTRY = 'Ten wpis zmienił się w międzyczasie. Odśwież stronę, aby zobaczyć najnowszą wersję.';
const NO_ENTRY = 'Nie znaleziono tego wpisu.';
const BAD_REQUEST = 'Nieprawidłowe zapytanie.';
const INVALID = 'Nie zapisano zmian. Popraw zaznaczone pola.';

const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/** Field errors from the shared guard, with image checks against the head tree. */
async function validateAtHead(ctx, site, filePath, text, head) {
  try {
    const verdict = await validateFile(site.rules, filePath, text, { fileExists: repoFileChecker(ctx, site, head) });
    return verdict.ok ? [] : verdict.errors;
  } catch (error) {
    ctx.log('guard_error', { site: site.id, reason: error.message });
    throw new HttpError(502, UPSTREAM_DOWN);
  }
}

/** Run one write attempt; a stale head (someone else committed meanwhile) gets one more try. */
async function withRetry(attempt) {
  for (let i = 0; i < 2; i += 1) {
    const result = await attempt();
    if (!result.stale) return result;
  }
  throw new HttpError(409, STALE_ENTRY);
}

const titleOf = (coll, data, fallback) => messageText(isPlainObject(data) ? data[coll.studio.identifier] : '') || fallback;
const headline = (verb, coll, title, session, extra = '') =>
  `${verb}: ${messageText(coll.studio.label, 40)} „${title}”${extra} (${editorLabel(session)})`;

/** Read and check the body of PUT and POST. */
async function readEntryBody(req, needSha) {
  const input = await readJsonObject(req, LIMITS.maxContentBodyBytes);
  if (!isPlainObject(input.data)) throw new HttpError(400, BAD_REQUEST);
  if (input.body !== undefined && typeof input.body !== 'string') throw new HttpError(400, BAD_REQUEST);
  if (needSha && (typeof input.sha !== 'string' || !SHA_RE.test(input.sha))) throw new HttpError(400, BAD_REQUEST);
  return input;
}

/** Validate and commit one file text; answers 422 with field errors, or returns the commit. */
async function writeText({ ctx, res, site }, { filePath, text, head, title: message }) {
  const errors = await validateAtHead(ctx, site, filePath, text, head);
  if (errors.length) {
    sendJson(res, 422, { message: INVALID, errors });
    return { done: true };
  }
  const result = await commitFiles(ctx, site, { head, additions: [{ path: filePath, bytes: Buffer.from(text, 'utf8') }], headline: message });
  return result.stale ? { stale: true } : { commit: result.commit };
}

/** PUT /api/content/:c/:id {data, body?, sha} */
export async function saveEntry(env) {
  const { req, res, coll, id, session } = env;
  const input = await readEntryBody(req, true);
  const filePath = entryPath(coll.guard, id);
  const text = entryTextFromStudio({ guardCollection: coll.guard, studioCollection: coll.studio, filePath, data: input.data, body: input.body });
  const result = await withRetry(async () => {
    const { head, entry } = await readAtHead(env.ctx, env.site, filePath, { withText: false });
    if (entry?.type !== 'blob') throw new HttpError(404, NO_ENTRY);
    if (entry.oid !== input.sha) throw new HttpError(409, STALE_ENTRY);
    return writeText(env, { filePath, text, head, title: headline('Zmiana', coll, titleOf(coll, input.data, id), session) });
  });
  if (result.done) return undefined;
  env.ctx.log('content_saved', { site: env.site.id, session: session.id, collection: coll.guard.name });
  return sendJson(res, 200, { id, sha: blobSha(text), commit: result.commit });
}

/** POST /api/content/:c {data, body?}: the id is the slug of the identifier field. */
export async function createEntry(env) {
  const { req, res, coll, session } = env;
  const input = await readEntryBody(req, false);
  const id = slugify(input.data[coll.studio.identifier]) || 'wpis';
  const filePath = entryPath(coll.guard, id);
  const text = entryTextFromStudio({ guardCollection: coll.guard, studioCollection: coll.studio, filePath, data: input.data, body: input.body });
  const result = await withRetry(async () => {
    const { head, entry } = await readAtHead(env.ctx, env.site, filePath, { withText: false });
    if (entry) throw new HttpError(409, 'Wpis o takim tytule już istnieje. Zmień tytuł.');
    return writeText(env, { filePath, text, head, title: headline('Nowy wpis', coll, titleOf(coll, input.data, id), session) });
  });
  if (result.done) return undefined;
  env.ctx.log('content_created', { site: env.site.id, session: session.id, collection: coll.guard.name });
  return sendJson(res, 201, { id, sha: blobSha(text), commit: result.commit });
}

/** Title of the file at head for commit messages; the id when the file cannot be read. */
function currentTitle(coll, entry, filePath, id) {
  try {
    return titleOf(coll, readEntryText(entry.text ?? '', coll.guard, filePath).data, id);
  } catch {
    return id;
  }
}

/** DELETE /api/content/:c/:id?sha= */
export async function deleteEntry(env) {
  const { res, coll, id, session, url } = env;
  const sha = url.searchParams.get('sha') ?? '';
  if (!SHA_RE.test(sha)) throw new HttpError(400, BAD_REQUEST);
  const filePath = entryPath(coll.guard, id);
  const result = await withRetry(async () => {
    const { head, entry } = await readAtHead(env.ctx, env.site, filePath);
    if (entry?.type !== 'blob') throw new HttpError(404, NO_ENTRY);
    if (entry.oid !== sha) throw new HttpError(409, STALE_ENTRY);
    const message = headline('Usunięcie', coll, currentTitle(coll, entry, filePath, id), session);
    return commitFiles(env.ctx, env.site, { head, deletions: [filePath], headline: message });
  });
  env.ctx.log('content_deleted', { site: env.site.id, session: session.id, collection: coll.guard.name });
  return sendJson(res, 200, { id, commit: result.commit });
}

const WARSAW = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** `YYYY-MM-DD HH:MM` in Polish time. */
export const warsawTime = (iso) => WARSAW.format(new Date(iso)).replace('T', ' ');

/** POST /api/content/:c/:id/restore {sha}: a new commit with that version's text, validated. */
export async function restoreEntry(env) {
  const { req, res, coll, id, session } = env;
  const input = await readJsonObject(req, LIMITS.maxJsonBodyBytes);
  if (typeof input.sha !== 'string' || !SHA_RE.test(input.sha)) throw new HttpError(400, BAD_REQUEST);
  const filePath = entryPath(coll.guard, id);
  const old = await readAtCommit(env.ctx, env.site, input.sha, filePath);
  if (!old) throw new HttpError(404, 'Nie znaleziono tej wersji.');
  const title = currentTitle(coll, old, filePath, id);
  const message = headline('Przywrócenie', coll, title, session, ` z ${warsawTime(old.committedDate)}`);
  const sha = blobSha(old.text);
  const result = await withRetry(async () => {
    const { head, entry } = await readAtHead(env.ctx, env.site, filePath, { withText: false });
    if (entry?.oid === sha) return { commit: head };
    return writeText(env, { filePath, text: old.text, head, title: message });
  });
  if (result.done) return undefined;
  env.ctx.log('content_restored', { site: env.site.id, session: session.id, collection: coll.guard.name });
  return sendJson(res, 200, { id, sha, commit: result.commit });
}

/** Editor name from the trailing parentheses of the headline, else the git author. */
export function historyAuthor(message, gitAuthor) {
  const first = String(message ?? '').split('\n')[0];
  const match = /\(([^()]{1,80})\)\s*$/.exec(first);
  return match ? match[1].trim() : (gitAuthor ?? '');
}

/** GET /api/content/:c/:id/history */
export async function entryHistory(env) {
  const { res, coll, id } = env;
  const commits = await fileHistory(env.ctx, env.site, entryPath(coll.guard, id));
  const rows = commits.filter((c) => c && typeof c.sha === 'string').map((c) => ({
    sha: c.sha,
    date: c.commit?.author?.date ?? c.commit?.committer?.date ?? null,
    author: historyAuthor(c.commit?.message, c.commit?.author?.name),
    message: String(c.commit?.message ?? '').split('\n')[0],
  }));
  return sendJson(res, 200, rows);
}
