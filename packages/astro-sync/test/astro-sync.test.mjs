import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { check, generate, isPathAllowed, loadSiteRules, validateFile } from '../src/index.mjs';

const pilot = fileURLToPath(new URL('../../../examples/pilot-site', import.meta.url));
const { config, manifest, schemas } = generate(pilot, { write: false });
const rules = loadSiteRules({ manifest, schemas });
const exists = (p) => fs.existsSync(path.join(pilot, p));
const blogPost = (front) => `---\n${front}\n---\n\nTreść wpisu.\n`;
const validFront = 'title: Nowe menu\ndescription: Krótko o nowym menu.\npubDate: 2026-06-01\ncover: ../../assets/uploads/kawiarnia.png';

test('generates one CMS collection per editable Astro collection', () => {
  assert.deepEqual(config.collections.map((c) => c.name), ['seo-pages', 'blog', 'team', 'pages']);
  const blog = config.collections.find((c) => c.name === 'blog');
  assert.equal(blog.public_folder, '../../assets/uploads');
  const fields = Object.fromEntries(blog.fields.map((f) => [f.name, f]));
  assert.equal(fields.cover.widget, 'image');
  assert.equal(fields.pubDate.widget, 'datetime');
  assert.equal(fields.title.maxlength, 80);
  assert.equal(fields.draft.label, 'Szkic');
  assert.equal(fields.body.widget, 'markdown');
});

test('a valid blog post passes', async () => {
  const result = await validateFile(rules, 'src/content/blog/nowe-menu.md', blogPost(validFront), { fileExists: exists });
  assert.deepEqual(result, { ok: true });
});

test('a too long title is refused with a Polish message', async () => {
  const front = validFront.replace('Nowe menu', 'x'.repeat(81));
  const result = await validateFile(rules, 'src/content/blog/a.md', blogPost(front), { fileExists: exists });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /najwyżej 80 znaków/);
});

test('an unquoted date in a text field is refused, as Astro would', async () => {
  const front = validFront.replace('title: Nowe menu', 'title: 2026-06-01');
  const result = await validateFile(rules, 'src/content/blog/a.md', blogPost(front), { fileExists: exists });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /oczekiwano: tekst/);
});

test('a missing image is refused', async () => {
  const front = validFront.replace('kawiarnia.png', 'nie-ma.png');
  const result = await validateFile(rules, 'src/content/blog/a.md', blogPost(front), { fileExists: exists });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /Nie znaleziono zdjęcia/);
});

test('missing required fields and broken YAML are refused', async () => {
  const missing = await validateFile(rules, 'src/content/blog/a.md', blogPost('title: X'), { fileExists: exists });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => /„Data publikacji” jest wymagane/.test(e.message)));
  const broken = await validateFile(rules, 'src/content/blog/a.md', blogPost('title: [nie zamknięte'), { fileExists: exists });
  assert.match(broken.errors[0].message, /błąd składni/);
});

test('json collections and enums are validated', async () => {
  const bad = JSON.stringify({ name: 'A', role: 'x', photo: '../../assets/uploads/anna.png', order: 0 });
  const result = await validateFile(rules, 'src/content/team/a.json', bad, { fileExists: exists });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
  const seo = fs.readFileSync(path.join(pilot, 'src/content/seo-pages/pozycjonowanie-lokalne-krakow.md'), 'utf8');
  const wrongEnum = await validateFile(rules, 'src/content/seo-pages/x.md', seo.replace('review: draft', 'review: gotowe'));
  assert.match(wrongEnum.errors[0].message, /wybierz jedną z wartości/);
});

test('only content and media paths are writable', () => {
  const allowed = (p) => isPathAllowed(rules, p).allowed;
  assert.equal(allowed('src/content/blog/a.md'), true);
  assert.equal(allowed('src/content/blog/sub/a.md'), true);
  assert.equal(allowed('src/assets/uploads/photo.webp'), true);
  for (const p of [
    'src/content.config.ts', 'src/content/blog/a.mdx', 'src/content/blog/a.js', '.github/workflows/x.yml',
    'cms/manifest.json', 'src/content/blog/../../pages/index.astro', '/etc/passwd', 'src//content/blog/a.md',
    'src/assets/uploads/x.svg', 'src/assets/uploads/x.html', 'package.json', 'src\\content\\blog\\a.md',
    'src/content/blog/.hidden.md', 'astro.config.mjs', 'public/_headers',
  ]) {
    assert.equal(allowed(p), false, p);
  }
});

test('the pilot site content passes check()', async () => {
  assert.deepEqual(await check(pilot), []);
});
