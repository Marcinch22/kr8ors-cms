import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import path from 'node:path';

import { parseContentFile, prepareForSchema } from './content-parse.mjs';
import { inTile, polishErrors } from './errors-pl.mjs';
import { tileFieldPaths, withDiscriminators } from './tiles-schema.mjs';

export const MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'pdf'];
// Files that run during the build or steer the CMS; never writable from the CMS (red team finding 3).
const DENIED_SEGMENTS = new Set(['.github', 'cms', 'node_modules', '.astro', 'public']);
const EXTENSION_FORMATS = { md: 'frontmatter', json: 'json', yml: 'yaml', yaml: 'yaml' };

/**
 * Normalise a repo-relative path and reject anything that could escape or alias a folder.
 * @param {string} p Path as sent by the browser.
 * @returns {string | null} Clean path, or null when unsafe.
 */
export function cleanPath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 300) return null;
  if (p.includes('\\') || p.includes('\0') || p.startsWith('/') || p.includes('//')) return null;
  const segments = p.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..' || s.startsWith('.'))) return null;
  return p;
}

/** Whether `p` sits inside `folder` by whole path segments (`src/content` is not `src/content.config.ts`). */
const isInside = (p, folder) => p.startsWith(`${folder.replace(/\/$/, '')}/`);

/**
 * Build guard rules from a manifest and its schemas. The gateway stores both when a site is
 * connected; it never reads them from the repo at save time.
 * @param {{ manifest: object, schemas: Record<string, object> }} input
 */
export function loadSiteRules({ manifest, schemas }) {
  const ajv = new Ajv({ allErrors: true, strict: false, discriminator: true });
  addFormats(ajv);
  ajv.addFormat('unix-time', { type: 'number', validate: Number.isInteger });
  const collections = manifest.collections
    .filter((c) => EXTENSION_FORMATS[c.extension])
    .map((c) => {
      const schema = schemas[c.name];
      if (!schema) throw new Error(`Missing schema for collection ${c.name}`);
      const root = schema.$ref ? schema.definitions?.[schema.$ref.split('/').pop()] : schema;
      return { ...c, root, tileFields: tileFieldPaths(root), check: ajv.compile(withDiscriminators(schema)) };
    });
  return { collections, media: manifest.media };
}

/**
 * Decide whether the CMS may write a path.
 * @returns {{ allowed: false } | { allowed: true, kind: 'content', collection: object } | { allowed: true, kind: 'media' }}
 */
export function isPathAllowed(rules, p) {
  const clean = cleanPath(p);
  if (!clean) return { allowed: false };
  if (clean.split('/').some((s) => DENIED_SEGMENTS.has(s))) return { allowed: false };
  const ext = clean.split('.').pop().toLowerCase();
  const collection = rules.collections.find((c) => isInside(clean, c.folder));
  if (collection) {
    return ext === collection.extension ? { allowed: true, kind: 'content', collection } : { allowed: false };
  }
  if (rules.media && isInside(clean, rules.media.folder) && MEDIA_EXTENSIONS.includes(ext)) {
    return { allowed: true, kind: 'media' };
  }
  return { allowed: false };
}

/** Collect image references stored in the entry, following dotted field paths through arrays. */
function imageValues(data, fieldPath, at = []) {
  const [head, ...rest] = fieldPath.split('.');
  const value = data?.[head];
  if (value == null) return [];
  const here = [...at, head];
  const follow = (item, parts) => (rest.length ? imageValues(item, rest.join('.'), parts) : [{ ref: item, parts }]);
  if (Array.isArray(value)) return value.flatMap((item, i) => (item == null ? [] : follow(item, [...here, String(i)])));
  return follow(value, here);
}

/** Resolve an image reference the way Astro's image() does: relative to the entry file. */
export function resolveImagePath(entryPath, ref) {
  if (typeof ref !== 'string' || /^[a-z]+:/i.test(ref)) return null;
  const joined = ref.startsWith('/') ? ref.slice(1) : path.posix.join(path.posix.dirname(entryPath), ref);
  return cleanPath(path.posix.normalize(joined));
}

async function checkImages(collection, entryPath, data, fileExists) {
  const errors = [];
  const context = { tileFields: collection.tileFields, data, labels: collection.labels };
  for (const field of collection.imageFields ?? []) {
    for (const { ref, parts } of imageValues(data, field)) {
      const resolved = resolveImagePath(entryPath, ref);
      if (!resolved || !resolved.startsWith('src/') || !(await fileExists(resolved))) {
        const message = `Nie znaleziono zdjęcia „${ref}”. Wybierz je ponownie z biblioteki.`;
        errors.push({ field, ...inTile(message, parts, context) });
      }
    }
  }
  return errors;
}

/**
 * Validate one file the CMS wants to write.
 * @param {object} rules From loadSiteRules.
 * @param {string} p Repo-relative path.
 * @param {string} content File text (UTF-8).
 * @param {{ fileExists?: (p: string) => boolean | Promise<boolean> }} [options]
 * @returns {Promise<{ ok: true } | { ok: false, errors: { field: string, message: string }[] }>}
 */
export async function validateFile(rules, p, content, { fileExists = () => true } = {}) {
  const verdict = isPathAllowed(rules, p);
  if (!verdict.allowed) {
    return { ok: false, errors: [{ field: '', message: 'Tego pliku nie można zmienić w CMS.' }] };
  }
  if (verdict.kind === 'media') return { ok: true };
  const { collection } = verdict;
  let data;
  try {
    data = parseContentFile(content, collection.format).data;
  } catch (error) {
    return { ok: false, errors: [{ field: '', message: error.message }] };
  }
  const prepared = prepareForSchema(data, collection.root);
  const errors = collection.check(prepared)
    ? []
    : polishErrors(collection.check.errors, collection.labels, { tileFields: collection.tileFields, data });
  errors.push(...(await checkImages(collection, p, data, fileExists)));
  return errors.length ? { ok: false, errors } : { ok: true };
}
