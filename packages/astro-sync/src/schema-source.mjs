import fs from 'node:fs';
import path from 'node:path';

import { arrowResult, imagePaths, matchClose, objectProps } from './schema-scan.mjs';

const EXTENSIONS = ['md', 'json', 'yaml', 'yml', 'mdx'];

const stringArg = (block, key) => block.match(new RegExp(`${key}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`))?.[1];

function extensionOf(pattern = '') {
  const found = EXTENSIONS.filter((ext) => new RegExp(`\\b${ext}\\b`).test(pattern));
  if (found.includes('md')) return 'md';
  return found[0] ?? 'md';
}

/** Image fields of one defineCollection({...}) block, as dotted paths without indexes. */
function imageFieldsOf(block, fileText) {
  const schemaExpr = objectProps(block.replace(/^\s*\{|\}\s*$/g, '')).find(([name]) => name === 'schema')?.[1];
  if (!schemaExpr) return [];
  const { expr, body } = arrowResult(schemaExpr);
  return [...new Set(imagePaths(expr, [body, fileText].filter(Boolean)))];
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
    const open = m.index + m[0].length - 1;
    blocks.set(m[1], text.slice(open + 1, Math.max(open + 1, matchClose(text, open))));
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
      imageFields: imageFieldsOf(block, text),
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
