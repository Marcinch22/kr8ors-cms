// Empty values and defaults for studio.json fields (contract section 1).

export function emptyValue(field) {
  if (field.default !== undefined) return structuredClone(field.default);
  switch (field.widget) {
    case 'number':
      return null;
    case 'boolean':
      return false;
    case 'select':
      if (field.multiple) return [];
      // A required choice starts on the first option, so the form is never in an invalid state.
      return field.required && field.options?.length ? field.options[0] : '';
    case 'list':
    case 'tiles':
      return emptyList(field);
    case 'object':
      return emptyObject(field.fields ?? []);
    default:
      return '';
  }
}

function emptyList(field) {
  if (field.widget === 'tiles') return [];
  const count = field.min ?? 0;
  return Array.from({ length: count }, () => emptyItem(field));
}

export function emptyItem(listField) {
  if (listField.fields) return emptyObject(listField.fields);
  return listField.field ? emptyValue(listField.field) : '';
}

export function emptyObject(fields) {
  const value = {};
  for (const field of fields) value[field.name] = emptyValue(field);
  return value;
}

export function newTile(typeDef) {
  return { type: typeDef.type, ...emptyObject(typeDef.fields ?? []) };
}

// Data for a new entry: every field except the markdown body, which travels separately.
// `today` (YYYY-MM-DD) pre-fills top-level dates, so a new post is dated the day it is written.
export function newEntry(collection, { today = '' } = {}) {
  const fields = (collection.fields ?? []).filter((f) => f.widget !== 'markdown');
  const data = emptyObject(fields);
  for (const f of fields) if (f.widget === 'date' && !data[f.name]) data[f.name] = today;
  return { data, body: '' };
}

export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function bodyField(collection) {
  return (collection.fields ?? []).find((f) => f.widget === 'markdown') ?? null;
}

export function dataFields(collection) {
  return (collection.fields ?? []).filter((f) => f.widget !== 'markdown');
}

export function tilesField(collection) {
  return (collection.fields ?? []).find((f) => f.widget === 'tiles') ?? null;
}

export function tileType(field, type) {
  return (field.types ?? []).find((t) => t.type === type) ?? null;
}

export function entryTitle(collection, data) {
  const value = data?.[collection.identifier ?? 'title'];
  return typeof value === 'string' ? value.trim() : '';
}
