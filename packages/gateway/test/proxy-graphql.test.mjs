import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { HEAD_OID, loginByCode, startGateway, upstreamSince } from './helpers.mjs';

// The same mutation text Sveltia 5.1.0 sends (backends/git/github/commits.js).
const COMMIT_MUTATION = `mutation($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid committedDate file_0: file(path: "x") { oid } } } }`;

const b64 = (text) => Buffer.from(text).toString('base64');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

function post({ title = 'Nowe menu na lato', cover = '../../assets/uploads/kawiarnia.png' } = {}) {
  return `---\ntitle: ${title}\ndescription: Krótki opis\npubDate: 2026-06-01\n${cover ? `cover: ${cover}\n` : ''}draft: false\n---\n\nTreść wpisu.\n`;
}

function commitInput(additions, { deletions = [], repo = 'kr8ors/pilot-site', branch = 'main' } = {}) {
  return {
    branch: { repositoryNameWithOwner: repo, branchName: branch },
    expectedHeadOid: HEAD_OID,
    fileChanges: { additions, deletions },
    message: { headline: 'Aktualizacja' },
  };
}

describe('GraphQL proxy', () => {
  let gw;
  let token;
  before(async () => {
    gw = await startGateway();
    ({ token } = await loginByCode(gw));
  });
  after(async () => { await gw.close(); });

  const gql = (body) => gw.request('POST', '/github/graphql', { token, body });
  const commit = (input) => gql({ query: COMMIT_MUTATION, variables: { input } });
  const graphqlCalls = (from) => upstreamSince(gw, from).filter((r) => r.url === '/graphql');

  async function expectRefused(body, pattern) {
    const from = gw.fake.requests.length;
    const r = await gql(body);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.errors), JSON.stringify(r.json));
    if (pattern) assert.match(r.json.errors[0].message, pattern);
    assert.equal(graphqlCalls(from).length, 0, 'refused request must not reach GitHub');
    return r;
  }

  test('query on the session repo passes (Sveltia style, with variables)', async () => {
    const from = gw.fake.requests.length;
    const r = await gql({ query: 'query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { defaultBranchRef { name } } }',
      variables: { owner: 'kr8ors', repo: 'pilot-site' } });
    assert.equal(r.status, 200);
    assert.ok(r.json.data);
    assert.equal(graphqlCalls(from).length, 1);
  });

  test('query on another repo is refused (variables and inline)', async () => {
    await expectRefused({ query: 'query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { id } }',
      variables: { owner: 'kr8ors', repo: 'other' } }, /nie należy/);
    await expectRefused({ query: '{ repository(owner: "evil", name: "pilot-site") { id } }' });
    await expectRefused({ query: '{ a: repository(owner: "kr8ors", name: "pilot-site") { id } b: repository(owner: "x", name: "y") { id } }' });
  });

  test('node lookups, viewer and pivots to other repos are refused', async () => {
    await expectRefused({ query: '{ node(id: "R_abc") { id } }' });
    await expectRefused({ query: '{ nodes(ids: ["R_abc"]) { id } }' });
    await expectRefused({ query: '{ viewer { login } }' });
    await expectRefused({ query: '{ repository(owner: "kr8ors", name: "pilot-site") { forks(first: 5) { nodes { id } } } }' });
    await expectRefused({ query: 'query { ...F } fragment F on Query { viewer { login } }' });
  });

  test('mutations other than createCommitOnBranch are refused, including aliases and two mutations', async () => {
    await expectRefused({ query: 'mutation { deleteRef(input: {refId: "x"}) { clientMutationId } }' }, /nie jest dostępna/);
    await expectRefused({ query: 'mutation { createCommitOnBranch: deleteRef(input: {refId: "x"}) { clientMutationId } }' });
    await expectRefused({ query: `mutation($input: CreateCommitOnBranchInput!) {
      createCommitOnBranch(input: $input) { commit { oid } } deleteRef(input: {refId: "x"}) { clientMutationId } }`,
    variables: { input: commitInput([]) } });
    await expectRefused({ query: `mutation A($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }
      mutation B { deleteRef(input: {refId: "x"}) { clientMutationId } }`, variables: { input: commitInput([]) } });
    await expectRefused({ query: 'mutation { updateRef(input: {refId: "x", oid: "y"}) { clientMutationId } }' });
  });

  test('createCommitOnBranch with a valid blog post passes and reaches GitHub', async () => {
    const from = gw.fake.requests.length;
    const r = await commit(commitInput([{ path: 'src/content/blog/nowe-menu.md', contents: b64(post()) }]));
    assert.equal(r.status, 200);
    assert.equal(r.json.errors, undefined, JSON.stringify(r.json));
    assert.equal(r.json.data.createCommitOnBranch.commit.oid, 'b'.repeat(40));
    const [sent] = graphqlCalls(from);
    assert.ok(sent, 'mutation forwarded');
    assert.equal(JSON.parse(sent.body).variables.input.fileChanges.additions[0].path, 'src/content/blog/nowe-menu.md');
    assert.equal(sent.headers.authorization, 'Bearer ghp_pilot_test_token');
  });

  test('a too-long title is refused with a Polish message', async () => {
    const r = await expectRefused(
      { query: COMMIT_MUTATION, variables: { input: commitInput([{ path: 'src/content/blog/x.md', contents: b64(post({ title: 'A'.repeat(81) })) }]) } },
      /Nie zapisano zmian\..*najwyżej 80 znaków/,
    );
    assert.match(r.json.errors[0].message, /Tytuł wpisu/);
  });

  test('paths under .github/, cms/ and src/content.config.ts are refused', async () => {
    for (const p of ['.github/workflows/deploy.yml', 'cms/config.yml', 'cms/schemas/blog.json', 'src/content.config.ts',
      'src/content/blog/../../../package.json', 'astro.config.mjs', 'public/admin/index.html']) {
      await expectRefused({ query: COMMIT_MUTATION, variables: { input: commitInput([{ path: p, contents: b64('x: 1\n') }]) } },
        /nie można zmienić/);
    }
    await expectRefused({ query: COMMIT_MUTATION,
      variables: { input: commitInput([], { deletions: [{ path: 'src/content.config.ts' }] }) } }, /nie można zmienić/);
  });

  test('wrong repo, wrong branch or a branch id are refused', async () => {
    const file = [{ path: 'src/content/blog/x.md', contents: b64(post()) }];
    await expectRefused({ query: COMMIT_MUTATION, variables: { input: commitInput(file, { repo: 'kr8ors/other' }) } });
    await expectRefused({ query: COMMIT_MUTATION, variables: { input: commitInput(file, { branch: 'gh-pages' }) } });
    const withId = commitInput(file);
    withId.branch = { id: 'REF_abc' };
    await expectRefused({ query: COMMIT_MUTATION, variables: { input: withId } });
  });

  test('an image reference to a missing file is refused', async () => {
    await expectRefused({ query: COMMIT_MUTATION,
      variables: { input: commitInput([{ path: 'src/content/blog/x.md', contents: b64(post({ cover: '../../assets/uploads/brak.png' })) }]) } },
    /Nie znaleziono zdjęcia/);
  });

  test('the image added in the same mutation makes the post valid', async () => {
    const from = gw.fake.requests.length;
    const r = await commit(commitInput([
      { path: 'src/assets/uploads/nowe.png', contents: PNG },
      { path: 'src/content/blog/x.md', contents: b64(post({ cover: '../../assets/uploads/nowe.png' })) },
    ]));
    assert.equal(r.json.errors, undefined, JSON.stringify(r.json));
    assert.equal(graphqlCalls(from).length, 1);
  });

  test('an image deleted in the same mutation no longer counts as present', async () => {
    await expectRefused({ query: COMMIT_MUTATION, variables: { input: commitInput(
      [{ path: 'src/content/blog/x.md', contents: b64(post()) }],
      { deletions: [{ path: 'src/assets/uploads/kawiarnia.png' }] },
    ) } }, /Nie znaleziono zdjęcia/);
  });

  test('broken base64 and oversized files are refused', async () => {
    await expectRefused({ query: COMMIT_MUTATION,
      variables: { input: commitInput([{ path: 'src/assets/uploads/a.png', contents: '@@not base64@@' }]) } });
    const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64');
    await expectRefused({ query: COMMIT_MUTATION,
      variables: { input: commitInput([{ path: 'src/assets/uploads/big.png', contents: big }]) } }, /za duży/);
  });

  test('inline-literal input is checked the same way', async () => {
    await expectRefused({ query: `mutation { createCommitOnBranch(input: { branch: { repositoryNameWithOwner: "kr8ors/pilot-site",
      branchName: "main" }, expectedHeadOid: "${HEAD_OID}", message: { headline: "x" },
      fileChanges: { additions: [{ path: ".github/workflows/x.yml", contents: "eDogMQo=" }] } }) { commit { oid } } }` }, /nie można zmienić/);
  });
});
