import { COLLECTION_ICONS, OPTION_LABELS, TILE_ICONS } from './labels-pl.mjs';

// cms/studio.json is what Studio renders its forms from (docs/03-studio-contract.md section 1).
// It is built from the Sveltia field tree, so both editors always describe the same fields.

const COPY_KEYS = {
  string: ['minlength', 'maxlength', 'pattern'],
  text: ['minlength', 'maxlength', 'pattern'],
  list: ['min', 'max'],
};

function selectKeys(field) {
  const out = { options: field.options };
  const labelled = field.options.filter((o) => OPTION_LABELS[o]);
  if (labelled.length) out.optionLabels = Object.fromEntries(labelled.map((o) => [o, OPTION_LABELS[o]]));
  if (field.multiple) out.multiple = true;
  return out;
}

function tilesKeys(field) {
  const types = field.types.map((t) => ({
    type: t.name,
    label: t.label,
    icon: TILE_ICONS.has(t.name) ? t.name : 'tile',
    fields: t.fields.map(studioField),
  }));
  const out = { widget: 'tiles', types };
  if (field.min !== undefined) out.min = field.min;
  if (field.max !== undefined) out.max = field.max;
  return out;
}

/** Widget name and widget-specific keys of one Sveltia field. */
function widgetKeys(field) {
  switch (field.widget) {
    case 'datetime': return { widget: 'date' };
    case 'number': {
      const out = { widget: 'number', int: field.value_type === 'int' };
      if (field.min !== undefined) out.min = field.min;
      if (field.max !== undefined) out.max = field.max;
      return out;
    }
    case 'select': return { widget: 'select', ...selectKeys(field) };
    case 'object': return { widget: 'object', fields: field.fields.map(studioField) };
    case 'list': {
      if (field.types) return tilesKeys(field);
      const out = { widget: 'list' };
      if (field.fields) out.fields = field.fields.map(studioField);
      else out.field = studioField(field.field);
      for (const key of COPY_KEYS.list) if (field[key] !== undefined) out[key] = field[key];
      return out;
    }
    default: {
      const out = { widget: field.widget };
      for (const key of COPY_KEYS[field.widget] ?? []) if (field[key] !== undefined) out[key] = field[key];
      return out;
    }
  }
}

/**
 * Turn one Sveltia field into a Studio field: `required` always present, Studio widget names.
 * @param {object} field Sveltia field from fields.mjs.
 * @returns {object}
 */
export function studioField(field) {
  const out = { name: field.name, label: field.label };
  if (field.hint) out.hint = field.hint;
  out.required = field.required !== false;
  Object.assign(out, widgetKeys(field));
  if (field.default !== undefined) out.default = field.default;
  return out;
}

/**
 * Studio collection entry for one built Sveltia collection.
 * @param {object} collection Sveltia collection from generate.mjs.
 * @param {object} overrides Parsed cms/overrides.json.
 */
export function studioCollection(collection, overrides) {
  return {
    name: collection.name,
    label: collection.label,
    icon: overrides.collections[collection.name]?.icon ?? COLLECTION_ICONS[collection.name] ?? 'list',
    folder: collection.folder,
    extension: collection.extension,
    format: collection.format,
    ...(collection.identifier_field && { identifier: collection.identifier_field }),
    fields: collection.fields.map(studioField),
  };
}
