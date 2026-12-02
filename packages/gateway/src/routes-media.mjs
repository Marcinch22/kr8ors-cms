// /api/media: upload one image into the media folder, list the folder, read image bytes.
import { cleanPath } from '../../astro-sync/src/validate.mjs';

import { LIMITS } from './config.mjs';
import { editorLabel, slugify } from './content-files.mjs';
import { commitFiles, readAtHead, readRawFile } from './content-github.mjs';
import { API_HEADERS, HttpError, readJsonObject, sendJson } from './http-utils.mjs';

const UPLOAD_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'avif'];
const READ_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif',
};
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const TOO_BIG = 'Zdjęcie jest za duże (najwyżej 10 MB).';
const WRONG_TYPE = 'Wybierz zdjęcie w formacie PNG, JPG, WEBP lub AVIF.';
const NOT_IMAGE = 'Ten plik nie jest prawidłowym zdjęciem. Wybierz inne zdjęcie.';
const NO_MEDIA = 'Ta strona nie ma biblioteki zdjęć.';

const ascii = (bytes, from, to) => bytes.subarray(from, to).toString('latin1');

/** Whether the bytes really are the image type the extension claims (magic bytes). */
export function matchesMagic(ext, bytes) {
  if (ext === 'png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (ext === 'jpg' || ext === 'jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext === 'webp') return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP';
  if (ext === 'avif') {
    if (ascii(bytes, 4, 8) !== 'ftyp' || bytes.length < 16) return false;
    const boxSize = Math.min(bytes.readUInt32BE(0), bytes.length, 256);
    for (let i = 8; i + 4 <= boxSize; i += 4) {
      if (i === 12) continue; // minor version, not a brand
      if (['avif', 'avis'].includes(ascii(bytes, i, i + 4))) return true;
    }
    return false;
  }
  return false;
}

/** Decode and check one upload; returns the clean base name, extension and bytes. */
function checkUpload(input) {
  if (typeof input.filename !== 'string' || typeof input.contentBase64 !== 'string') throw new HttpError(400, 'Nieprawidłowe zapytanie.');
  const dot = input.filename.lastIndexOf('.');
  const ext = dot > 0 ? input.filename.slice(dot + 1).toLowerCase() : '';
  if (!UPLOAD_TYPES.includes(ext)) throw new HttpError(415, WRONG_TYPE);
  const b64 = input.contentBase64;
  if (b64.length % 4 !== 0 || !BASE64_RE.test(b64)) throw new HttpError(400, 'Plik ma nieprawidłowe kodowanie.');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length > LIMITS.maxFileBytes) throw new HttpError(413, TOO_BIG);
  if (!matchesMagic(ext, bytes)) throw new HttpError(415, NOT_IMAGE);
  return { base: slugify(input.filename.slice(0, dot)) || 'zdjecie', ext, bytes };
}

/** First free name: `x.png`, then `x-2.png`, `x-3.png`... */
function freeName(taken, base, ext) {
  for (let n = 1; n <= 500; n += 1) {
    const name = n === 1 ? `${base}.${ext}` : `${base}-${n}.${ext}`;
    if (!taken.has(name)) return name;
  }
  throw new HttpError(409, 'Za dużo zdjęć o tej nazwie. Zmień nazwę pliku.');
}

async function uploadImage({ ctx, req, res, site, session }) {
  const folder = site.rules.media?.folder;
  let input;
  try {
    input = await readJsonObject(req, LIMITS.maxMediaBodyBytes);
  } catch (error) {
    throw error instanceof HttpError && error.status === 413 ? new HttpError(413, TOO_BIG) : error;
  }
  if (!folder) throw new HttpError(404, NO_MEDIA);
  const { base, ext, bytes } = checkUpload(input);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { head, entry } = await readAtHead(ctx, site, folder, { withText: false });
    const taken = new Set(entry?.type === 'tree' ? entry.entries.map((e) => e.name) : []);
    const name = freeName(taken, base, ext);
    const filePath = `${folder}/${name}`;
    const result = await commitFiles(ctx, site, { head, additions: [{ path: filePath, bytes }],
      headline: `Zdjęcie: ${name} (${editorLabel(session)})` });
    if (!result.stale) {
      ctx.log('media_uploaded', { site: site.id, session: session.id, bytes: bytes.length });
      return sendJson(res, 201, { path: filePath, commit: result.commit });
    }
  }
  throw new HttpError(409, 'Strona zmieniła się w międzyczasie. Spróbuj ponownie.');
}

async function listImages({ ctx, res, site }) {
  const folder = site.rules.media?.folder;
  if (!folder) return sendJson(res, 200, { images: [] });
  const { entry } = await readAtHead(ctx, site, folder, { withText: false });
  const files = entry?.type === 'tree' ? entry.entries.filter((e) => e.type === 'blob') : [];
  const images = files
    .filter((e) => UPLOAD_TYPES.includes(e.name.split('.').pop().toLowerCase()))
    .map((e) => ({ path: `${folder}/${e.name}`, name: e.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return sendJson(res, 200, { images });
}

async function readImage({ ctx, res, site }, wanted) {
  const clean = cleanPath(wanted);
  const type = READ_TYPES[String(clean).split('.').pop().toLowerCase()];
  if (!clean || !clean.startsWith('src/') || !type) throw new HttpError(400, 'Nieprawidłowy adres zdjęcia.');
  const bytes = await readRawFile(ctx, site, clean);
  if (!bytes) throw new HttpError(404, 'Nie znaleziono zdjęcia.');
  res.writeHead(200, {
    ...API_HEADERS,
    'content-type': type,
    'content-length': bytes.length,
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=300',
  });
  res.end(bytes);
  return undefined;
}

/** /api/media after the session and studio checks. */
export async function routeMedia(env) {
  const { req, url } = env;
  if (req.method === 'POST') return uploadImage(env);
  if (req.method !== 'GET') throw new HttpError(405, 'Nieprawidłowe zapytanie.');
  const wanted = url.searchParams.get('path');
  return wanted === null ? listImages(env) : readImage(env, wanted);
}
