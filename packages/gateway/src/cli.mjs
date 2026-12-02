#!/usr/bin/env node
// Admin CLI for Kr8ors (run by Claude on the gateway host). After changing sites, reload the
// running gateway with `kill -HUP <pid>` or a service restart; editor changes apply at once.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { readConfig } from './config.mjs';
import { addEditor, listEditors, normEmail, openDb, removeEditor } from './db.mjs';
import { copyRules, loadRegistry, writeSite } from './registry.mjs';

const USAGE = `Usage:
  cli.mjs sites
  cli.mjs site add <id> --name "..." --host cms.example.pl --repo owner/name --branch main
                   --site-url https://example.pl --from <site repo>/cms [--logo-url URL] [--trust-note "..."]
  cli.mjs site update-rules <id> --from <site repo>/cms
  cli.mjs editor add <siteId> <email> --name "..."
  cli.mjs editor remove <siteId> <email>
  cli.mjs editor list <siteId>
Env: DATA_DIR (default ./data)`;

const OPTIONS = {
  name: { type: 'string' },
  host: { type: 'string', multiple: true },
  repo: { type: 'string' },
  branch: { type: 'string' },
  'site-url': { type: 'string' },
  'logo-url': { type: 'string' },
  'trust-note': { type: 'string' },
  from: { type: 'string' },
};

function requireSite(registry, id) {
  const site = registry.get(id);
  if (!site) throw new Error(`No site "${id}". Run: cli.mjs sites`);
  return site;
}

function siteCommand(dataDir, [action, id], values) {
  const registry = loadRegistry(dataDir);
  if (action === 'add') {
    if (!values.from) throw new Error('--from <cms folder> is required');
    const site = {
      id,
      name: values.name,
      hosts: (values.host ?? []).map((h) => h.toLowerCase()),
      repo: values.repo,
      branch: values.branch ?? 'main',
      siteUrl: values['site-url'] ?? null,
      ...(values['logo-url'] ? { logoUrl: values['logo-url'] } : {}),
      ...(values['trust-note'] ? { trustNote: values['trust-note'] } : {}),
    };
    writeSite(dataDir, site, values.from);
    loadRegistry(dataDir);
    return `Site ${id} saved (${site.repo}@${site.branch}, ${site.hosts.join(', ')}). Reload the gateway.`;
  }
  if (action === 'update-rules') {
    requireSite(registry, id);
    if (!values.from) throw new Error('--from <cms folder> is required');
    copyRules(dataDir, id, values.from);
    loadRegistry(dataDir);
    return `Rules for ${id} updated. Reload the gateway.`;
  }
  throw new Error(USAGE);
}

function editorCommand(dataDir, [action, siteId, email], values) {
  requireSite(loadRegistry(dataDir), siteId);
  const db = openDb(dataDir);
  try {
    if (action === 'add') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail(email))) throw new Error('Give a valid email');
      addEditor(db, siteId, email, values.name ?? '');
      return `Editor ${normEmail(email)} can now log in to ${siteId}.`;
    }
    if (action === 'remove') {
      return removeEditor(db, siteId, email) ? 'Editor removed; sessions ended.' : 'No such editor.';
    }
    if (action === 'list') {
      const rows = listEditors(db, siteId);
      return rows.length ? rows.map((r) => `${r.email}\t${r.name}`).join('\n') : 'No editors.';
    }
    throw new Error(USAGE);
  } finally {
    db.close();
  }
}

/** Run one CLI command; returns the text to print. Exported for tests. */
export function runCli(argv, env = process.env) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const { dataDir } = readConfig(env);
  const [group, ...rest] = positionals;
  if (group === 'sites') {
    const sites = loadRegistry(dataDir).list();
    return sites.length ? sites.map((s) => `${s.id}\t${s.repo}@${s.branch}\t${s.hosts.join(',')}`).join('\n') : 'No sites.';
  }
  if (group === 'site') return siteCommand(dataDir, rest, values);
  if (group === 'editor') return editorCommand(dataDir, rest, values);
  return USAGE;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(runCli(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
