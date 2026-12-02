import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Secrets (codes, link/poll/cookie secrets, tokens) are stored only as SHA-256 hashes, so a copy
// of this file does not let anyone sign in.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS editors (
  site_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (site_id, email)
);
CREATE TABLE IF NOT EXISTS logins (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  email TEXT NOT NULL,
  is_editor INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  link_hash TEXT NOT NULL,
  poll_hash TEXT NOT NULL,
  cookie_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  consumed_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  email TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_expires INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  prev_refresh_hash TEXT,
  refresh_expires INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS sessions_prev ON sessions (prev_refresh_hash);
CREATE TABLE IF NOT EXISTS rate_events (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_events_key ON rate_events (key, at);
`;

/**
 * Open (and create when missing) the gateway database.
 * @param {string} dataDir Data directory; the file is gateway.db inside it.
 * @returns {DatabaseSync}
 */
export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'gateway.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  return db;
}

/** Normalise an email for lookups: editors type it in any case. */
export const normEmail = (email) => String(email ?? '').trim().toLowerCase();

export function addEditor(db, siteId, email, name = '') {
  db.prepare(
    `INSERT INTO editors (site_id, email, name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (site_id, email) DO UPDATE SET name = excluded.name`,
  ).run(siteId, normEmail(email), name, Date.now());
}

/** Remove an editor and end their sessions right away. */
export function removeEditor(db, siteId, email) {
  const e = normEmail(email);
  const result = db.prepare('DELETE FROM editors WHERE site_id = ? AND email = ?').run(siteId, e);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE site_id = ? AND email = ? AND revoked_at IS NULL')
    .run(Date.now(), siteId, e);
  return result.changes > 0;
}

export function getEditor(db, siteId, email) {
  return db.prepare('SELECT site_id, email, name FROM editors WHERE site_id = ? AND email = ?')
    .get(siteId, normEmail(email)) ?? null;
}

export function listEditors(db, siteId) {
  return db.prepare('SELECT email, name, created_at FROM editors WHERE site_id = ? ORDER BY email').all(siteId);
}

/** Count events for a rate-limit key inside the window. */
export function countEvents(db, key, windowMs, now = Date.now()) {
  return db.prepare('SELECT COUNT(*) AS n FROM rate_events WHERE key = ? AND at > ?').get(key, now - windowMs).n;
}

export function recordEvent(db, key, now = Date.now()) {
  db.prepare('INSERT INTO rate_events (key, at) VALUES (?, ?)').run(key, now);
}

/** Drop rows nobody can use any more, so the file does not grow forever. */
export function pruneDb(db, now = Date.now()) {
  db.prepare('DELETE FROM rate_events WHERE at < ?').run(now - 24 * 60 * 60 * 1000);
  db.prepare('DELETE FROM logins WHERE expires_at < ?').run(now - 24 * 60 * 60 * 1000);
  db.prepare('DELETE FROM sessions WHERE refresh_expires < ? OR revoked_at < ?')
    .run(now, now - 24 * 60 * 60 * 1000);
}
