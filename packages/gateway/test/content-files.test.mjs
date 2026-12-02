import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildFileText, imagesToRelative, imagesToRepo, readEntryText, reviveDates, slugify } from '../src/content-files.mjs';
import { historyAuthor } from '../src/content-write.mjs';
import { foldSignals } from '../src/deploy-status.mjs';
import { matchesMagic } from '../src/routes-media.mjs';

const pages = { format: 'json', imageFields: ['sections.image', 'cover'] };

describe('content file helpers', () => {
  test('slugify transliterates Polish letters and trims', () => {
    assert.equal(slugify('  Łódź: Świeże Ciasta & Kawa!  '), 'lodz-swieze-ciasta-kawa');
    assert.equal(slugify('Żółć ĄĘ ńó'), 'zolc-ae-no');
    assert.equal(slugify('Crème brûlée'), 'creme-brulee');
    assert.equal(slugify('!!!'), '');
    assert.ok(slugify('a'.repeat(200)).length <= 80);
  });

  test('image paths: repo paths in Studio, relative paths in files, also inside tiles', () => {
    const file = 'src/content/pages/home.json';
    const data = { cover: 'src/content/pages/x.png', sections: [{ type: 'hero', image: 'src/assets/uploads/a.png' }, { type: 'faq' }] };
    const relative = imagesToRelative(data, pages, file);
    assert.equal(relative.cover, './x.png');
    assert.equal(relative.sections[0].image, '../../assets/uploads/a.png');
    assert.deepEqual(relative.sections[1], { type: 'faq' });
    assert.deepEqual(imagesToRepo(relative, pages, file), data);
    assert.equal(imagesToRelative({ cover: '../../x.png' }, pages, file).cover, '../../x.png', 'unclean values stay for the guard');
  });

  test('frontmatter dates are written unquoted and read back as strings', () => {
    const fields = [{ name: 'pubDate', widget: 'date' }, { name: 'title', widget: 'string' }];
    const data = reviveDates(fields, { title: '2026-05-20', pubDate: '2026-05-20' });
    const text = buildFileText('frontmatter', data, 'Treść.');
    assert.equal(text, "---\ntitle: '2026-05-20'\npubDate: 2026-05-20\n---\n\nTreść.\n");
    const read = readEntryText(text, { format: 'frontmatter', imageFields: [] }, 'src/content/blog/a.md');
    assert.deepEqual(read, { data: { title: '2026-05-20', pubDate: '2026-05-20' }, body: 'Treść.\n' });
  });

  test('history author comes from the trailing parentheses', () => {
    assert.equal(historyAuthor('Zmiana: Blog „X” (Anna Nowak)\n\nbody', 'bot'), 'Anna Nowak');
    assert.equal(historyAuthor('fix: typo', 'Marcin'), 'Marcin');
  });

  test('status folding', () => {
    assert.equal(foldSignals([]).state, 'unknown');
    assert.equal(foldSignals([{ state: 'success', at: '1' }, { state: 'pending', at: '0' }]).state, 'building');
    assert.equal(foldSignals([{ state: 'success', at: '2' }, { state: 'failure', at: '1' }]).state, 'live');
    assert.equal(foldSignals([{ state: 'success', at: '1' }, { state: 'failure', at: '2' }]).state, 'failed');
  });

  test('magic bytes for webp and avif', () => {
    assert.ok(matchesMagic('webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')));
    const avif = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif\0\0\0\0avifmif1miaf', 'latin1')]);
    assert.ok(matchesMagic('avif', avif));
    assert.equal(matchesMagic('avif', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')), false);
  });
});
