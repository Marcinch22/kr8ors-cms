// Pure helpers for the content API: entry ids, file text in and out, image paths, dates, blob shas.
import { createHash } from 'node:crypto';
import path from 'node:path';

import yaml from 'js-yaml';

import { parseContentFile } from '../../astro-sync/src/content-parse.mjs';
import { cleanPath, resolveImagePath } from '../../astro-sync/src/validate.mjs';

export const ENTRY_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

// js-yaml writes Dates as full ISO strings; Astro content usually has `pubDate: 2026-05-20`, so a
// midnight-UTC date goes back out in that short form (still read as a Date by Astro and the guard).
const baseTimestamp = yaml.DEFAULT_SCHEMA.compiledImplicit.find((t) => t.tag === 'tag:yaml.org,2002:timestamp');
const shortDate = new yaml.Type('tag:yaml.org,2002:timestamp', {
  kind: 'scalar',
  resolve: baseTimestamp.resolve,
  construct: baseTimestamp.construct,
  instanceOf: Date,
  represent: (d) => (d.toISOString().endsWith('T00:00:00.000Z') ? d.toISOString().slice(0, 10) : d.toISOString()),
});
const DUMP_SCHEMA = yaml.DEFAULT_SCHEMA.extend({ implicit: [shortDate] });
const dumpYaml = (data) => yaml.dump(data, { schema: DUMP_SCHEMA, lineWidth: -1, noRefs: true });

const POLISH = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

/** Lowercase ASCII slug: Polish letters transliterated, other accents dropped, max 80 characters. */
export function slugify(text) {
  const lower = String(text ?? '').toLowerCase().replace(/[ąćęłńóśźż]/g, (ch) => POLISH[ch]);
  const ascii = lower.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}

/** Git blob sha of file bytes, as GitHub reports it. */
export function blobSha(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
  return createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
}

export const entryPath = (collection, id) => `${collection.folder}/${id}.${collection.extension}`;

/** Entry id from a file name in the collection folder; null for anything else. */
export function idFromName(collection, name) {
  const suffix = `.${collection.extension}`;
  if (!name.endsWith(suffix)) return null;
  const id = name.slice(0, -suffix.length);
  return ENTRY_ID_RE.test(id) ? id : null;
}

/** Copy of `value` with `fn` applied at a dotted field path, walking arrays like the guard does. */
function mapAt(value, parts, fn) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map((item) => mapAt(item, parts, fn));
  if (parts.length === 0) return fn(value);
  if (typeof value !== 'object') return value;
  const [head, ...rest] = parts;
  if (!Object.hasOwn(value, head)) return value;
  return { ...value, [head]: mapAt(value[head], rest, fn) };
}

const mapImages = (data, imageFields, fn) =>
  (imageFields ?? []).reduce((acc, field) => mapAt(acc, field.split('.'), fn), data);

/** Image references as stored in the file (relative to the entry) -> repo paths for Studio. */
export function imagesToRepo(data, guardCollection, filePath) {
  return mapImages(data, guardCollection.imageFields, (ref) => resolveImagePath(filePath, ref) ?? ref);
}

/** Repo paths from Studio -> paths relative to the entry file, as Astro's image() needs. */
export function imagesToRelative(data, guardCollection, filePath) {
  return mapImages(data, guardCollection.imageFields, (ref) => {
    if (typeof ref !== 'string' || !cleanPath(ref)) return ref;
    const relative = path.posix.relative(path.posix.dirname(filePath), ref);
    return relative.startsWith('.') ? relative : `./${relative}`;
  });
}

/** YAML Date values -> `YYYY-MM-DD` (or full ISO when the time is not midnight UTC). */
export function datesToStrings(value) {
  if (value instanceof Date) {
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (Array.isArray(value)) return value.map(datesToStrings);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, datesToStrings(v)]));
  }
  return value;
}

/** Turn `YYYY-MM-DD` strings in date fields back into Dates so YAML writes them unquoted. */
function reviveField(field, value) {
  if (!field) return value;
  if (field.widget === 'date') return typeof value === 'string' && DATE_ONLY_RE.test(value) ? new Date(`${value}T00:00:00Z`) : value;
  if (field.widget === 'object') return reviveDates(field.fields, value);
  if (!Array.isArray(value)) return value;
  if (field.widget === 'list') return value.map((item) => (field.field ? reviveField(field.field, item) : reviveDates(field.fields, item)));
  if (field.widget === 'tiles') return value.map((item) => reviveDates(field.types?.find((t) => t.type === item?.type)?.fields, item));
  return value;
}

export function reviveDates(fields, value) {
  if (!fields || !value || typeof value !== 'object' || Array.isArray(value)) return value;
  const out = { ...value };
  for (const field of fields) {
    if (Object.hasOwn(out, field.name)) out[field.name] = reviveField(field, out[field.name]);
  }
  return out;
}

/**
 * Build the file text Astro will read.
 * @param {'frontmatter'|'json'|'yaml'} format
 */
export function buildFileText(format, data, body = '') {
  if (format === 'json') return `${JSON.stringify(data, null, 2)}\n`;
  if (format === 'yaml') return dumpYaml(data);
  const text = typeof body === 'string' ? body.replace(/^(\r?\n)+/, '') : '';
  const tail = text ? `\n${text.endsWith('\n') ? text : `${text}\n`}` : '';
  return `---\n${dumpYaml(data)}---\n${tail}`;
}

/**
 * Read an entry file for Studio: data with repo image paths and string dates, plus the body.
 * @throws {Error} Polish message when the file cannot be read.
 */
export function readEntryText(text, guardCollection, filePath) {
  const parsed = parseContentFile(text, guardCollection.format);
  const data = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : {};
  const out = { data: imagesToRepo(datesToStrings(data), guardCollection, filePath) };
  if (guardCollection.format === 'frontmatter') out.body = String(parsed.body ?? '').replace(/^(\r?\n)+/, '');
  return out;
}

/**
 * Build file text from what Studio sent: dates revived, image paths made relative.
 * @returns {string}
 */
export function entryTextFromStudio({ guardCollection, studioCollection, filePath, data, body }) {
  const relative = imagesToRelative(data, guardCollection, filePath);
  const typed = guardCollection.format === 'json' ? relative : reviveDates(studioCollection.fields, relative);
  return buildFileText(guardCollection.format, typed, body);
}

/** One-line text for commit messages: no newlines, no quotes that end the title, short. */
export function messageText(value, max = 80) {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[„”"]/g, "'").trim();
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** Editor name for commit messages; parentheses would break the history author parsing. */
export const editorLabel = (session) => messageText(session.editor.name, 60).replace(/[()]/g, '') || 'Edytor';
