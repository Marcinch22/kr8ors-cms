import fs from 'node:fs';
import path from 'node:path';

const EXTENSIONS = ['md', 'json', 'yaml', 'yml', 'mdx'];

/** Return the text of a call's argument list, from the `(` at `start` to its matching `)`. */
function callBody(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(start + 1, i);
    }
  }
  return '';
}

const stringArg = (block, key) => block.match(new RegExp(`${key}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`))?.[1];

function extensionOf(pattern = '') {
  const found = EXTENSIONS.filter((ext) => new RegExp(`\\b${ext}\\b`).test(pattern));
  if (found.includes('md')) return 'md';
  return found[0] ?? 'md';
}

/** Field names declared with image(), as dotted paths (arrays of images keep the plain name). */
function imageFieldsOf(block) {
  const names = new Set();
  for (const m of block.matchAll(/(\w+)\s*:\s*(?:z\.array\(\s*)?image\(\)/g)) names.add(m[1]);
  return [...names];
}

/** Parse `export const collections = { 'seo-pages': seoPages, blog }` into name -> variable. */
function exportedCollections(text) {
  const body = text.match(/export\s+const\s+collections\s*=\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  return body
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [rawName, rawVar] = part.split(':').map((s) => s.trim());
      return { name: rawName.replace(/['"]/g, ''), variable: (rawVar ?? rawName).replace(/['"]/g, '') };
    });
}

/**
 * Read collection definitions from src/content.config.ts. This is a text scan, not an evaluation:
 * the config imports `astro:content`, which only exists inside Astro. Astro itself supplies the
 * field schemas (.astro/collections/*.schema.json); the scan adds what JSON Schema loses: the
 * folder, the file type and which fields are image() fields.
 * @param {string} siteDir Astro project root.
 */
export function readContentConfig(siteDir) {
  const file = ['src/content.config.ts', 'src/content.config.mjs', 'src/content.config.js', 'src/content/config.ts']
    .map((f) => path.join(siteDir, f))
    .find((f) => fs.existsSync(f));
  if (!file) throw new Error(`No content config found in ${siteDir}`);
  const text = fs.readFileSync(file, 'utf8');
  const blocks = new Map();
  for (const m of text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*defineCollection\s*\(/g)) {
    blocks.set(m[1], callBody(text, m.index + m[0].length - 1));
  }
  return exportedCollections(text).map(({ name, variable }) => {
    const block = blocks.get(variable) ?? '';
    const globArgs = block.match(/glob\s*\(\s*\{([\s\S]*?)\}\s*\)/)?.[1];
    const usesFileLoader = /\bfile\s*\(/.test(block);
    const base = globArgs ? stringArg(globArgs, 'base') : undefined;
    return {
      name,
      folder: (base ?? `src/content/${name}`).replace(/^\.\//, '').replace(/\/$/, ''),
      extension: extensionOf(globArgs ? stringArg(globArgs, 'pattern') : '*.md'),
      supported: !usesFileLoader,
      imageFields: imageFieldsOf(block),
    };
  });
}

/** Load the JSON Schemas Astro writes on `astro sync`. */
export function readJsonSchemas(siteDir) {
  const dir = path.join(siteDir, '.astro', 'collections');
  if (!fs.existsSync(dir)) throw new Error(`Missing ${dir}. Run "npx astro sync" in the site first.`);
  const schemas = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.schema.json'))) {
    schemas[f.replace(/\.schema\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  return schemas;
}

/** The object schema of a collection (Astro wraps it in $ref + definitions). */
export const rootOf = (schema) =>
  schema.$ref ? schema.definitions[schema.$ref.split('/').pop()] : schema;
