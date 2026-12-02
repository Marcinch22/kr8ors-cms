import { randomInt } from 'node:crypto';

import { LIMITS } from './config.mjs';
import { countEvents, getEditor, normEmail, recordEvent } from './db.mjs';
import { loginMessage } from './mail.mjs';
import { createSession, matchesHash, randomToken, sha256, userFor } from './sessions.mjs';

export const LOGIN_COOKIE = 'k8login';

const MSG = {
  badEmail: 'Wpisz poprawny adres e-mail.',
  tooMany: 'Za dużo prób logowania. Spróbuj ponownie za 15 minut.',
  tooManyCodes: 'Za dużo błędnych kodów. Spróbuj ponownie jutro albo skontaktuj się z Kr8ors.',
  expired: 'Kod wygasł albo jest nieprawidłowy. Poproś o nowy kod.',
  attempts: 'Za dużo błędnych prób. Poproś o nowy kod.',
  wrongCode: 'Nieprawidłowy kod. Sprawdź go i wpisz ponownie.',
  gone: 'To logowanie wygasło. Poproś o nowy kod.',
};

const fail = (status, message) => ({ status, body: { message } });
const isEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/** Rate-limit check shared by every start: the same rule for editors and strangers. */
function startLimited(db, siteId, email, ip, now) {
  const ipKey = `start-ip:${ip}`;
  const emailKey = `start-email:${siteId}:${email}`;
  if (countEvents(db, ipKey, LIMITS.startsPerIp.windowMs, now) >= LIMITS.startsPerIp.count) return true;
  if (countEvents(db, emailKey, LIMITS.startsPerEmail.windowMs, now) >= LIMITS.startsPerEmail.count) return true;
  recordEvent(db, ipKey, now);
  recordEvent(db, emailKey, now);
  return false;
}

/**
 * POST /api/auth/start. Same answer for editors and strangers; only editors get a mail, which is
 * sent from the queue after the response so timing does not tell them apart either.
 * @returns {{ status: number, body: object, cookie?: string }}
 */
export function startLogin({ db, mailer, config }, { site, email: rawEmail, ip }, now = Date.now()) {
  const email = normEmail(rawEmail);
  if (!isEmail(email)) return fail(400, MSG.badEmail);
  if (startLimited(db, site.id, email, ip, now)) return fail(429, MSG.tooMany);
  const editor = getEditor(db, site.id, email);
  const loginId = randomToken(16);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const linkSecret = randomToken();
  const pollSecret = randomToken();
  const cookieSecret = randomToken();
  db.prepare(
    `INSERT INTO logins (id, site_id, email, is_editor, code_hash, link_hash, poll_hash, cookie_hash,
       created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(loginId, site.id, email, editor ? 1 : 0, sha256(code), sha256(linkSecret), sha256(pollSecret),
    sha256(cookieSecret), now, now + LIMITS.codeTtlMs);
  if (editor) {
    // Built from the registry, never from the Host header, so a forged header cannot redirect it.
    const link = `${config.publicScheme}://${site.hosts[0]}/auth/confirm?l=${loginId}&t=${linkSecret}`;
    mailer.send(loginMessage({ to: email, siteName: site.name, code, link }));
  }
  return { status: 200, body: { loginId, pollSecret }, cookie: cookieSecret };
}

function liveLogin(db, site, loginId, now) {
  if (typeof loginId !== 'string' || loginId.length > 64) return null;
  const row = db.prepare('SELECT * FROM logins WHERE id = ?').get(loginId);
  if (!row || row.site_id !== site.id || row.consumed_at || row.expires_at <= now) return null;
  return row;
}

function finishLogin(db, site, login, now) {
  db.prepare('UPDATE logins SET consumed_at = ? WHERE id = ?').run(now, login.id);
  const editor = getEditor(db, site.id, login.email);
  if (!editor) return null;
  const { token, refreshToken } = createSession(db, site.id, editor.email, now);
  return { token, refreshToken, user: userFor(site.id, editor) };
}

/** POST /api/auth/verify {loginId, code}. */
export function verifyCode({ db }, { site, loginId, code }, now = Date.now()) {
  const login = liveLogin(db, site, loginId, now);
  if (!login) return fail(400, MSG.expired);
  const wrongKey = `wrong:${site.id}:${login.email}`;
  if (countEvents(db, wrongKey, LIMITS.wrongCodesPerEmail.windowMs, now) >= LIMITS.wrongCodesPerEmail.count) {
    return fail(429, MSG.tooManyCodes);
  }
  if (login.attempts >= LIMITS.maxCodeAttempts) return fail(400, MSG.attempts);
  const digits = String(code ?? '').replace(/\s/g, '');
  const ok = /^\d{6}$/.test(digits) && matchesHash(digits, login.code_hash) && login.is_editor === 1;
  if (!ok) {
    db.prepare('UPDATE logins SET attempts = attempts + 1 WHERE id = ?').run(login.id);
    recordEvent(db, wrongKey, now);
    return fail(400, login.attempts + 1 >= LIMITS.maxCodeAttempts ? MSG.attempts : MSG.wrongCode);
  }
  const result = finishLogin(db, site, login, now);
  return result ? { status: 200, body: result } : fail(400, MSG.expired);
}

/**
 * POST /auth/confirm (the button on the page behind the email link). Works only in the browser
 * that asked for the code (k8login cookie), so a forwarded or intercepted link is useless; other
 * devices use the code instead.
 * @returns {boolean} Whether the login is now confirmed.
 */
export function confirmLink({ db }, { site, loginId, linkSecret, cookie }, now = Date.now()) {
  const login = liveLogin(db, site, loginId, now);
  if (!login || login.confirmed_at || login.is_editor !== 1) return false;
  if (!matchesHash(linkSecret, login.link_hash)) return false;
  if (!matchesHash(cookie, login.cookie_hash)) return false;
  db.prepare('UPDATE logins SET confirmed_at = ? WHERE id = ?').run(now, login.id);
  return true;
}

/** GET /api/auth/poll?l=&p= : the tab that started the login waits for the link to be confirmed. */
export function pollLogin({ db }, { site, loginId, pollSecret }, now = Date.now()) {
  const login = liveLogin(db, site, loginId, now);
  if (!login || !matchesHash(pollSecret, login.poll_hash)) return fail(404, MSG.gone);
  if (!login.confirmed_at) return { status: 200, body: { status: 'pending' } };
  const result = finishLogin(db, site, login, now);
  return result ? { status: 200, body: { status: 'confirmed', ...result } } : fail(404, MSG.gone);
}

/** Read one cookie value from the Cookie header. */
export function readCookie(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

export function loginCookieHeader(value, secure) {
  const maxAge = Math.floor(LIMITS.codeTtlMs / 1000);
  return `${LOGIN_COOKIE}=${value}; Path=/auth; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
