import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadSiteRules } from '../../astro-sync/src/validate.mjs';

const SITE_ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/;
const HOST_RE = /^[a-z0-9.-]+(:\d{1,5})?$/;

export const sitesDir = (dataDir) => path.join(dataDir, 'sites');

/**
 * Check a site record before it is stored. The registry is trusted at request time, so bad values
 * must be stopped here.
 * @returns {string[]} Problems; empty when the record is fine.
 */
export function checkSiteRecord(site) {
  const problems = [];
  if (!SITE_ID_RE.test(site.id ?? '')) problems.push('id: use a-z, 0-9 and hyphens');
  if (!site.name) problems.push('name is required');
  if (!REPO_RE.test(site.repo ?? '')) problems.push('repo must be owner/name');
  if (!BRANCH_RE.test(site.branch ?? '') || site.branch.includes('..')) problems.push('branch is not valid');
  if (!Array.isArray(site.hosts) || site.hosts.length === 0 || !site.hosts.every((h) => HOST_RE.test(h))) {
    problems.push('hosts: at least one lowercase host name');
  }
  return problems;
}

/** Read manifest, schemas and CMS config from a folder laid out like the repo's cms/ folder. */
function readCmsFolder(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const schemas = {};
  const schemaDir = path.join(dir, 'schemas');
  for (const file of readdirSync(schemaDir).filter((f) => f.endsWith('.json'))) {
    schemas[file.slice(0, -5)] = JSON.parse(readFileSync(path.join(schemaDir, file), 'utf8'));
  }
  const configYml = readFileSync(path.join(dir, 'config.yml'), 'utf8');
  const studioFile = path.join(dir, 'studio.json');
  const studio = existsSync(studioFile) ? JSON.parse(readFileSync(studioFile, 'utf8')) : null;
  return { manifest, schemas, configYml, studio };
}

/**
 * Studio's description must match the guard: every collection it shows is a guarded collection
 * with the same folder and extension, so Studio can never name a path the guard does not know.
 */
function checkStudio(studio, manifest) {
  if (studio === null) return;
  if (studio?.version !== 1 || !Array.isArray(studio.collections)) throw new Error('studio.json: version 1 with collections expected');
  for (const c of studio.collections) {
    const guard = manifest.collections.find((m) => m.name === c?.name);
    if (!guard || guard.folder !== c.folder || guard.extension !== c.extension || typeof c.identifier !== 'string') {
      throw new Error(`studio.json: collection ${c?.name} does not match manifest.json; run astro-sync generate`);
    }
  }
}

// The gateway writes these keys itself; a copy in the stored config would make duplicate YAML keys.
const INJECTED_KEYS = /^(backend|site_url|display_url|logo|app_title|load_config_file):/m;

function loadSite(dir) {
  const site = JSON.parse(readFileSync(path.join(dir, 'site.json'), 'utf8'));
  const problems = checkSiteRecord(site);
  if (problems.length) throw new Error(`Site in ${dir}: ${problems.join('; ')}`);
  const { manifest, schemas, configYml, studio } = readCmsFolder(dir);
  if (INJECTED_KEYS.test(configYml)) throw new Error(`Site ${site.id}: config.yml must not set backend`);
  checkStudio(studio, manifest);
  const [owner, repo] = site.repo.split('/');
  return { ...site, hosts: site.hosts.map((h) => h.toLowerCase()), owner, repoName: repo,
    rules: loadSiteRules({ manifest, schemas }), configYml, studio };
}

/**
 * Load every site under DATA_DIR/sites. The rules come from the registry copy, never from the
 * client repo at save time, so a commit to cms/ cannot loosen the guard.
 */
export function loadRegistry(dataDir) {
  let sites = new Map();
  const reload = () => {
    const next = new Map();
    const root = sitesDir(dataDir);
    if (existsSync(root)) {
      for (const id of readdirSync(root)) {
        if (existsSync(path.join(root, id, 'site.json'))) next.set(id, loadSite(path.join(root, id)));
      }
    }
    sites = next;
  };
  reload();
  return {
    reload,
    list: () => [...sites.values()],
    get: (id) => sites.get(id) ?? null,
    byHost: (host) => {
      const h = String(host ?? '').toLowerCase();
      const bare = h.replace(/:\d+$/, '');
      for (const site of sites.values()) if (site.hosts.includes(h)) return site;
      for (const site of sites.values()) if (site.hosts.includes(bare)) return site;
      return null;
    },
  };
}

/** Copy manifest.json, schemas/*.json, config.yml and studio.json (when present) from a site repo's cms/ folder. */
export function copyRules(dataDir, id, fromDir) {
  const parsed = readCmsFolder(fromDir);
  loadSiteRules({ manifest: parsed.manifest, schemas: parsed.schemas });
  if (INJECTED_KEYS.test(parsed.configYml)) throw new Error('config.yml must not set backend; run astro-sync generate');
  checkStudio(parsed.studio, parsed.manifest);
  const dir = path.join(sitesDir(dataDir), id);
  rmSync(path.join(dir, 'schemas'), { recursive: true, force: true });
  mkdirSync(path.join(dir, 'schemas'), { recursive: true });
  copyFileSync(path.join(fromDir, 'manifest.json'), path.join(dir, 'manifest.json'));
  copyFileSync(path.join(fromDir, 'config.yml'), path.join(dir, 'config.yml'));
  // A site whose cms/ no longer has studio.json loses Studio; a stale copy must not linger.
  if (parsed.studio) copyFileSync(path.join(fromDir, 'studio.json'), path.join(dir, 'studio.json'));
  else rmSync(path.join(dir, 'studio.json'), { force: true });
  for (const name of Object.keys(parsed.schemas)) {
    copyFileSync(path.join(fromDir, 'schemas', `${name}.json`), path.join(dir, 'schemas', `${name}.json`));
  }
}

/** Create or replace a site record plus its rules. */
export function writeSite(dataDir, site, fromDir) {
  const problems = checkSiteRecord(site);
  if (problems.length) throw new Error(problems.join('; '));
  const dir = path.join(sitesDir(dataDir), site.id);
  mkdirSync(dir, { recursive: true });
  copyRules(dataDir, site.id, fromDir);
  writeFileSync(path.join(dir, 'site.json'), `${JSON.stringify(site, null, 2)}\n`);
}
