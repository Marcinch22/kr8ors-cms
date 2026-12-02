// Preview of the address a new entry will get. The gateway makes the real id with the same rule.

const POLISH = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,80}$/;

export function slugify(text) {
  const lower = String(text ?? '').toLowerCase();
  const mapped = [...lower].map((c) => POLISH[c] ?? c).join('');
  const ascii = mapped.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 81)
    .replace(/-+$/, '');
}

export function isValidId(id) {
  return ID_PATTERN.test(String(id ?? ''));
}
