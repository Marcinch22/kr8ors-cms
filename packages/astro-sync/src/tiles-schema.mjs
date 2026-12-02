// Helpers for tile fields: `z.array(z.discriminatedUnion('type', [...]))` in Astro, which reaches us
// as JSON Schema `items.anyOf` whose members each pin `type` with `const` or a one-value `enum`.

export const TILE_KEY = 'type';

/** The tile type a union member stands for, or undefined when the member is not a tile. */
export function tileTypeOf(member) {
  if (!member || member.type !== 'object') return undefined;
  const key = member.properties?.[TILE_KEY];
  if (!key) return undefined;
  if (typeof key.const === 'string') return key.const;
  if (Array.isArray(key.enum) && key.enum.length === 1 && typeof key.enum[0] === 'string') return key.enum[0];
  return undefined;
}

/** Whether a schema node is a tile union (every anyOf member is an object with its own type value). */
export function isTileUnion(schema) {
  const members = schema?.anyOf;
  if (!Array.isArray(members) || members.length === 0) return false;
  const types = members.map(tileTypeOf);
  return types.every(Boolean) && new Set(types).size === types.length;
}

/** The union member that matches a tile value by its `type`, or undefined. */
export function pickTileMember(schema, value) {
  const type = value && typeof value === 'object' ? value[TILE_KEY] : undefined;
  return schema.anyOf.find((member) => tileTypeOf(member) === type);
}

/**
 * Copy a JSON Schema and turn every tile union into ajv's `discriminator` form. ajv then validates
 * a tile only against the member its `type` names, so errors come from that member alone instead
 * of one list per union branch. Accepts exactly the same values as the anyOf it replaces.
 * @param {object} schema JSON Schema (not modified).
 * @returns {object}
 */
export function withDiscriminators(schema) {
  if (Array.isArray(schema)) return schema.map(withDiscriminators);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) out[key] = withDiscriminators(value);
  if (!isTileUnion(schema)) return out;
  const { anyOf, ...rest } = out;
  const oneOf = anyOf.map((member) => ({
    ...member,
    required: [...new Set([TILE_KEY, ...(member.required ?? [])])],
  }));
  return { ...rest, type: 'object', discriminator: { propertyName: TILE_KEY }, oneOf };
}

/**
 * Dotted paths (no indexes) of every tile field in an object schema, for example `['sections']`.
 * @param {object} root Object schema of a collection.
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function tileFieldPaths(root, prefix = '') {
  const found = [];
  for (const [name, raw] of Object.entries(root?.properties ?? {})) {
    const dotted = prefix ? `${prefix}.${name}` : name;
    const schema = raw?.anyOf?.length && !isTileUnion(raw) ? raw.anyOf.find((s) => s.type !== 'null') ?? raw : raw;
    if (schema?.type === 'object') found.push(...tileFieldPaths(schema, dotted));
    if (schema?.type !== 'array') continue;
    const items = schema.items ?? {};
    if (isTileUnion(items)) found.push(dotted);
    else if (items.type === 'object') found.push(...tileFieldPaths(items, dotted));
  }
  return found;
}
