#!/usr/bin/env node
// Connect an Astro site to the Kr8ors CMS gateway in one command (run by Kr8ors, not by clients):
// astro sync -> generate cms/ -> check current content -> register the site -> add editors.
// Usage:
//   node scripts/connect-site.mjs <siteDir> --id kawiarnia --name "Kawiarnia Pilot" \
//     --host cms.kawiarnia.pl --repo owner/repo --site-url https://kawiarnia.pl \
//     [--branch main] [--editor "anna@kawiarnia.pl=Anna Kowalska"]... [--skip-sync]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { check, generate } from '../packages/astro-sync/src/index.mjs';

const started = Date.now();
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    id: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' }, repo: { type: 'string' },
    'site-url': { type: 'string' }, branch: { type: 'string', default: 'main' },
    editor: { type: 'string', multiple: true, default: [] }, 'skip-sync': { type: 'boolean', default: false },
  },
});
const siteDir = path.resolve(positionals[0] ?? '.');
const gatewayCli = path.resolve(import.meta.dirname, '../packages/gateway/src/cli.mjs');

function fail(message) {
  console.error(`STOP: ${message}`);
  process.exit(1);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) fail(`"${command} ${args.join(' ')}" failed.`);
}

const gateway = (...args) => run(process.execPath, [gatewayCli, ...args], process.cwd());

for (const key of ['id', 'name', 'host', 'repo', 'site-url']) if (!values[key]) fail(`missing --${key}`);
if (!fs.existsSync(path.join(siteDir, 'package.json'))) fail(`${siteDir} is not an Astro project.`);

console.log('1/4 Reading the Astro schema (astro sync)');
if (!values['skip-sync']) run('npx', ['--no-install', 'astro', 'sync'], siteDir);

console.log('2/4 Generating cms/ (config, guard manifest, schemas)');
const { manifest, warnings } = generate(siteDir);
for (const c of manifest.collections) console.log(`    ${c.label}: ${c.folder}/*.${c.extension}`);
for (const w of warnings) console.warn(`    warning: ${w}`);

console.log('3/4 Checking that today\'s content passes the CMS rules');
const failures = await check(siteDir);
if (failures.length) {
  for (const f of failures) console.error(`    ${f.file}: ${f.errors.map((e) => e.message).join(' ')}`);
  fail(`${failures.length} file(s) break the rules. Fix them first, or editors could not save them.`);
}

console.log('4/4 Registering the site on the gateway');
const cmsDir = path.join(siteDir, 'cms');
const sitesDir = path.resolve(process.env.DATA_DIR ?? './data', 'sites', values.id);
if (fs.existsSync(sitesDir)) {
  gateway('site', 'update-rules', values.id, '--from', cmsDir);
} else {
  gateway('site', 'add', values.id, '--name', values.name, '--host', values.host, '--repo', values.repo,
    '--branch', values.branch, '--site-url', values['site-url'], '--from', cmsDir);
}
for (const entry of values.editor) {
  const [email, name = email.split('@')[0]] = entry.split('=');
  gateway('editor', 'add', values.id, email, '--name', name);
}

const minutes = ((Date.now() - started) / 60000).toFixed(1);
console.log(`\nDone in ${minutes} min. Left to do:
  - Commit the site's cms/ folder to ${values.repo} (branch ${values.branch}).
  - DNS: point ${values.host} (CNAME or A record) at the gateway server.
  - GitHub App: install it on ${values.repo} only (repository access: "Only select repositories").
  - Send the editors the address https://${values.host}/ . They log in with their email.`);
