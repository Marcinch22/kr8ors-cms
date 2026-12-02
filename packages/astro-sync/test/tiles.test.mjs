import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { generate, loadSiteRules, validateFile } from '../src/index.mjs';
import { prepareForSchema } from '../src/content-parse.mjs';
import { arrowResult, imagePaths } from '../src/schema-scan.mjs';

const pilot = fileURLToPath(new URL('../../../examples/pilot-site', import.meta.url));
const { config, manifest, studio, schemas } = generate(pilot, { write: false });
const rules = loadSiteRules({ manifest, schemas });
const exists = (p) => fs.existsSync(path.join(pilot, p));
const homePath = 'src/content/pages/home.json';
const home = () => JSON.parse(fs.readFileSync(path.join(pilot, homePath), 'utf8'));
const validate = (data) => validateFile(rules, homePath, JSON.stringify(data), { fileExists: exists });

test('studio.json describes pages with tiles', () => {
  const pages = studio.collections.find((c) => c.name === 'pages');
  assert.equal(pages.icon, 'page');
  assert.equal(pages.identifier, 'title');
  assert.equal(pages.folder, 'src/content/pages');
  assert.deepEqual(studio.media, { folder: 'src/assets/uploads' });
  const sections = pages.fields.find((f) => f.name === 'sections');
  assert.equal(sections.widget, 'tiles');
  assert.equal(sections.min, 1);
  assert.equal(sections.max, 20);
  assert.deepEqual(sections.types.map((t) => [t.type, t.label, t.icon]), [
    ['hero', 'Baner główny', 'hero'],
    ['textImage', 'Tekst ze zdjęciem', 'textImage'],
    ['cards', 'Karty oferty', 'cards'],
    ['faq', 'Pytania i odpowiedzi', 'faq'],
  ]);
  const hero = Object.fromEntries(sections.types[0].fields.map((f) => [f.name, f]));
  assert.equal(hero.type, undefined, 'the discriminator is not a field');
  assert.deepEqual(hero.heading, { name: 'heading', label: 'Nagłówek', required: true, widget: 'string', minlength: 1, maxlength: 80 });
  assert.equal(hero.image.widget, 'image');
  assert.equal(hero.buttonLink.widget, 'string');
  const side = sections.types[1].fields.find((f) => f.name === 'imageSide');
  assert.deepEqual(side.optionLabels, { left: 'Z lewej', right: 'Z prawej' });
  const cards = sections.types[2].fields.find((f) => f.name === 'items');
  assert.equal(cards.widget, 'list');
  assert.equal(cards.max, 6);
  assert.equal(cards.fields.find((f) => f.name === 'price').required, false);
});

test('studio.json maps the old collections to Studio widgets', () => {
  assert.deepEqual(studio.collections.map((c) => [c.name, c.icon]),
    [['seo-pages', 'search'], ['blog', 'post'], ['team', 'people'], ['pages', 'page']]);
  const blog = Object.fromEntries(studio.collections[1].fields.map((f) => [f.name, f]));
  assert.equal(blog.pubDate.widget, 'date');
  assert.equal(blog.draft.required, false);
  assert.equal(blog.body.widget, 'markdown');
  const order = studio.collections[2].fields.find((f) => f.name === 'order');
  assert.deepEqual(order, { name: 'order', label: 'Kolejność', required: true, widget: 'number', int: true, min: 1, max: 99 });
});

test('config.yml keeps tiles editable in Sveltia as a typed list', () => {
  const sections = config.collections.find((c) => c.name === 'pages').fields.find((f) => f.name === 'sections');
  assert.equal(sections.widget, 'list');
  assert.equal(sections.typeKey, 'type');
  assert.deepEqual(sections.types.map((t) => t.name), ['hero', 'textImage', 'cards', 'faq']);
});

test('image fields inside tiles are listed as sections.image', () => {
  const pages = manifest.collections.find((c) => c.name === 'pages');
  assert.deepEqual(pages.imageFields, ['sections.image']);
  assert.equal(pages.labels['sections[hero].heading'], 'Nagłówek');
  assert.equal(pages.labels['sections[hero]'], 'Baner główny');
});

