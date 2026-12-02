import { Kind, parse, valueFromASTUntyped, visit } from 'graphql';

// Root query fields Sveltia uses with this setup (checked in Sveltia 5.1.0 source: every query
// starts with repository(owner: $owner, name: $repo)). node/nodes lookups by ID are not needed.
const ROOT_QUERY_FIELDS = new Set(['repository', '__typename', 'rateLimit']);
// Fields that hop from the session repo to other repositories or accounts.
const DENIED_FIELDS = new Set(['forks', 'parent', 'templateRepository', 'repositories',
  'repositoriesContributedTo', 'starredRepositories', 'watching', 'pinnedItems', 'pinnableItems',
  'organization', 'repositoryOwner', 'topRepositories', 'search', 'viewer', 'enterprise']);
const ALLOWED_MUTATION = 'createCommitOnBranch';

export const GQL_MSG = {
  invalid: 'Nieprawidłowe zapytanie.',
  otherRepo: 'To repozytorium nie należy do tej strony.',
  notAllowed: 'Ta operacja nie jest dostępna w edytorze.',
};

const refuse = (message, reason) => ({ ok: false, message, reason });

function argValue(field, name, variables) {
  const arg = field.arguments?.find((a) => a.name.value === name);
  return arg ? valueFromASTUntyped(arg.value, variables) : undefined;
}

/** Walk every field in the document; refuse pivots and repository() calls to another repo. */
function checkFields(doc, variables, site) {
  let problem = null;
  visit(doc, {
    Field(field) {
      const name = field.name.value;
      if (DENIED_FIELDS.has(name)) problem ??= refuse(GQL_MSG.notAllowed, `field ${name}`);
      if (name !== 'repository' || !field.arguments?.length) return;
      const owner = argValue(field, 'owner', variables);
      const repo = argValue(field, 'name', variables);
      const same = typeof owner === 'string' && typeof repo === 'string'
        && owner.toLowerCase() === site.owner.toLowerCase() && repo.toLowerCase() === site.repoName.toLowerCase();
      if (!same) problem ??= refuse(GQL_MSG.otherRepo, 'other repository');
    },
  });
  return problem;
}

function checkQueryRoot(operation) {
  for (const selection of operation.selectionSet.selections) {
    if (selection.kind !== Kind.FIELD) return refuse(GQL_MSG.notAllowed, 'root fragment');
    const name = selection.name.value;
    if (!ROOT_QUERY_FIELDS.has(name)) return refuse(GQL_MSG.notAllowed, `root field ${name}`);
    if (name === 'repository' && selection.arguments.length < 2) return refuse(GQL_MSG.otherRepo, 'repository without owner/name');
  }
  return null;
}

/** A mutation must be exactly one createCommitOnBranch field, without an alias that could hide it. */
function checkMutationRoot(operation, variables) {
  const selections = operation.selectionSet.selections;
  if (selections.length !== 1 || selections[0].kind !== Kind.FIELD) return refuse(GQL_MSG.notAllowed, 'mutation shape');
  const field = selections[0];
  if (field.name.value !== ALLOWED_MUTATION || field.alias) return refuse(GQL_MSG.notAllowed, `mutation ${field.name.value}`);
  if (field.arguments.length !== 1 || field.arguments[0].name.value !== 'input') return refuse(GQL_MSG.notAllowed, 'mutation args');
  const input = valueFromASTUntyped(field.arguments[0].value, variables);
  if (!input || typeof input !== 'object') return refuse(GQL_MSG.invalid, 'mutation input');
  return { ok: true, kind: 'mutation', input };
}

/**
 * Decide whether a GraphQL request may go to GitHub.
 * @param {{ query: unknown, variables?: unknown }} body Parsed request body.
 * @param {object} site Registry site.
 * @returns {{ ok: true, kind: 'query' } | { ok: true, kind: 'mutation', input: object }
 *   | { ok: false, message: string, reason: string }}
 */
export function analyzeGraphql(body, site) {
  if (typeof body?.query !== 'string' || body.query.length > 200_000) return refuse(GQL_MSG.invalid, 'no query');
  const variables = body.variables ?? {};
  if (typeof variables !== 'object' || Array.isArray(variables)) return refuse(GQL_MSG.invalid, 'variables');
  let doc;
  try {
    doc = parse(body.query, { maxTokens: 20_000, noLocation: true });
  } catch {
    return refuse(GQL_MSG.invalid, 'parse error');
  }
  const operations = doc.definitions.filter((d) => d.kind === Kind.OPERATION_DEFINITION);
  const others = doc.definitions.filter((d) => d.kind !== Kind.OPERATION_DEFINITION && d.kind !== Kind.FRAGMENT_DEFINITION);
  if (operations.length !== 1 || others.length) return refuse(GQL_MSG.notAllowed, 'operation count');
  const fieldProblem = checkFields(doc, variables, site);
  if (fieldProblem) return fieldProblem;
  const [operation] = operations;
  if (operation.operation === 'query') return checkQueryRoot(operation) ?? { ok: true, kind: 'query' };
  if (operation.operation === 'mutation') return checkMutationRoot(operation, variables);
  return refuse(GQL_MSG.notAllowed, 'subscription');
}
