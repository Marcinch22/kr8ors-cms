// Polish wording helpers: plurals, dates, relative times. Pure, no DOM.

const MONTHS = [
  'stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca',
  'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia',
];

// Polish has three plural forms: 1 wpis, 2-4 wpisy, 5+ (and 12-14) wpisów.
export function plural(n, one, few, many) {
  const abs = Math.abs(n);
  if (abs === 1) return one;
  const tens = abs % 100;
  const units = abs % 10;
  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) return few;
  return many;
}

export function countLabel(n, one, few, many) {
  return `${n} ${plural(n, one, few, many)}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// "2026-05-20" (date only, no time zone shift) or an ISO timestamp.
function toParts(value) {
  const text = String(value ?? '');
  const dateOnly = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return { y: +dateOnly[1], m: +dateOnly[2], d: +dateOnly[3], time: null };
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return {
    y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate(),
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export function formatDate(value) {
  const p = toParts(value);
  return p ? `${p.d} ${MONTHS[p.m - 1]} ${p.y}` : '';
}

export function formatDateTime(value) {
  const p = toParts(value);
  if (!p) return '';
  const date = `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
  return p.time ? `${date}, ${p.time}` : date;
}

export function relativeTime(value, now = Date.now()) {
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return 'przed chwilą';
  if (minutes < 60) return `${minutes} min temu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} godz. temu`;
  const days = Math.floor(hours / 24);
  return `${countLabel(days, 'dzień', 'dni', 'dni')} temu`;
}
