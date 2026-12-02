import fs from 'node:fs';
import path from 'node:path';

import { generate } from './generate.mjs';
import { loadSiteRules, validateFile } from './validate.mjs';

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

/**
 * Validate every content file of a site with the same guard the gateway uses. Meant for CI and for
 * Kr8ors before connecting a site: a site whose current content fails here cannot be edited safely.
 * @param {string} siteDir Astro project root (after `astro sync`).
 * @returns {Promise<{ file: string, errors: { field: string, message: string }[] }[]>} Failures only.
 */
export async function check(siteDir) {
  const { manifest, schemas } = generate(siteDir, { write: false });
  const rules = loadSiteRules({ manifest, schemas });
  const fileExists = (p) => fs.existsSync(path.join(siteDir, p));
  const failures = [];
  for (const collection of rules.collections) {
    for (const full of listFiles(path.join(siteDir, collection.folder))) {
      const rel = path.relative(siteDir, full).split(path.sep).join('/');
      if (!rel.endsWith(`.${collection.extension}`)) continue;
      const result = await validateFile(rules, rel, fs.readFileSync(full, 'utf8'), { fileExists });
      if (!result.ok) failures.push({ file: rel, errors: result.errors });
    }
  }
  return failures;
}
