import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { blobSha } from './fake-repo.mjs';
import { HEAD_OID, loginByCode, PILOT_CMS, startGateway, upstreamSince } from './helpers.mjs';

const HOME = 'src/content/pages/home.json';
const BLOG = 'src/content/blog/otwieramy-ogrodek.md';

describe('content API: reading and saving', () => {
  let gw;
  let token;
  before(async () => {
    gw = await startGateway({ statusCacheMs: 0 }, { enforceHead: true });
    ({ token } = await loginByCode(gw));
  });
  after(async () => { await gw.close(); });

  const api = (method, p, body) => gw.request(method, p, { body, headers: { authorization: `Bearer ${token}` } });
  const repo = () => gw.fake.repo;
  const mutations = (from) => upstreamSince(gw, from).filter((r) => r.url === '/graphql' && /mutation/.test(r.body));
  const home = async () => (await api('GET', '/api/content/pages/home')).json;

  test('every route needs a session', async () => {
    for (const [m, p] of [['GET', '/api/content'], ['GET', '/api/content/pages/home'], ['PUT', '/api/content/pages/home'],
      ['POST', '/api/media'], ['GET', '/api/status'], ['GET', '/api/media?path=src/assets/uploads/anna.png']]) {
      const r = await gw.request(m, p, { body: m === 'GET' ? undefined : {} });
      assert.equal(r.status, 401, `${m} ${p}`);
      assert.match(r.json.message, /Sesja wygasła/);
    }
    assert.equal((await gw.request('GET', '/api/content', { headers: { authorization: 'Bearer k8a_nope' } })).status, 401);
  });

  test('lists collections with Polish labels, icons and counts in one GraphQL call', async () => {
    const from = gw.fake.requests.length;
    const r = await api('GET', '/api/content');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.site, { name: 'Kawiarnia Pilot', siteUrl: 'https://pilot.test' });
    const byName = Object.fromEntries(r.json.collections.map((c) => [c.name, c]));
    assert.deepEqual(byName.pages, { name: 'pages', label: 'Strony', icon: 'page', count: 2 });
    assert.equal(byName.blog.count, 1);
    assert.equal(byName.team.count, 1);
    assert.equal(byName['seo-pages'].count, 0);
    assert.equal(upstreamSince(gw, from).length, 1);
  });

  test('schema is the registry copy of studio.json', async () => {
    const r = await api('GET', '/api/content/schema');
    assert.deepEqual(r.json, JSON.parse(readFileSync(path.join(PILOT_CMS, 'studio.json'), 'utf8')));
  });

  test('lists entries with title, date and image', async () => {
    const pages = await api('GET', '/api/content/pages');
    assert.deepEqual(pages.json.entries.map((e) => e.id).sort(), ['home', 'o-nas']);
    const blog = await api('GET', '/api/content/blog');
    assert.deepEqual(blog.json.entries, [{ id: 'otwieramy-ogrodek', title: 'Otwieramy ogródek letni', date: '2026-05-20',
      image: 'src/assets/uploads/kawiarnia.png' }]);
  });

  test('reads an entry: image values as repo paths, dates as strings, body separate', async () => {
    const page = await home();
    assert.equal(page.path, HOME);
    assert.equal(page.sha, blobSha(Buffer.from(repo().text(HOME))));
    assert.equal(page.data.sections[0].image, 'src/assets/uploads/kawiarnia.png');
    assert.equal(page.data.sections[1].image, 'src/assets/uploads/anna.png');
    const post = (await api('GET', '/api/content/blog/otwieramy-ogrodek')).json;
    assert.equal(post.data.pubDate, '2026-05-20');
    assert.equal(post.data.cover, 'src/assets/uploads/kawiarnia.png');
    assert.match(post.body, /^Od 1 czerwca/);
    assert.equal((await api('GET', '/api/content/pages/brak')).status, 404);
  });

  test('saving an unchanged blog post writes the same file text back', async () => {
    const before = repo().text(BLOG);
    const post = (await api('GET', '/api/content/blog/otwieramy-ogrodek')).json;
    const r = await api('PUT', '/api/content/blog/otwieramy-ogrodek', { data: post.data, body: post.body, sha: post.sha });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(repo().text(BLOG), before);
  });

  test('saves a valid tile change: Polish commit message, JSON text, relative image path', async () => {
    const page = await home();
    page.data.sections[0].heading = 'Najlepsza kawa w mieście';
    const r = await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.commit, repo().head);
    const text = repo().text(HOME);
    assert.equal(r.json.sha, blobSha(Buffer.from(text)));
    assert.ok(text.endsWith('}\n'));
    const saved = JSON.parse(text);
    assert.equal(saved.sections[0].heading, 'Najlepsza kawa w mieście');
    assert.equal(saved.sections[0].image, '../../assets/uploads/kawiarnia.png');
    assert.equal(repo().commits.get(repo().head).message,
      'Zmiana: Strony „Kawiarnia Pilot: kawa i ciasta w sercu miasta” (Anna Nowak)');
  });

  test('a stale sha answers 409 and nothing is committed', async () => {
    const page = await home();
    const from = gw.fake.requests.length;
    const r = await api('PUT', '/api/content/pages/home', { data: page.data, sha: 'f'.repeat(40) });
    assert.equal(r.status, 409);
    assert.match(r.json.message, /zmienił się/);
    assert.equal(mutations(from).length, 0);
  });

  test('a head that moved for another file is retried and the save goes through', async () => {
    const page = await home();
    repo().write('src/content/team/anna.json', repo().text('src/content/team/anna.json'));
    page.data.description = 'Nowy opis strony.';
    const r = await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  });

  test('too long title and too long tile heading answer 422 with field errors', async () => {
    const page = await home();
    page.data.title = 'A'.repeat(71);
    page.data.sections[0].heading = 'B'.repeat(81);
    const from = gw.fake.requests.length;
    const r = await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha });
    assert.equal(r.status, 422);
    assert.ok(r.json.errors.some((e) => e.field === 'title'), JSON.stringify(r.json));
    const tile = r.json.errors.find((e) => e.field === 'sections.heading');
    assert.equal(tile?.tile, 0, JSON.stringify(r.json));
    assert.match(tile.message, /Kafelek 1/);
    assert.equal(mutations(from).length, 0);
  });

  test('another collection\'s data shape and a missing image are refused', async () => {
    const post = (await api('GET', '/api/content/blog/otwieramy-ogrodek')).json;
    const wrong = await api('PUT', '/api/content/blog/otwieramy-ogrodek',
      { data: { name: 'Anna', role: 'x', photo: 'src/assets/uploads/anna.png', order: 1 }, sha: post.sha });
    assert.equal(wrong.status, 422);
    const page = await home();
    page.data.sections[0].image = 'src/assets/uploads/brak.png';
    const missing = await api('PUT', '/api/content/pages/home', { data: page.data, sha: page.sha });
    assert.equal(missing.status, 422);
    assert.match(missing.json.errors.map((e) => e.message).join(' '), /nie znaleziono zdjęcia/i);
  });

  test('path traversal, unknown collections and bad ids are refused before GitHub', async () => {
    const from = gw.fake.requests.length;
    const cases = [['/api/content/pages/..%2f..%2fcms', 400], ['/api/content/pages/../../cms/x', 400],
      ['/api/content/cms/x', 404], ['/api/content/pages/Home', 400], ['/api/content/pages/a.json', 400],
      ['/api/content/pages/home/extra/more', 400], ['/api/content/pages/-x', 400]];
    for (const [p, status] of cases) {
      const r = await api('PUT', p, { data: {}, sha: HEAD_OID });
      assert.equal(r.status, status, p);
      assert.ok(r.json.message, p);
    }
    assert.equal(upstreamSince(gw, from).length, 0);
    assert.equal((await gw.request('PUT', '/api/content/pages/home', { body: 'x', headers: { authorization: `Bearer ${token}`,
      'content-type': 'text/plain' } })).status, 415);
  });

  test('a new entry gets a slug with Polish letters transliterated; a second one is 409', async () => {
    const data = { title: 'Zażółć gęślą jaźń', description: 'Opis.',
      sections: [{ type: 'faq', heading: 'Pytania', items: [{ q: 'Czy?', a: 'Tak.' }] }] };
    const r = await api('POST', '/api/content/pages', { data });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.id, 'zazolc-gesla-jazn');
    assert.ok(repo().has('src/content/pages/zazolc-gesla-jazn.json'));
    assert.match(repo().commits.get(repo().head).message, /^Nowy wpis: Strony „Zażółć gęślą jaźń” \(Anna Nowak\)$/);
    assert.equal((await api('POST', '/api/content/pages', { data })).status, 409);
  });

  test('delete needs the current sha', async () => {
    const page = (await api('GET', '/api/content/pages/zazolc-gesla-jazn')).json;
    assert.equal((await api('DELETE', `/api/content/pages/zazolc-gesla-jazn?sha=${'f'.repeat(40)}`)).status, 409);
    const r = await api('DELETE', `/api/content/pages/zazolc-gesla-jazn?sha=${page.sha}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(repo().has('src/content/pages/zazolc-gesla-jazn.json'), false);
    assert.match(repo().commits.get(repo().head).message, /^Usunięcie: Strony „Zażółć gęślą jaźń” \(Anna Nowak\)$/);
  });
});
