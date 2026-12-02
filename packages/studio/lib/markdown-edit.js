// Toolbar actions of the text editor: bold, heading, list, link. Pure text transforms that
// return the new text and the selection to restore.

function lineBounds(text, start, end) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const next = text.indexOf('\n', end);
  return { from, to: next === -1 ? text.length : next };
}

function wrapBold(text, start, end) {
  const selected = text.slice(start, end) || 'pogrubiony tekst';
  const next = `${text.slice(0, start)}**${selected}**${text.slice(end)}`;
  return { text: next, start: start + 2, end: start + 2 + selected.length };
}

function toggleLinePrefix(text, start, end, prefix) {
  const { from, to } = lineBounds(text, start, end);
  const lines = text.slice(from, to).split('\n');
  const allHave = lines.every((l) => l.startsWith(prefix));
  const changed = lines.map((l) => (allHave ? l.slice(prefix.length) : prefix + l)).join('\n');
  const next = text.slice(0, from) + changed + text.slice(to);
  return { text: next, start: from, end: from + changed.length };
}

function insertLink(text, start, end) {
  const label = text.slice(start, end) || 'tekst linku';
  const url = 'https://';
  const inserted = `[${label}](${url})`;
  const next = text.slice(0, start) + inserted + text.slice(end);
  // Select the address part so the editor can type the link straight away.
  const urlStart = start + label.length + 3;
  return { text: next, start: urlStart, end: urlStart + url.length };
}

export function applyFormat(text, start, end, kind) {
  const value = String(text ?? '');
  const a = Math.max(0, Math.min(start, value.length));
  const b = Math.max(a, Math.min(end, value.length));
  switch (kind) {
    case 'bold':
      return wrapBold(value, a, b);
    case 'heading':
      return toggleLinePrefix(value, a, b, '## ');
    case 'list':
      return toggleLinePrefix(value, a, b, '- ');
    case 'link':
      return insertLink(value, a, b);
    default:
      return { text: value, start: a, end: b };
  }
}
