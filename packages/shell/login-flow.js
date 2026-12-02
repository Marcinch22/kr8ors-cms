// Shared login logic for the shell (index.html) and the popup fallback (auth.html).
// Nothing here touches document or window at import time, so Node tests can import it.

export const TOKEN_KEY = 'kr8ors-cms.token';
export const REFRESH_KEY = 'kr8ors-cms.refresh';
export const SVELTIA_USER_KEY = 'sveltia-cms.user';
export const SVELTIA_PREFS_KEY = 'sveltia-cms.prefs';

export const CODE_LENGTH = 6;
export const POLL_INTERVAL_MS = 2000;
// Matches the gateway's code lifetime: after that the email link cannot confirm either.
export const POLL_LIMIT_MS = 30 * 60 * 1000;
export const RESEND_DELAY_MS = 30 * 1000;

export const NETWORK_ERROR = 'Brak połączenia. Spróbuj ponownie za chwilę.';
export const GENERIC_ERROR = 'Coś poszło nie tak. Spróbuj ponownie za chwilę.';

// Decap's popup protocol uses "authorizing:github" as the ping; the brief named
// "authorization:github". Sending both is harmless: the opener ignores the one it
// does not know, and we accept an echo of either.
export const HANDSHAKE_PINGS = ['authorizing:github', 'authorization:github'];
export const SUCCESS_PREFIX = 'authorization:github:success:';

export function digitsOnly(text) {
  return String(text ?? '').replace(/\D/g, '');
}

// Mail apps and SMS often wrap the code in text ("Twój kod: 123 456").
export function parsePastedCode(text) {
  const digits = digitsOnly(text);
  return digits.length === CODE_LENGTH ? digits.split('') : null;
}

// One handler covers typing, paste and iOS one-time-code autofill, which all
// arrive as "some characters landed in box N".
export function fillDigits(current, index, text) {
  const full = parsePastedCode(text);
  if (full) return { digits: full, focus: CODE_LENGTH - 1 };
  const digits = Array.from({ length: CODE_LENGTH }, (_, i) => current[i] ?? '');
  const incoming = digitsOnly(text);
  if (!incoming) {
    digits[index] = '';
    return { digits, focus: index };
  }
  let position = index;
  for (const digit of incoming) {
    if (position >= CODE_LENGTH) break;
    digits[position] = digit;
    position += 1;
  }
  return { digits, focus: Math.min(position, CODE_LENGTH - 1) };
}

export function isCodeComplete(digits) {
  return digits.length === CODE_LENGTH && digits.every((d) => /^\d$/.test(d));
}

export function isPlausibleEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? '').trim());
}

export function buildSveltiaUser(token, refreshToken, user = {}) {
  return {
    backendName: 'github',
    token,
    refreshToken: refreshToken ?? '',
    // Sveltia matches this id when another tab refreshes the token.
    ...(user?.id !== undefined && { id: user.id }),
    name: user?.name ?? '',
    login: user?.login ?? '',
    email: user?.email ?? '',
  };
}

