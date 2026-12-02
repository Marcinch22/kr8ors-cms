// Client-side validation against studio.json fields. Mirrors the gateway guard closely enough
// that "Opublikuj" stays blocked on input the server would refuse. Returns {pathKey: message}.

import { countLabel } from './format.js';
import { tileType } from './fields.js';
import { pathKey } from './paths.js';

const q = (label) => `„${label}”`;
const chars = (n) => countLabel(n, 'znak', 'znaki', 'znaków');

function isEmpty(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function requiredMessage(field) {
  if (field.widget === 'image') return `Wybierz zdjęcie: ${q(field.label)}.`;
  if (field.widget === 'select' || field.widget === 'date') return `Wybierz: ${q(field.label)}.`;
  return `Uzupełnij pole ${q(field.label)}.`;
}

function checkPattern(field, text) {
  const [source, message] = field.pattern ?? [];
  if (!source) return null;
  try {
    return new RegExp(source).test(text) ? null : message || `${q(field.label)} ma zły format.`;
  } catch {
    return null;
  }
}

function checkString(field, value) {
  if (typeof value !== 'string') return `${q(field.label)} musi być tekstem.`;
  const length = [...value].length;
  if (field.minlength && length < field.minlength) {
    return `${q(field.label)} musi mieć co najmniej ${chars(field.minlength)}.`;
  }
  if (field.maxlength && length > field.maxlength) {
    return `${q(field.label)} może mieć najwyżej ${chars(field.maxlength)}.`;
  }
  return checkPattern(field, value);
}

function checkNumber(field, value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return `${q(field.label)} musi być liczbą.`;
  if (field.int && !Number.isInteger(value)) return `${q(field.label)} musi być liczbą całkowitą.`;
  if (field.min !== undefined && value < field.min) return `${q(field.label)} musi być co najmniej ${field.min}.`;
  if (field.max !== undefined && value > field.max) return `${q(field.label)} może być najwyżej ${field.max}.`;
  return null;
}

function checkSelect(field, value) {
  const options = field.options ?? [];
  const values = field.multiple ? value : [value];
  if (!Array.isArray(values)) return `Wybierz: ${q(field.label)}.`;
  return values.every((v) => options.includes(v)) ? null : `Wybierz jedną z opcji: ${q(field.label)}.`;
}

function checkCount(field, items, one, few, many) {
  const count = Array.isArray(items) ? items.length : 0;
  if (field.min !== undefined && count < field.min) {
    return `${q(field.label)}: dodaj co najmniej ${countLabel(field.min, one, few, many)}.`;
  }
  if (field.max !== undefined && count > field.max) {
    return `${q(field.label)}: najwyżej ${countLabel(field.max, one, few, many)}.`;
  }
  return null;
}

function checkScalar(field, value) {
  switch (field.widget) {
    case 'string':
    case 'text':
    case 'markdown':
      return checkString(field, value);
    case 'number':
      return checkNumber(field, value);
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? null : `Wpisz datę: ${q(field.label)}.`;
    case 'select':
      return checkSelect(field, value);
    case 'boolean':
      return typeof value === 'boolean' ? null : `Zaznacz lub odznacz: ${q(field.label)}.`;
    default:
      return null;
  }
}

function add(errors, path, message) {
  const key = pathKey(path);
  if (message && !errors[key]) errors[key] = message;
}

function walkList(field, value, path, errors) {
  add(errors, path, checkCount(field, value, 'pozycję', 'pozycje', 'pozycji'));
  (Array.isArray(value) ? value : []).forEach((item, i) => {
    if (field.fields) walkFields(field.fields, item, [...path, i], errors);
    else if (field.field) walkField({ ...field.field, label: field.label }, item, [...path, i], errors);
  });
}

function walkTiles(field, value, path, errors) {
  add(errors, path, checkCount(field, value, 'kafelek', 'kafelki', 'kafelków'));
  (Array.isArray(value) ? value : []).forEach((tile, i) => {
    const def = tileType(field, tile?.type);
    if (!def) add(errors, [...path, i], `Kafelek ${i + 1}: tego rodzaju kafelka nie można użyć.`);
    else walkFields(def.fields ?? [], tile, [...path, i], errors);
  });
}

const TEXT_WIDGETS = ['string', 'text', 'markdown'];

export function walkField(field, value, path, errors) {
  if (field.widget === 'boolean' && (value === undefined || value === null)) return;
  // Like the Astro schema: a required text may be empty unless it has a minimum length.
  if (TEXT_WIDGETS.includes(field.widget) && typeof value === 'string' && value.trim() === '') {
    if (field.minlength) add(errors, path, requiredMessage(field));
    return;
  }
  if (isEmpty(value) && field.widget !== 'list' && field.widget !== 'tiles') {
    if (field.required) add(errors, path, requiredMessage(field));
    return;
  }
  if (field.widget === 'list') return walkList(field, value, path, errors);
  if (field.widget === 'tiles') return walkTiles(field, value, path, errors);
  if (field.widget === 'object') return walkFields(field.fields ?? [], value, path, errors);
  add(errors, path, checkScalar(field, value));
}

export function walkFields(fields, data, path, errors) {
  for (const field of fields) walkField(field, data?.[field.name], [...path, field.name], errors);
}

// fields: the collection's fields; the markdown body is validated under the key "body".
export function validateEntry(fields, data, body) {
  const errors = {};
  for (const field of fields) {
    const value = field.widget === 'markdown' ? body : data?.[field.name];
    walkField(field, value, [field.name], errors);
  }
  return errors;
}

export function errorCount(errors) {
  return Object.keys(errors).length;
}
