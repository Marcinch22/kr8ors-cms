import { FIELD_LABELS, TILE_LABELS, humanize } from './labels-pl.mjs';
import { TILE_KEY, isTileUnion, tileTypeOf } from './tiles-schema.mjs';

const LONG_TEXT_NAMES = /^(description|lead|excerpt|summary|bio|a|answer|intro|text|content|about|note)$/i;
// Links and contact values stay one line even when their limit is long.
const SHORT_TEXT_NAMES = /(link|url|href|email|phone)$/i;
const DATE_FORMATS = new Set(['date', 'date-time', 'unix-time']);

// Fields inside a tile carry the tile type in their path (`sections[hero].image`) so each type keeps
// its own labels; image fields are listed without it (`sections.image`).
export const plainPath = (dotted) => dotted.replace(/\[[^\]]*\]/g, '');

const isDateSchema = (s) => DATE_FORMATS.has(s?.format) || (s?.anyOf ?? []).some((x) => DATE_FORMATS.has(x.format));

/** Optional fields come out of zod-to-json-schema either as non-required or as anyOf with null. */
function unwrap(schema) {
  const options = schema.anyOf?.filter((s) => s.type !== 'null');
  if (options?.length === 1) return { ...options[0], description: schema.description ?? options[0].description };
  return schema;
}

function labelAndHint(name, dotted, schema, ctx) {
  const description = schema.description?.trim();
  // "Szkic: wpis nie pokaże się" in .describe() reads as label "Szkic" plus a hint.
  const [head, ...tail] = (description ?? '').split(':');
  const fromDescription = head.trim().length > 0 && head.trim().length <= 40 ? head.trim() : undefined;
  const label = ctx.labels[dotted] ?? fromDescription ?? FIELD_LABELS[name] ?? humanize(name);
  ctx.usedLabels[dotted] = label;
  const tailText = tail.join(':').trim();
  const describedHint = tailText ? tailText.charAt(0).toUpperCase() + tailText.slice(1) : undefined;
  const fallbackHint = description && description !== label ? description : undefined;
  const hint = ctx.hints[dotted] ?? (fromDescription ? describedHint : fallbackHint);
  return hint ? { label, hint } : { label };
}

function stringField(name, schema, ctx, dotted) {
  if (ctx.imageFields.has(plainPath(dotted))) return { widget: 'image' };
  if (schema.enum) return { widget: 'select', options: schema.enum };
  const long = !SHORT_TEXT_NAMES.test(name) && ((schema.maxLength ?? 0) > 120 || LONG_TEXT_NAMES.test(name));
  const field = { widget: long ? 'text' : 'string' };
  if (schema.minLength) field.minlength = schema.minLength;
  if (schema.maxLength) field.maxlength = schema.maxLength;
  if (schema.pattern) {
    let message = 'Niedozwolony format.';
    if (schema.pattern === '^[a-z0-9-]+$') message = 'Tylko małe litery bez polskich znaków, cyfry i myślniki.';
    else if (/link|url|href/i.test(name)) message = 'Wpisz adres strony zaczynający się od / albo https://';
    field.pattern = [schema.pattern, message];
  }
  return field;
}

/** Label of one tile type: override, then the member's .describe(), then the default map. */
function tileLabel(type, member, ctx, key) {
  const described = member.description?.split(':')[0].trim();
  const label = ctx.labels[key] ?? (described && described.length <= 40 ? described : undefined)
    ?? TILE_LABELS[type] ?? humanize(type);
  ctx.usedLabels[key] = label;
  return label;
}

/** Sveltia's variable-type list (`types` + `typeKey`), which Studio reads back as `tiles`. */
function tilesField(items, ctx, dotted, limits) {
  const types = items.anyOf.map((member) => {
    const type = tileTypeOf(member);
    const key = `${dotted}[${type}]`;
    const { [TILE_KEY]: _discriminator, ...properties } = member.properties;
    const required = (member.required ?? []).filter((n) => n !== TILE_KEY);
    return {
      name: type,
      label: tileLabel(type, member, ctx, key),
      widget: 'object',
      fields: toFields({ ...member, properties, required }, ctx, key),
    };
  });
  return { widget: 'list', typeKey: TILE_KEY, types, ...limits };
}

function arrayField(name, schema, ctx, dotted) {
  const items = unwrap(schema.items ?? {});
  const limits = {};
  if (schema.minItems) limits.min = schema.minItems;
  if (schema.maxItems) limits.max = schema.maxItems;
  if (items.enum) return { widget: 'select', multiple: true, options: items.enum, ...limits };
  if (isTileUnion(items)) return tilesField(items, ctx, dotted, limits);
  if (ctx.imageFields.has(plainPath(dotted))) {
    return { widget: 'list', field: { name: 'image', label: 'Zdjęcie', widget: 'image' }, ...limits };
  }
  if (items.type === 'object') {
    return { widget: 'list', fields: toFields(items, ctx, dotted), ...limits };
  }
  const { required, ...single } = toField(name, items, true, { ...ctx, imageFields: new Set(), usedLabels: {} }, dotted);
  return { widget: 'list', field: single, ...limits };
}

function typedField(name, schema, ctx, dotted) {
  if (isDateSchema(schema)) return { widget: 'datetime', time_format: false, format: 'YYYY-MM-DD' };
  switch (schema.type) {
    case 'string': return stringField(name, schema, ctx, dotted);
    case 'integer':
    case 'number': {
      const field = { widget: 'number', value_type: schema.type === 'integer' ? 'int' : 'float' };
      if (schema.minimum !== undefined) field.min = schema.minimum;
      if (schema.maximum !== undefined) field.max = schema.maximum;
      return field;
    }
    case 'boolean': return { widget: 'boolean' };
    case 'array': return arrayField(name, schema, ctx, dotted);
    case 'object': return { widget: 'object', fields: toFields(schema, ctx, dotted) };
    default:
      ctx.warnings.push(`Field "${dotted}" has an unsupported schema; edited as plain text.`);
      return { widget: 'string' };
  }
}

/** Map one JSON Schema property to a Sveltia CMS field. */
export function toField(name, rawSchema, required, ctx, dotted = name) {
  const schema = unwrap(rawSchema);
  const field = { name, ...labelAndHint(name, dotted, schema, ctx), ...typedField(name, schema, ctx, dotted) };
  // Sveltia, like Decap, treats every field as required unless told otherwise.
  if (!required) field.required = false;
  if (schema.default !== undefined && !(Array.isArray(schema.default) && schema.default.length === 0)) {
    field.default = schema.default;
  }
  return field;
}

/**
 * Map an object schema's properties to Sveltia fields.
 * @param {object} objectSchema JSON Schema with type object.
 * @param {object} ctx Shared generator context (labels, hints, imageFields, warnings, usedLabels).
 * @param {string} [prefix] Dotted path of the parent field.
 */
export function toFields(objectSchema, ctx, prefix = '') {
  const required = new Set(objectSchema.required ?? []);
  return Object.entries(objectSchema.properties ?? {})
    .filter(([name]) => name !== '$schema')
    .map(([name, schema]) => toField(name, schema, required.has(name), ctx, prefix ? `${prefix}.${name}` : name));
}
