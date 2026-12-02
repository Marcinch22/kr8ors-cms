// Small HTTP helpers shared by the router and the proxies.

/** Headers on every API answer: never sniff, never render, never cache in shared proxies. */
export const API_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  'cache-control': 'private, no-cache',
  'referrer-policy': 'no-referrer',
};

export function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...API_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    ...headers,
  });
  res.end(text);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Read the request body with a hard size limit, so a huge upload cannot fill memory.
 * @returns {Promise<Buffer>}
 * @throws {HttpError} 413 when the body is too large.
 */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > limit) {
      req.resume();
      reject(new HttpError(413, 'Plik jest za duży.'));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        reject(new HttpError(413, 'Plik jest za duży.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Parse a JSON or form body; returns {} for anything unreadable so handlers answer uniformly. */
export async function readFields(req, limit) {
  const raw = (await readBody(req, limit)).toString('utf8');
  const type = String(req.headers['content-type'] ?? '');
  if (type.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Read a JSON object body for the Studio API. Only application/json is accepted, so a cross-site
 * form cannot post here without a CORS preflight.
 * @throws {HttpError} 415 for other types, 400 for anything that is not a JSON object.
 */
export async function readJsonObject(req, limit) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
    await drain(req);
    throw new HttpError(415, 'Nieprawidłowe zapytanie.');
  }
  let value;
  try {
    value = JSON.parse((await readBody(req, limit)).toString('utf8'));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Nieprawidłowe zapytanie.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Nieprawidłowe zapytanie.');
  return value;
}

/**
 * Reject request targets that could be read two ways: dot segments, encoded slashes or dots,
 * backslashes, empty segments and absolute-form URLs. Checked on the raw string, before any URL
 * parser normalises it away.
 * @returns {string | null} The raw path, or null when unsafe.
 */
export function safeRawPath(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || rawUrl.length > 4096) return null;
  const rawPath = rawUrl.split('?')[0];
  if (rawPath.includes('//') || rawPath.includes('\\') || rawPath.includes('\0')) return null;
  if (/%(2e|2f|5c|00)/i.test(rawPath)) return null;
  if (rawPath.split('/').some((s) => s === '.' || s === '..')) return null;
  return rawPath;
}

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** One-line structured log; callers must never pass tokens or email addresses. */
export function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
}

/**
 * Discard an unread request body before answering. Answering a POST without reading its body
 * makes Node reset the connection, which the browser reports as a network error, not our message.
 */
export function drain(req, limit = 25 * 1024 * 1024) {
  if (req.readableEnded || req.method === 'GET' || req.method === 'HEAD') return Promise.resolve();
  return new Promise((resolve) => {
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) req.destroy();
    });
    req.on('end', resolve);
    req.on('close', resolve);
    req.on('error', resolve);
  });
}
