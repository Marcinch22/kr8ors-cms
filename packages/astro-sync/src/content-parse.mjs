import yaml from 'js-yaml';

import { isTileUnion, pickTileMember } from './tiles-schema.mjs';

// Same regexes and parser as @astrojs/markdown-remark (Astro 5): the guard must read a file exactly
// as `astro build` will, or it would pass files that break the build (red team finding 6).
const frontmatterRE = /(?:^﻿?|^\s*\n)(?:---|\+\+\+)([\s\S]*?\n)(?:---|\+\+\+)/;
const frontmatterTypeRE = /(?:^﻿?|^\s*\n)(---|\+\+\+)/;

/**
 * Parse a content file the way Astro does.
 * @param {string} content File text.
 * @param {'frontmatter'|'json'|'yaml'} format Collection format.
 * @returns {{ data: unknown, body?: string }}
 * @throws {Error} With a Polish message when the file cannot be read.
 */
export function parseContentFile(content, format) {
  try {
    if (format === 'json') return { data: JSON.parse(content) };
    if (format === 'yaml') return { data: yaml.load(content) };
    const raw = frontmatterRE.exec(content)?.[1];
    if (raw == null) return { data: {}, body: content };
    if (frontmatterTypeRE.exec(content)?.[1] === '+++') {
      throw new Error('Format TOML nie jest obsługiwany w CMS.');
    }
    const parsed = yaml.load(raw);
    return { data: parsed && typeof parsed === 'object' ? parsed : {}, body: content.replace(`---${raw}---`, '') };
  } catch (error) {
    if (error.message.startsWith('Format TOML')) throw error;
    throw new Error('Plik ma błąd składni i strona by się nie zbudowała. Popraw ostatnią zmianę.');
  }
}

const DATE_FORMATS = new Set(['date', 'date-time', 'unix-time']);

/** Whether a JSON Schema node accepts a date (Astro emits an anyOf of date formats for z.date). */
function acceptsDate(schema) {
  if (!schema || typeof schema !== 'object') return false;
  if (DATE_FORMATS.has(schema.format)) return true;
  return (schema.anyOf ?? schema.oneOf ?? []).some(acceptsDate);
}

/**
 * Prepare parsed data for JSON Schema validation. js-yaml turns unquoted dates into Date objects:
 * Zod accepts them only for date fields, so a Date in any other field must fail validation.
 * @param {unknown} value Parsed value.
 * @param {object} schema JSON Schema node for this value.
 * @returns {unknown}
 */
export function prepareForSchema(value, schema) {
  if (value instanceof Date) {
    return acceptsDate(schema) ? value.toISOString() : { __unquotedDate: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map((item) => prepareForSchema(item, schema?.items));
  if (value && typeof value === 'object') {
    // A tile is checked against the union member its `type` names, so use that member's fields.
    const node = isTileUnion(schema) ? pickTileMember(schema, value) : schema;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = prepareForSchema(item, node?.properties?.[key] ?? node?.additionalProperties);
    }
    return out;
  }
  return value;
}
