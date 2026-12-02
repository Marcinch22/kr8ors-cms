#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { check } from './check.mjs';
import { generate } from './generate.mjs';

const [command, siteArg = '.', ...flags] = process.argv.slice(2);
const siteDir = path.resolve(siteArg);

// `astro sync` writes .astro/collections/*.schema.json, the schema source this tool reads.
function astroSync() {
  const result = spawnSync('npx', ['--no-install', 'astro', 'sync'], { cwd: siteDir, stdio: 'inherit', shell: true });
  if (result.status !== 0) throw new Error('"astro sync" failed. Fix the site first.');
}

async function main() {
  if (flags.includes('--sync')) astroSync();
  if (command === 'generate') {
    const { manifest, warnings } = generate(siteDir);
    console.log(`Wrote cms/config.yml, cms/manifest.json, cms/studio.json and ${manifest.collections.length} schema(s).`);
    for (const c of manifest.collections) console.log(`  ${c.label} (${c.name}): ${c.folder}/*.${c.extension}`);
    for (const w of warnings) console.warn(`  warning: ${w}`);
    return 0;
  }
  if (command === 'check') {
    const failures = await check(siteDir);
    for (const f of failures) {
      console.error(`${f.file}`);
      for (const e of f.errors) console.error(`  - ${e.message}`);
    }
    console.log(failures.length ? `${failures.length} file(s) fail the CMS rules.` : 'All content files pass the CMS rules.');
    return failures.length ? 1 : 0;
  }
  console.log('Usage: astro-sync <generate|check> [siteDir] [--sync]');
  return 2;
}

main().then((code) => process.exit(code), (error) => {
  console.error(error.message);
  process.exit(1);
});