test('the home page passes, also with a tile that has no image', async () => {
  assert.deepEqual(await validate(home()), { ok: true });
  const data = home();
  data.sections = data.sections.filter((s) => s.type === 'faq');
  assert.deepEqual(await validate(data), { ok: true });
});

test('a too long tile heading is refused with the tile position and label', async () => {
  const data = home();
  data.sections[0].heading = 'x'.repeat(81);
  const result = await validate(data);
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [{
    field: 'sections.heading', tile: 0,
    message: 'Kafelek 1 (Baner główny): „Nagłówek” może mieć najwyżej 80 znaków.',
  }]);
});

test('errors inside a list in a tile name the tile and the item', async () => {
  const data = home();
  data.sections[2].items[1].title = 'x'.repeat(61);
  delete data.sections[3].items[0].a;
  const messages = (await validate(data)).errors.map((e) => e.message);
  assert.deepEqual(messages, [
    'Kafelek 3 (Karty oferty): „Nazwa” (pozycja 2) może mieć najwyżej 60 znaków.',
    'Kafelek 4 (Pytania i odpowiedzi): „Odpowiedź” (pozycja 1) jest wymagane.',
  ]);
});

test('an unknown or missing tile type gives one clear error', async () => {
  const data = home();
  data.sections[1].type = 'slider';
  delete data.sections[2].type;
  const result = await validate(data);
  assert.deepEqual(result.errors.map((e) => e.message), [
    'Kafelek 2: nieznany rodzaj kafelka „slider”. Usuń go i dodaj kafelek z listy.',
    'Kafelek 3: brak rodzaju kafelka. Usuń go i dodaj kafelek z listy.',
  ]);
});

test('a missing tile image is refused', async () => {
  const data = home();
  data.sections[1].image = '../../assets/uploads/nie-ma.png';
  const result = await validate(data);
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [{
    field: 'sections.image', tile: 1,
    message: 'Kafelek 2 (Tekst ze zdjęciem): nie znaleziono zdjęcia „../../assets/uploads/nie-ma.png”. Wybierz je ponownie z biblioteki.',
  }]);
  delete data.sections[1].image;
  const missing = await validate(data);
  assert.match(missing.errors[0].message, /^Kafelek 2 \(Tekst ze zdjęciem\): „Zdjęcie” jest wymagane\.$/);
});

test('prepareForSchema reads dates inside a tile by its own member', () => {
  const member = (type, props) => ({ type: 'object', properties: { type: { type: 'string', const: type }, ...props } });
  const root = { type: 'object', properties: { sections: { type: 'array', items: { anyOf: [
    member('event', { when: { type: 'string', format: 'date' } }),
    member('note', { when: { type: 'string' } }),
  ] } } } };
  const date = new Date('2026-06-01');
  const prepared = prepareForSchema({ sections: [{ type: 'event', when: date }, { type: 'note', when: date }] }, root);
  assert.equal(prepared.sections[0].when, '2026-06-01T00:00:00.000Z');
  assert.deepEqual(prepared.sections[1].when, { __unquotedDate: '2026-06-01T00:00:00.000Z' });
});

test('the image scan follows nesting, local names, unions and regex literals', () => {
  const source = `const RE = /[(){}]+/;
    const card = z.object({ photo: image().optional(), note: z.string().regex(/^[)(]$/) });
    const banner = z.object({ type: z.literal('a'), cover: image() })
      .describe('Banner');`;
  const schema = `({ image }) => {
    const inner = z.object({ logo: image() });
    return z.object({
      cover: image(),
      gallery: z.array(image()).max(5),
      cards: z.array(card),
      blocks: z.array(z.discriminatedUnion('type', [banner, inner])),
      meta: z.object({ og: z.object({ image: image() }) }).optional(),
      plain: z.string(),
    });
  }`;
  const { expr, body } = arrowResult(schema);
  assert.deepEqual(imagePaths(expr, [body, source]),
    ['cover', 'gallery', 'cards.photo', 'blocks.cover', 'blocks.logo', 'meta.og.image']);
});
