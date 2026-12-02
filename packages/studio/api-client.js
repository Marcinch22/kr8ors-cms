// Content API client (contract section 3). Every call sends the Bearer token; after a 401 it
// asks the shell for a fresh token once and retries. Results never throw:
// {ok:true, status, data} or {ok:false, status, message, data}; status 0 = no network.

export const NETWORK_ERROR = 'Brak połączenia z internetem. Sprawdź połączenie i spróbuj ponownie.';
export const GENERIC_ERROR = 'Coś poszło nie tak. Spróbuj ponownie za chwilę.';
export const EXPIRED_ERROR = 'Sesja wygasła. Zaloguj się ponownie.';

const enc = encodeURIComponent;

function messageOf(status, data) {
  if (status >= 500) return GENERIC_ERROR;
  const text = data && typeof data.message === 'string' ? data.message.trim() : '';
  return text || GENERIC_ERROR;
}

async function readResponse(response, as) {
  if (response.ok && as === 'blob') return { ok: true, status: response.status, data: await response.blob() };
  const data = await response.json().catch(() => null);
  if (response.ok) return { ok: true, status: response.status, data };
  return { ok: false, status: response.status, message: messageOf(response.status, data), data };
}

export function createApi({ getToken, refresh, fetchImpl } = {}) {
  const doFetch = (...args) => (fetchImpl ?? globalThis.fetch)(...args);
  let refreshing = null;

  async function attempt(path, { method = 'GET', body, as }, token) {
    const headers = { Accept: as === 'blob' ? '*/*' : 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const init = { method, headers, cache: 'no-store' };
      if (body !== undefined) init.body = JSON.stringify(body);
      return await readResponse(await doFetch(path, init), as);
    } catch {
      return { ok: false, status: 0, message: NETWORK_ERROR };
    }
  }

  // Several requests can hit a 401 at once; they share one refresh.
  function refreshOnce() {
    refreshing ??= Promise.resolve(refresh?.()).catch(() => null).finally(() => { refreshing = null; });
    return refreshing;
  }

  async function request(path, opts = {}) {
    const first = await attempt(path, opts, getToken?.());
    if (first.status !== 401) return first;
    const token = await refreshOnce();
    if (!token) return { ok: false, status: 401, message: EXPIRED_ERROR, expired: true };
    return attempt(path, opts, token);
  }

  const entryPath = (c, id) => `/api/content/${enc(c)}/${enc(id)}`;
  return {
    request,
    content: () => request('/api/content'),
    schema: () => request('/api/content/schema'),
    status: () => request('/api/status'),
    entries: (c) => request(`/api/content/${enc(c)}`),
    entry: (c, id) => request(entryPath(c, id)),
    save: (c, id, payload) => request(entryPath(c, id), { method: 'PUT', body: payload }),
    create: (c, payload) => request(`/api/content/${enc(c)}`, { method: 'POST', body: payload }),
    remove: (c, id, sha) => request(`${entryPath(c, id)}?sha=${enc(sha ?? '')}`, { method: 'DELETE' }),
    history: (c, id) => request(`${entryPath(c, id)}/history`),
    restore: (c, id, sha) => request(`${entryPath(c, id)}/restore`, { method: 'POST', body: { sha } }),
    mediaList: () => request('/api/media'),
    upload: (filename, contentBase64) =>
      request('/api/media', { method: 'POST', body: { filename, contentBase64 } }),
    mediaBlob: (path) => request(`/api/media?path=${enc(path)}`, { as: 'blob' }),
  };
}

// History answers are a plain array in the contract; accept a wrapped list as well.
export function historyList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.history)) return data.history;
  if (Array.isArray(data?.versions)) return data.versions;
  return [];
}

function errorKey(item) {
  // Accept "sections.1.heading", "sections[1].heading" and "/sections/1/heading".
  const key = String(item?.field ?? '')
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/\//g, '.')
    .replace(/^\./, '');
  if (!Number.isInteger(item?.tile)) return key;
  // Tile errors name the field without index plus a 0-based `tile`: put the index after the
  // tiles field name ("sections.heading" + tile 0 -> "sections.0.heading").
  const [head, ...rest] = key.split('.');
  return [head, item.tile, ...rest].join('.');
}

// 422 answers: {errors:[{field, tile?, message}]} -> {"sections.0.heading": message}.
export function serverFieldErrors(data) {
  const map = {};
  for (const item of Array.isArray(data?.errors) ? data.errors : []) {
    const key = errorKey(item);
    if (item?.message && !map[key]) map[key] = item.message;
  }
  return map;
}
