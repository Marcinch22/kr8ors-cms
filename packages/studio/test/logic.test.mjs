import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addTile, canAdd, canRemove, followIndex, moveItem, removeAt, selectionAfterRemove, undoRemove } from '../lib/tiles.js';
import { emptyValue, newEntry, newTile } from '../lib/fields.js';
import { errorCount, validateEntry } from '../lib/validate.js';
import { changedFields, isDirty, sameValue } from '../lib/dirty.js';
import { slugify, isValidId } from '../lib/slug.js';
import { href, parentRoute, parseHash } from '../lib/routes.js';
import { applyFormat } from '../lib/markdown-edit.js';
import { getIn, setIn } from '../lib/paths.js';
import { countLabel, formatDate, relativeTime } from '../lib/format.js';

const hero = {
  type: 'hero', label: 'Baner główny', icon: 'hero',
  fields: [
    { name: 'heading', label: 'Nagłówek', required: true, widget: 'string', minlength: 1, maxlength: 80 },
    { name: 'image', label: 'Zdjęcie w tle', required: true, widget: 'image' },
  ],
};
const textImage = {
  type: 'textImage', label: 'Tekst ze zdjęciem', icon: 'textImage',
  fields: [
    { name: 'heading', label: 'Nagłówek', required: true, widget: 'string', maxlength: 80 },
    { name: 'imageSide', label: 'Strona zdjęcia', required: true, widget: 'select', options: ['left', 'right'], default: 'right' },
  ],
};
const cards = {
  type: 'cards', label: 'Karty oferty', icon: 'cards',
  fields: [{ name: 'items', label: 'Karty', required: true, widget: 'list', min: 1, max: 6,
    fields: [{ name: 'title', label: 'Nazwa', required: true, widget: 'string', maxlength: 60 }] }],
};
const sections = { name: 'sections', label: 'Kafelki strony', required: true, widget: 'tiles', min: 1, max: 3, types: [hero, textImage, cards] };
const pageFields = [
  { name: 'title', label: 'Tytuł strony', required: true, widget: 'string', maxlength: 70 },
  { name: 'order', label: 'Kolejność', required: false, widget: 'number', int: true, min: 1, max: 99 },
  sections,
];

test('newTile fills defaults, first option and list minimum', () => {
  assert.deepEqual(newTile(hero), { type: 'hero', heading: '', image: '' });
  assert.deepEqual(newTile(textImage), { type: 'textImage', heading: '', imageSide: 'right' });
  assert.deepEqual(newTile(cards), { type: 'cards', items: [{ title: '' }] });
  assert.equal(emptyValue({ widget: 'select', required: true, options: ['a', 'b'] }), 'a');
  assert.deepEqual(newEntry({ fields: [...pageFields, { name: 'body', widget: 'markdown' }] }).data,
    { title: '', order: null, sections: [] });
  const blog = { fields: [{ name: 'pubDate', widget: 'date', required: true }] };
  assert.deepEqual(newEntry(blog, { today: '2026-12-02' }).data, { pubDate: '2026-12-02' });
});

test('tile add, remove with undo, move and limits', () => {
  const start = [newTile(hero)];
  const added = addTile(start, cards);
  assert.equal(added.index, 1);
  assert.equal(added.tiles.length, 2);
  assert.equal(start.length, 1, 'input untouched');
  const atStart = addTile(added.tiles, textImage, 0);
  assert.deepEqual(atStart.tiles.map((t) => t.type), ['textImage', 'hero', 'cards']);
  assert.equal(canAdd(sections, atStart.tiles), false);
  assert.equal(canRemove(sections, start), false);

  const { items, removed } = removeAt(atStart.tiles, 1);
  assert.deepEqual(items.map((t) => t.type), ['textImage', 'cards']);
  assert.deepEqual(undoRemove(items, removed).map((t) => t.type), ['textImage', 'hero', 'cards']);
  assert.deepEqual(removeAt(items, 9), { items, removed: null });

  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 1), ['a', 'c', 'b']);
  const same = ['a'];
  assert.equal(moveItem(same, 0, 1), same, 'out of range is a no-op');
});

