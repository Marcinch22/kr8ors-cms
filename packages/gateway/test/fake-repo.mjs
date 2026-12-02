// In-memory git repository for the fake GitHub: commits with full file snapshots, a branch head,
// and a GraphQL schema that mirrors the few GitHub types the gateway uses.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { buildSchema } from 'graphql';

export const HEAD_OID = 'a'.repeat(40);
export const REPO = 'kr8ors/pilot-site';
const PILOT = new URL('../../../examples/pilot-site/', import.meta.url);

export const SEED_FILES = [
  'src/content/blog/otwieramy-ogrodek.md',
  'src/content/team/anna.json',
  'src/content/pages/home.json',
  'src/content/pages/o-nas.json',
  'src/assets/uploads/kawiarnia.png',
  'src/assets/uploads/anna.png',
  'src/content.config.ts',
];

export const blobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const fileRecord = (bytes) => ({ bytes, sha: blobSha(bytes) });

/** Seed file from the pilot site; text files with LF endings as GitHub stores them (Windows checkouts add CR). */
function seedBytes(p) {
  const bytes = readFileSync(new URL(p, PILOT));
  return p.endsWith('.png') ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
}

export const SCHEMA = buildSchema(`
  type Query { repository(owner: String!, name: String!): Repository }
  type Mutation { createCommitOnBranch(input: CreateCommitOnBranchInput!): CreateCommitOnBranchPayload }
  type Repository { id: ID! nameWithOwner: String! defaultBranchRef: Ref ref(qualifiedName: String!): Ref
    object(expression: String): GitObject }
  type Ref { name: String! target: GitObject }
  interface GitObject { oid: String! }
  type Commit implements GitObject { oid: String! committedDate: String! message: String! file(path: String!): TreeEntry }
  type Tree implements GitObject { oid: String! entries: [TreeEntry!] }
  type Blob implements GitObject { oid: String! text: String isBinary: Boolean isTruncated: Boolean! byteSize: Int! }
  type TreeEntry { name: String! path: String! type: String! oid: String! object: GitObject }
  input CommittableBranch { repositoryNameWithOwner: String branchName: String id: ID }
  input FileAddition { path: String! contents: String! }
  input FileDeletion { path: String! }
  input FileChanges { additions: [FileAddition!] deletions: [FileDeletion!] }
  input CommitMessage { headline: String! body: String }
  input CreateCommitOnBranchInput { branch: CommittableBranch! expectedHeadOid: String! message: CommitMessage!
    fileChanges: FileChanges clientMutationId: String }
  type CreateCommitOnBranchPayload { commit: Commit }
`);

/**
 * @param {{ enforceHead?: boolean }} options enforceHead: refuse commits whose expectedHeadOid is
 *   not the branch head (real GitHub behaviour). Off by default for the older proxy tests, which
 *   always send the seed head.
 */