function parseObject(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

// Sveltia keeps other editor preferences in the same key; we only force the locale.
export function mergePrefs(raw, patch) {
  return JSON.stringify({ ...parseObject(raw), ...patch });
}

export function isHandshakeEcho(data) {
  return typeof data === 'string' && HANDSHAKE_PINGS.includes(data);
}

export function formatSuccessMessage(token, refreshToken) {
  return SUCCESS_PREFIX + JSON.stringify({ token, refreshToken });
}

// Sveltia drops its user record (or its token) when the editor signs out inside it,
// and swaps the token when it refreshes it through /auth/access_token. Returns
// {action:'signOut'}, {action:'keep'} or {action:'sync', token, refreshToken}.
export function checkSveltiaUser(rawSveltiaUser, ownToken) {
  const user = rawSveltiaUser ? parseObject(rawSveltiaUser) : {};
  if (typeof user.token !== 'string' || !user.token) return { action: 'signOut' };
  if (user.token === ownToken) return { action: 'keep' };
  const refreshToken = typeof user.refreshToken === 'string' ? user.refreshToken : null;
  return { action: 'sync', token: user.token, refreshToken };
}

export function errorMessage(body) {
  const message = body && typeof body.message === 'string' ? body.message.trim() : '';
  return message || GENERIC_ERROR;
}

export function resendLabel(msLeft) {
  if (msLeft <= 0) return 'Wyślij kod ponownie';
  return `Wyślij kod ponownie (za ${Math.ceil(msLeft / 1000)} s)`;
}

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readStore(key) {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStore(key, value) {
  try {
    storage()?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStore(key) {
  try {
    storage()?.removeItem(key);
  } catch {
    // Storage blocked: nothing to remove.
  }
}

// Returns {ok:true, status, data} or {ok:false, status, message}; status 0 = no network.
export async function callApi(path, { method = 'GET', body, token, fetchImpl } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await doFetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0, message: NETWORK_ERROR };
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return { ok: true, status: response.status, data };
  const message = response.status >= 500 ? GENERIC_ERROR : errorMessage(data);
  return { ok: false, status: response.status, message };
}

// POST /auth/access_token with the refresh token. Returns {token, refreshToken} or null when
// the session has ended (and also on a network error: the caller then keeps the old pair).
export async function refreshTokens(refreshToken, { fetchImpl } = {}) {
  if (!refreshToken) return { ok: false, ended: true };
  const result = await callApi('/auth/access_token', {
    method: 'POST',
    body: { grant_type: 'refresh_token', refresh_token: refreshToken },
    fetchImpl,
  });
  if (result.ok && result.data?.access_token) {
    return { ok: true, token: result.data.access_token, refreshToken: result.data.refresh_token ?? refreshToken };
  }
  // 0 = no network, 5xx = gateway trouble: the session may still be good.
  return { ok: false, ended: result.status !== 0 && result.status < 500 };
}

// Wraps refreshTokens so parallel callers share one request (refresh tokens rotate).
export function createRefresher({ readRefresh, store, onEnded, fetchImpl }) {
  let pending = null;
  return () => {
    pending ??= (async () => {
      const result = await refreshTokens(readRefresh(), { fetchImpl });
      if (result.ok) {
        store(result.token, result.refreshToken);
        return result.token;
      }
      if (result.ended) onEnded?.();
      return null;
    })().finally(() => { pending = null; });
    return pending;
  };
}

export const api = {
  site: (opts) => callApi('/api/site', opts),
  session: (token, opts) => callApi('/api/session', { ...opts, token }),
  start: (email, opts) => callApi('/api/auth/start', { ...opts, method: 'POST', body: { email } }),
  verify: (loginId, code, opts) =>
    callApi('/api/auth/verify', { ...opts, method: 'POST', body: { loginId, code } }),
  poll: (loginId, pollSecret, opts) =>
    callApi(
      `/api/auth/poll?l=${encodeURIComponent(loginId)}&p=${encodeURIComponent(pollSecret)}`,
      opts,
    ),
  logout: (token, opts) => callApi('/api/auth/logout', { ...opts, method: 'POST', token }),
};

function shouldStopPolling(result) {
  // 4xx means the login no longer exists; 429 only asks us to slow down.
  return !result.ok && result.status >= 400 && result.status < 500 && result.status !== 429;
}

// Polls until the email link is opened on any device. Timers are injectable for tests.
export function startPolling({
  loginId,
  pollSecret,
  onConfirmed,
  onExpired,
  fetchImpl,
  now = Date.now,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (id) => clearTimeout(id),
}) {
  const startedAt = now();
  let timer = null;
  let stopped = false;
  const stop = () => {
    stopped = true;
    if (timer !== null) cancel(timer);
  };
  const tick = async () => {
    if (stopped) return;
    if (now() - startedAt >= POLL_LIMIT_MS) {
      stop();
      onExpired?.();
      return;
    }
    const result = await api.poll(loginId, pollSecret, { fetchImpl });
    if (stopped) return;
    const data = result.ok ? result.data : null;
    if (data?.status === 'confirmed' && data.token) {
      stop();
      onConfirmed({ token: data.token, refreshToken: data.refreshToken, user: data.user });
      return;
    }
    if (shouldStopPolling(result)) return stop();
    timer = schedule(tick, POLL_INTERVAL_MS);
  };
  timer = schedule(tick, POLL_INTERVAL_MS);
  return stop;
}