test('selection follows moves and removals', () => {
  assert.equal(followIndex(1, 1, 2), 2);
  assert.equal(followIndex(2, 0, 3), 1);
  assert.equal(followIndex(1, 3, 0), 2);
  assert.equal(followIndex(null, 0, 1), null);
  assert.equal(selectionAfterRemove(2, 0), 1);
  assert.equal(selectionAfterRemove(2, 2), null);
  assert.equal(selectionAfterRemove(1, 3), 1);
});

test('validateEntry gives Polish messages keyed by path, also inside tiles', () => {
  const data = {
    title: 'x'.repeat(71),
    order: 2.5,
    sections: [
      { type: 'hero', heading: 'y'.repeat(81), image: '' },
      { type: 'cards', items: [] },
      { type: 'gallery' },
    ],
  };
  const errors = validateEntry(pageFields, data, '');
  assert.equal(errors.title, '„Tytuł strony” może mieć najwyżej 70 znaków.');
  assert.equal(errors.order, '„Kolejność” musi być liczbą całkowitą.');
  assert.equal(errors['sections.0.heading'], '„Nagłówek” może mieć najwyżej 80 znaków.');
  assert.equal(errors['sections.0.image'], 'Wybierz zdjęcie: „Zdjęcie w tle”.');
  assert.equal(errors['sections.1.items'], '„Karty”: dodaj co najmniej 1 pozycję.');
  assert.match(errors['sections.2'], /^Kafelek 3:/);
  assert.equal(errorCount(errors), 6);
});

test('validateEntry passes a good page and checks pattern, required and counts', () => {
  const good = { title: 'Strona', order: null, sections: [{ type: 'hero', heading: 'A', image: 'src/a.png' }] };
  assert.deepEqual(validateEntry(pageFields, good, ''), {});
  assert.equal(validateEntry(pageFields, { ...good, sections: [] }, '').sections,
    '„Kafelki strony”: dodaj co najmniej 1 kafelek.');
  assert.deepEqual(validateEntry(pageFields, { ...good, title: '' }, ''), {}, 'empty text allowed without minlength');
  const named = [{ name: 'name', label: 'Nazwa', required: true, widget: 'string', minlength: 2 }];
  assert.equal(validateEntry(named, { name: '  ' }).name, 'Uzupełnij pole „Nazwa”.');
  assert.equal(validateEntry(named, { name: 'A' }).name, '„Nazwa” musi mieć co najmniej 2 znaki.');
  const link = [{ name: 'link', label: 'Link', required: false, widget: 'string', pattern: ['^/', 'Link musi zaczynać się od /.'] }];
  assert.equal(validateEntry(link, { link: 'kontakt' }).link, 'Link musi zaczynać się od /.');
  assert.deepEqual(validateEntry(link, { link: '' }), {}, 'empty optional field skips the pattern');
  const body = [{ name: 'body', label: 'Treść', required: true, widget: 'markdown', minlength: 1 }];
  assert.equal(validateEntry(body, {}, '').body, 'Uzupełnij pole „Treść”.');
  const sel = [{ name: 's', label: 'Strona', required: true, widget: 'select', options: ['left'] }];
  assert.equal(validateEntry(sel, { s: 'up' }).s, 'Wybierz jedną z opcji: „Strona”.');
});

test('dirty-state diff ignores undefined versus missing keys', () => {
  assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(sameValue([1, { x: 2 }], [1, { x: 3 }]), false);
  const original = { data: { title: 'A', sections: [{ type: 'hero' }] }, body: 'x' };
  assert.equal(isDirty(original, structuredClone(original)), false);
  const edited = { data: setIn(original.data, ['sections', 0, 'heading'], 'Nowy'), body: 'x' };
  assert.equal(isDirty(original, edited), true);
  assert.deepEqual(changedFields(original, { ...edited, body: 'y' }), ['sections', 'body']);
  assert.equal(original.data.sections[0].heading, undefined, 'setIn does not change the input');
  assert.equal(getIn(edited.data, ['sections', 0, 'heading']), 'Nowy');
});

