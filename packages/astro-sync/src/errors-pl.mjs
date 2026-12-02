import { TILE_LABELS } from './labels-pl.mjs';

const TYPE_NAMES = { string: 'tekst', number: 'liczba', integer: 'liczba całkowita', boolean: 'tak/nie', array: 'lista', object: 'grupa pól' };
const SLUG_PATTERN = '^[a-z0-9-]+$';

/** Turn an ajv instancePath (/faq/0/q) into a dotted field path without indexes (faq.q). */
function fieldOf(error) {
  const base = error.instancePath.split('/').filter(Boolean);
  if (error.keyword === 'required') base.push(error.params.missingProperty);
  if (error.keyword === 'additionalProperties') base.push(error.params.additionalProperty);
  return base;
}

const isIndex = (p) => /^\d+$/.test(p);

/** Label text of a field; `prefix` is the tile key (`sections[hero]`) for fields inside a tile. */
function labelFor(parts, labels = {}, prefix = '') {
  const dotted = parts.filter((p) => !isIndex(p)).join('.');
  const position = parts.find(isIndex);
  const label = labels[prefix ? `${prefix}.${dotted}` : dotted] ?? dotted;
  return { dotted, text: position === undefined ? `„${label}”` : `„${label}” (pozycja ${Number(position) + 1})` };
}

function messageFor(error, text) {
  const p = error.params;
  switch (error.keyword) {
    case 'required': return `Pole ${text} jest wymagane.`;
    case 'maxLength': return `Pole ${text} może mieć najwyżej ${p.limit} znaków.`;
    case 'minLength': return `Pole ${text} musi mieć co najmniej ${p.limit} znaków.`;
    case 'pattern':
      return p.pattern === SLUG_PATTERN
        ? `Pole ${text}: użyj tylko małych liter bez polskich znaków, cyfr i myślników.`
        : `Pole ${text} ma niedozwolony format.`;
    case 'enum': return `Pole ${text}: wybierz jedną z wartości: ${p.allowedValues.join(', ')}.`;
    case 'type': return `Pole ${text} ma zły rodzaj danych (oczekiwano: ${TYPE_NAMES[p.type] ?? p.type}).`;
    case 'minItems': return `Pole ${text}: dodaj co najmniej ${p.limit} pozycje.`;
    case 'maxItems': return `Pole ${text}: dopuszczalne jest najwyżej ${p.limit} pozycji.`;
    case 'minimum': return `Pole ${text} musi być równe co najmniej ${p.limit}.`;
    case 'maximum': return `Pole ${text} może być równe najwyżej ${p.limit}.`;
    case 'additionalProperties': return `Nieznane pole ${text}. Strona go nie obsługuje.`;
    case 'anyOf':
    case 'format': return `Pole ${text}: wpisz poprawną datę.`;
    default: return `Pole ${text} ma niepoprawną wartość.`;
  }
}

/**
 * Find the tile an error points into: walk the path, and when the fields seen so far form a tile
 * field followed by an index, that index is the tile.
 */
function findTile(parts, tileFields, data) {
  const plain = [];
  let node = data;
  for (let i = 0; i < parts.length; i += 1) {
    node = node?.[parts[i]];
    if (isIndex(parts[i])) continue;
    plain.push(parts[i]);
    const next = parts[i + 1];
    if (next !== undefined && isIndex(next) && tileFields.includes(plain.join('.'))) {
      const index = Number(next);
      return { field: plain.join('.'), index, type: node?.[index]?.type, rest: parts.slice(i + 2) };
    }
  }
  return null;
}

/** "Pole „X” jest wymagane." -> "„X” jest wymagane." so it reads after "Kafelek 2 (...): ". */
const afterColon = (message) =>
  (message.startsWith('Pole ') ? message.slice(5) : message.charAt(0).toLowerCase() + message.slice(1));

/** "Kafelek 2 (Baner główny)" for a tile found by findTile. */
function tileHead(tile, labels) {
  const name = labels[`${tile.field}[${tile.type}]`] ?? TILE_LABELS[tile.type];
  return name ? `Kafelek ${tile.index + 1} (${name})` : `Kafelek ${tile.index + 1}`;
}

/**
 * Prefix a message about a value at `parts` (path with indexes) with its tile, when it is inside one.
 * @returns {{ message: string, tile?: number }}
 */
export function inTile(message, parts, { tileFields = [], data, labels = {} } = {}) {
  const tile = tileFields.length ? findTile(parts, tileFields, data) : null;
  return tile ? { message: `${tileHead(tile, labels)}: ${afterColon(message)}`, tile: tile.index } : { message };
}

function tileError(error, tile, labels) {
  const n = tile.index + 1;
  const field = [tile.field, ...tile.rest.filter((p) => !isIndex(p))].join('.');
  if (error.keyword === 'discriminator') {
    const message = typeof tile.type === 'string'
      ? `Kafelek ${n}: nieznany rodzaj kafelka „${tile.type}”. Usuń go i dodaj kafelek z listy.`
      : `Kafelek ${n}: brak rodzaju kafelka. Usuń go i dodaj kafelek z listy.`;
    return { field, tile: tile.index, message };
  }
  const head = tileHead(tile, labels);
  const key = `${tile.field}[${tile.type}]`;
  if (tile.rest.length === 0) {
    return { field, tile: tile.index, message: `${head}: zły rodzaj danych. Usuń go i dodaj kafelek z listy.` };
  }
  const { text } = labelFor(tile.rest, labels, key);
  return { field, tile: tile.index, message: `${head}: ${afterColon(messageFor(error, text))}` };
}

/**
 * Map ajv errors to Polish messages for non-technical editors. Errors from inside anyOf branches
 * are noise for a person (one per branch), so only the anyOf summary is kept. Errors inside a tile
 * name the tile's position and type ("Kafelek 2 (Baner główny): ...") and carry `tile` (0-based).
 * @param {import('ajv').ErrorObject[]} errors
 * @param {Record<string, string>} [labels] Field path to Polish label (tile fields: `sections[hero].heading`).
 * @param {{ tileFields?: string[], data?: unknown }} [context] Tile field paths and the validated data.
 * @returns {{ field: string, message: string, tile?: number }[]}
 */
export function polishErrors(errors = [], labels = {}, { tileFields = [], data } = {}) {
  const anyOfPaths = new Set(errors.filter((e) => e.keyword === 'anyOf').map((e) => e.instancePath));
  const seen = new Set();
  const out = [];
  for (const error of errors) {
    if (error.keyword !== 'anyOf' && anyOfPaths.has(error.instancePath)) continue;
    const parts = fieldOf(error);
    const tile = tileFields.length ? findTile(parts, tileFields, data) : null;
    let entry;
    if (tile) entry = tileError(error, tile, labels);
    else {
      const { dotted, text } = labelFor(parts, labels);
      entry = { field: dotted, message: messageFor(error, text) };
    }
    if (seen.has(entry.message)) continue;
    seen.add(entry.message);
    out.push(entry);
  }
  return out;
}
