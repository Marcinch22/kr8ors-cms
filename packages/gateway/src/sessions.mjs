import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { LIMITS } from './config.mjs';

export const sha256 = (value) => createHash('sha256').update(String(value)).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Compare a secret against a stored SHA-256 hex hash without leaking timing. */
export function matchesHash(secret, storedHash) {
  if (typeof secret !== 'string' || typeof storedHash !== 'string') return false;
  const a = Buffer.from(sha256(secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Stable numeric id for an editor: Sveltia compares user ids between tabs. */
export const editorId = (siteId, email) => Number.parseInt(sha256(`${siteId}\n${email}`).slice(0, 12), 16);

/** The user object Sveltia expects from GET /user, built from the editor record. */
export function userFor(siteId, editor) {
  return {
    id: editorId(siteId, editor.email),
    login: editor.email,
    name: editor.name || editor.email,
    email: editor.email,
    avatar_url: null,
    html_url: null,
  };
}

/**
 * Start a session after a successful login. The browser gets two opaque tokens; the database keeps
 * only their hashes.
 */
export function createSession(db, siteId, email, now = Date.now()) {
  const id = randomToken(12);
  const token = `k8a_${randomToken()}`;
  const refreshToken = `k8r_${randomToken()}`;
  db.prepare(
    `INSERT INTO sessions (id, site_id, email, access_hash, access_expires, refresh_hash,
       refresh_expires, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, siteId, email, sha256(token), now + LIMITS.accessTtlMs, sha256(refreshToken),
    now + LIMITS.refreshTtlMs, now);
  return { id, token, refreshToken };
}

const SESSION_SELECT = `SELECT s.*, e.name AS editor_name FROM sessions s
  JOIN editors e ON e.site_id = s.site_id AND e.email = s.email`;

/**
 * Find the live session for an access token on this site. The join with editors means a removed
 * editor loses access at once. The access token slides: each use within its lifetime extends it.
 */
export function findSession(db, site, token, now = Date.now()) {
  if (typeof token !== 'string' || !token.startsWith('k8a_')) return null;
  const row = db.prepare(`${SESSION_SELECT} WHERE s.access_hash = ?`).get(sha256(token));
  if (!row || row.site_id !== site.id || row.revoked_at || row.access_expires <= now) return null;
  if (row.refresh_expires <= now) return null;
  // Writing on every request would be wasteful; extend only after a few minutes.
  if (now + LIMITS.accessTtlMs - row.access_expires > 5 * 60 * 1000) {
    const next = Math.min(now + LIMITS.accessTtlMs, row.refresh_expires);
    db.prepare('UPDATE sessions SET access_expires = ? WHERE id = ?').run(next, row.id);
  }
  return { id: row.id, siteId: row.site_id, editor: { email: row.email, name: row.editor_name } };
}

/**
 * Swap a refresh token for a new pair (rotation). A refresh token that was already rotated away
 * means someone holds a copy, so the whole session is revoked.
 * @returns {{ token: string, refreshToken: string } | null}
 */
export function refreshSession(db, site, refreshToken, now = Date.now()) {
  if (typeof refreshToken !== 'string' || !refreshToken.startsWith('k8r_')) return null;
  const hash = sha256(refreshToken);
  const row = db.prepare(`${SESSION_SELECT} WHERE s.refresh_hash = ?`).get(hash);
  if (!row) {
    const reused = db.prepare('SELECT id FROM sessions WHERE prev_refresh_hash = ? AND revoked_at IS NULL').get(hash);
    if (reused) {
      revokeSession(db, reused.id, now);
      console.warn(JSON.stringify({ event: 'refresh_reuse', session: reused.id }));
    }
    return null;
  }
  if (row.site_id !== site.id || row.revoked_at || row.refresh_expires <= now) return null;
  const token = `k8a_${randomToken()}`;
  const nextRefresh = `k8r_${randomToken()}`;
  db.prepare(
    `UPDATE sessions SET access_hash = ?, access_expires = ?, refresh_hash = ?, prev_refresh_hash = ?
     WHERE id = ?`,
  ).run(sha256(token), Math.min(now + LIMITS.accessTtlMs, row.refresh_expires), sha256(nextRefresh), hash, row.id);
  return { token, refreshToken: nextRefresh };
}

export function revokeSession(db, id, now = Date.now()) {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now, id);
}

/** Read the token from `Authorization: Bearer x` or Sveltia's `Authorization: token x`. */
export function tokenFromRequest(req) {
  const header = req.headers.authorization ?? '';
  const match = /^(?:Bearer|token)\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}