export function createFakeRepo({ enforceHead = false } = {}) {
  const seed = new Map(SEED_FILES.map((p) => [p, fileRecord(seedBytes(p))]));
  const commits = new Map([[HEAD_OID, { oid: HEAD_OID, parent: null, files: seed, message: 'Pierwsza wersja strony',
    authorName: 'Kr8ors', date: '2026-05-01T08:00:00Z' }]]);
  const signals = new Map();
  let head = HEAD_OID;
  let counter = 0;

  const resolveRev = (rev) => (rev === 'main' || rev === 'refs/heads/main' ? commits.get(head) : commits.get(rev) ?? null);

  /** Apply one createCommitOnBranch input; returns the new commit or throws a GitHub-like error. */
  function commit(input) {
    if (input.branch.repositoryNameWithOwner !== REPO || input.branch.branchName !== 'main') throw new Error('Could not resolve to a Ref');
    if (enforceHead && input.expectedHeadOid !== head) {
      throw new Error(`Expected branch to point to "${input.expectedHeadOid}" but it did not. Pull and try again.`);
    }
    const files = new Map(commits.get(head).files);
    for (const d of input.fileChanges?.deletions ?? []) {
      if (!files.delete(d.path)) throw new Error(`A path was requested for deletion which does not exist as of commit oid \`${head}\``);
    }
    for (const a of input.fileChanges?.additions ?? []) files.set(a.path, fileRecord(Buffer.from(a.contents, 'base64')));
    counter += 1;
    // The first new commit keeps the oid the older proxy tests expect.
    const oid = counter === 1 ? 'b'.repeat(40) : createHash('sha1').update(`commit ${counter}`).digest('hex');
    const date = new Date(Date.parse('2026-06-01T10:00:00Z') + counter * 60_000).toISOString().replace('.000', '');
    commits.set(oid, { oid, parent: head, files, message: input.message.headline, authorName: 'kr8ors-cms[bot]', date });
    head = oid;
    return commits.get(oid);
  }

  return {
    commits, signals, commit, resolveRev,
    historyOf: (filePath, from = head) => historyOf(commits, filePath, from),
    get head() { return head; },
    text: (p, rev = head) => commits.get(rev)?.files.get(p)?.bytes.toString('utf8') ?? null,
    has: (p, rev = head) => Boolean(commits.get(rev)?.files.has(p)),
    /** Put a file on the branch outside the gateway (another editor's change). */
    write: (p, text, message = 'Zmiana z zewnątrz') => commit({ branch: { repositoryNameWithOwner: REPO, branchName: 'main' },
      expectedHeadOid: head, message: { headline: message },
      fileChanges: { additions: [{ path: p, contents: Buffer.from(text).toString('base64') }] } }),
  };
}

/** Commits from `from` back that changed one path, newest first. */
function historyOf(commits, filePath, from) {
  const out = [];
  for (let c = commits.get(from); c; c = commits.get(c.parent)) {
    const parent = commits.get(c.parent);
    if (c.files.get(filePath)?.sha !== parent?.files.get(filePath)?.sha) out.push(c);
  }
  return out;
}

function treeEntryOf(c, filePath) {
  const blob = c.files.get(filePath);
  const name = filePath.split('/').pop();
  if (blob) {
    const text = blob.bytes.includes(0) ? null : blob.bytes.toString('utf8');
    return { name, path: filePath, type: 'blob', oid: blob.sha,
      object: { __typename: 'Blob', oid: blob.sha, text, isBinary: text === null, isTruncated: false, byteSize: blob.bytes.length } };
  }
  const prefix = filePath === '' ? '' : `${filePath}/`;
  const children = new Map();
  for (const p of c.files.keys()) {
    if (!p.startsWith(prefix)) continue;
    const child = p.slice(prefix.length).split('/')[0];
    children.set(child, `${prefix}${child}`);
  }
  if (children.size === 0) return null;
  const oid = createHash('sha1').update(`tree ${c.oid} ${filePath}`).digest('hex');
  return { name, path: filePath, type: 'tree', oid,
    object: { __typename: 'Tree', oid, entries: () => [...children.values()].map((p) => treeEntryOf(c, p)) } };
}

const commitObject = (c) => c && ({ __typename: 'Commit', oid: c.oid, committedDate: c.date, message: c.message,
  file: ({ path }) => treeEntryOf(c, path) });

/** Root value for graphql(): resolvers over the fake repo. */
export function rootValue(repo) {
  const ref = () => ({ name: 'main', target: commitObject(repo.resolveRev('main')) });
  return {
    repository: ({ owner, name }) => (`${owner}/${name}` !== REPO ? null : {
      id: 'R1', nameWithOwner: REPO, defaultBranchRef: ref,
      ref: ({ qualifiedName }) => (qualifiedName === 'refs/heads/main' || qualifiedName === 'main' ? ref() : null),
      object: ({ expression }) => {
        const [rev, filePath] = String(expression).split(/:(.*)/s);
        const c = repo.resolveRev(rev);
        if (!c) return null;
        return filePath === undefined ? commitObject(c) : treeEntryOf(c, filePath)?.object ?? null;
      },
    }),
    createCommitOnBranch: ({ input }) => ({ commit: commitObject(repo.commit(input)) }),
  };
}
