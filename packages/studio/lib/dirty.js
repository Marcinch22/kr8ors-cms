// Unsaved-change detection: compares the loaded version with the edited one.
// A missing key and an undefined value count as the same, as they do in JSON.

export function sameValue(a, b) {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) {
    return (a ?? null) === (b ?? null);
  }
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!sameValue(a[key], b[key])) return false;
  }
  return true;
}

export function isDirty(original, current) {
  if (!original || !current) return false;
  return !sameValue(original.data, current.data) || (original.body ?? '') !== (current.body ?? '');
}

// Top-level field names that differ, for the "Masz niezapisane zmiany" note.
export function changedFields(original, current) {
  const names = new Set([...Object.keys(original?.data ?? {}), ...Object.keys(current?.data ?? {})]);
  const changed = [...names].filter((n) => !sameValue(original?.data?.[n], current?.data?.[n]));
  if ((original?.body ?? '') !== (current?.body ?? '')) changed.push('body');
  return changed;
}