test('slug preview transliterates Polish letters', () => {
  assert.equal(slugify('Zażółć gęślą jaźń!'), 'zazolc-gesla-jazn');
  assert.equal(slugify('  Otwieramy ogródek letni 2026  '), 'otwieramy-ogrodek-letni-2026');
  assert.equal(slugify('Łódź & Kraków'), 'lodz-krakow');
  assert.equal(isValidId(slugify('x'.repeat(200))), true);
  assert.equal(slugify('!!!'), '');
});

test('hash routes parse and build both ways', () => {
  assert.deepEqual(parseHash(''), { name: 'home' });
  assert.deepEqual(parseHash('#/'), { name: 'home' });
  assert.deepEqual(parseHash('#/c/blog'), { name: 'list', collection: 'blog' });
  assert.deepEqual(parseHash('#/c/pages/home'), { name: 'entry', collection: 'pages', id: 'home' });
  assert.deepEqual(parseHash('#/c/pages/_nowy'), { name: 'new', collection: 'pages' });
  assert.deepEqual(parseHash('#/c/pages/home/historia'), { name: 'history', collection: 'pages', id: 'home' });
  assert.deepEqual(parseHash('#/x/y'), { name: 'notFound' });
  assert.deepEqual(parseHash('#/c/%E0%A4%A/a'), { name: 'notFound' });
  for (const route of [{ name: 'list', collection: 'seo-pages' }, { name: 'history', collection: 'blog', id: 'a-b' }]) {
    assert.deepEqual(parseHash(href(route)), route);
  }
  assert.deepEqual(parentRoute({ name: 'history', collection: 'blog', id: 'a' }), { name: 'entry', collection: 'blog', id: 'a' });
  assert.equal(parentRoute({ name: 'home' }), null);
});

test('markdown toolbar: bold, heading, list, link', () => {
  assert.deepEqual(applyFormat('ala ma kota', 4, 6, 'bold'), { text: 'ala **ma** kota', start: 6, end: 8 });
  assert.equal(applyFormat('', 0, 0, 'bold').text, '**pogrubiony tekst**');
  assert.equal(applyFormat('a\nTytuł\nb', 3, 3, 'heading').text, 'a\n## Tytuł\nb');
  assert.equal(applyFormat('a\n## Tytuł\nb', 4, 4, 'heading').text, 'a\nTytuł\nb');
  assert.equal(applyFormat('jeden\ndwa', 0, 9, 'list').text, '- jeden\n- dwa');
  const link = applyFormat('zobacz menu', 7, 11, 'link');
  assert.equal(link.text, 'zobacz [menu](https://)');
  assert.equal(link.text.slice(link.start, link.end), 'https://');
});

test('Polish plurals, dates and relative times', () => {
  assert.equal(countLabel(1, 'wpis', 'wpisy', 'wpisów'), '1 wpis');
  assert.equal(countLabel(3, 'wpis', 'wpisy', 'wpisów'), '3 wpisy');
  assert.equal(countLabel(12, 'wpis', 'wpisy', 'wpisów'), '12 wpisów');
  assert.equal(countLabel(22, 'wpis', 'wpisy', 'wpisów'), '22 wpisy');
  assert.equal(formatDate('2026-05-20'), '20 maja 2026');
  assert.equal(formatDate('nonsense'), '');
  const now = Date.parse('2026-12-02T12:00:00Z');
  assert.equal(relativeTime('2026-12-02T11:59:40Z', now), 'przed chwilą');
  assert.equal(relativeTime('2026-12-02T11:55:00Z', now), '5 min temu');
  assert.equal(relativeTime('2026-12-02T09:00:00Z', now), '3 godz. temu');
  assert.equal(relativeTime('2026-12-01T09:00:00Z', now), '1 dzień temu');
});
