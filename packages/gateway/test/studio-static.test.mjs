import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { startGateway } from './helpers.mjs';

const SHELL = fileURLToPath(new URL('../../shell/', import.meta.url));

describe('Studio static files and /zaawansowane', () => {
  let gw;
  let root;
  before(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'k8-studio-'));
    const studioDir = path.join(root, 'studio');
    for (const dir of ['ui', 'test', 'dev', 'mockup', 'vendor']) mkdirSync(path.join(studioDir, dir), { recursive: true });
    const files = { 'app.js': 'export const mountStudio = () => {};\n', 'studio.css': 'body{}\n', 'ui/icons.svg': '<svg/>',
      'vendor/preact.js': 'export {};\n', 'test/app.test.mjs': 'x', 'test/x.js': 'x', 'dev/x.js': 'x', 'mockup/a.js': 'x',
      '.secret.js': 'x', 'index.html': '<p>x</p>', 'ui/.hidden.css': 'x' };
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(studioDir, name), text);
    const shellDir = path.join(root, 'shell');
    cpSync(SHELL, shellDir, { recursive: true, filter: (src) => !src.includes(`${path.sep}test`) });
    writeFileSync(path.join(shellDir, 'advanced.html'), '<!doctype html><title>Sveltia</title>');
    gw = await startGateway({ studioDir, shellDir });
  });
  after(async () => {
    await gw.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('serves Studio modules, styles and icons with the right types', async () => {
    const app = await gw.request('GET', '/studio/app.js');
    assert.equal(app.status, 200);
    assert.match(app.headers['content-type'], /text\/javascript/);
    assert.equal(app.headers['x-content-type-options'], 'nosniff');
    assert.match((await gw.request('GET', '/studio/studio.css')).headers['content-type'], /text\/css/);
    assert.equal((await gw.request('HEAD', '/studio/vendor/preact.js')).status, 200);
    const svg = await gw.request('GET', '/studio/ui/icons.svg');
    assert.equal(svg.headers['content-type'], 'image/svg+xml');
    assert.match(svg.headers['content-security-policy'], /sandbox/);
  });

  test('refuses traversal, dotfiles, test/dev/mockup folders and other file types', async () => {
    assert.equal((await gw.request('GET', '/studio/../package.json')).status, 400);
    assert.equal((await gw.request('GET', '/studio/%2e%2e/package.json')).status, 400);
    for (const p of ['/studio/.secret.js', '/studio/ui/.hidden.css', '/studio/test/x.js', '/studio/test/app.test.mjs',
      '/studio/dev/x.js', '/studio/mockup/a.js', '/studio/index.html', '/studio/nope.js', '/studio/', '/studio/ui']) {
      assert.equal((await gw.request('GET', p)).status, 404, p);
    }
  });

  test('/zaawansowane serves the old Sveltia page with HTML security headers', async () => {
    const r = await gw.request('GET', '/zaawansowane');
    assert.equal(r.status, 200);
    assert.match(r.text, /Sveltia/);
    assert.match(r.headers['content-security-policy'], /script-src 'self'/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
  });

  test('the current CSP lets Studio load modules, blob: previews and call the API', async () => {
    const csp = (await gw.request('GET', '/')).headers['content-security-policy'];
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /img-src 'self' data: blob:/);
    assert.match(csp, /connect-src 'self'/);
  });
});

describe('gateway without a Studio folder or advanced page', () => {
  let gw;
  before(async () => { gw = await startGateway({ studioDir: path.join(os.tmpdir(), 'k8-no-such-studio') }); });
  after(async () => { await gw.close(); });

  test('starts and answers 404', async () => {
    assert.equal((await gw.request('GET', '/studio/app.js')).status, 404);
    assert.equal((await gw.request('GET', '/healthz')).status, 200);
  });
});
