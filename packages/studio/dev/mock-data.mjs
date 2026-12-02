// Seed data for the Studio mock server: the pilot site's studio.json and content files, read
// once into memory. Image values become repo paths, as the real gateway returns them.
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

function toRepoPath(entryFolder, value) {
  if (typeof value !== 'string' || !/\.(png|jpe?g|webp|avif)$/i.test(value)) return value;
  if (value.startsWith('src/')) return value;
  return path.posix.normalize(path.posix.join(entryFolder, value));
}

function mapImages(value, folder) {
  if (Array.isArray(value)) return value.map((v) => mapImages(v, folder));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapImages(v, folder)]));
  }
  return toRepoPath(folder, value);
}

function normaliseDates(data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) out[k] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
  return out;
}

function readEntry(siteDir, collection, file) {
  const text = fs.readFileSync(path.join(siteDir, collection.folder, file), 'utf8');
  if (collection.extension === 'json') return { data: JSON.parse(text), body: undefined };
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const data = match ? yaml.load(match[1]) ?? {} : {};
  return { data: normaliseDates(data), body: match ? match[2] : text };
}

export function loadSeed(siteDir) {
  const schema = JSON.parse(fs.readFileSync(path.join(siteDir, 'cms', 'studio.json'), 'utf8'));
  const entries = new Map();
  for (const c of schema.collections) {
    const dir = path.join(siteDir, c.folder);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(`.${c.extension}`)) : [];
    const list = new Map();
    for (const file of files) {
      const { data, body } = readEntry(siteDir, c, file);
      list.set(file.replace(/\.[^.]+$/, ''), { data: mapImages(data, c.folder), body });
    }
    entries.set(c.name, list);
  }
  const mediaDir = path.join(siteDir, schema.media.folder);
  const media = new Map();
  for (const name of fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []) {
    media.set(`${schema.media.folder}/${name}`, fs.readFileSync(path.join(mediaDir, name)));
  }
  return { schema, entries, media };
}
