// Immutable get/set by path (array of keys and indexes), and path keys for error maps.

export function getIn(value, path) {
  let current = value;
  for (const key of path) {
    if (current === null || current === undefined) return undefined;
    current = current[key];
  }
  return current;
}

export function setIn(value, path, next) {
  if (path.length === 0) return next;
  const [key, ...rest] = path;
  const isIndex = typeof key === 'number';
  const base = value ?? (isIndex ? [] : {});
  const copy = Array.isArray(base) ? [...base] : { ...base };
  copy[key] = setIn(base[key], rest, next);
  return copy;
}

export function pathKey(path) {
  return path.join('.');
}

// Safe for element ids: "sections.1.heading" -> "f-sections-1-heading".
export function pathId(path, prefix = 'f') {
  return `${prefix}-${path.join('-').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

// True when key equals prefix or lies inside it ("sections.1.heading" is inside "sections.1").
export function isUnder(key, prefix) {
  return key === prefix || key.startsWith(`${prefix}.`);
}
