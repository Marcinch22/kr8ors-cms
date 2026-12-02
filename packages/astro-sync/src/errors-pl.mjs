const TYPE_NAMES = { string: 'tekst', number: 'liczba', integer: 'liczba całkowita', boolean: 'tak/nie', array: 'lista', object: 'grupa pól' };
const SLUG_PATTERN = '^[a-z0-9-]+$';

/** Turn an ajv instancePath (/faq/0/q) into a dotted field path without indexes (faq.q). */
function fieldOf(error) {
  const base = error.instancePath.split('/').filter(Boolean);
  if (error.keyword === 'required') base.push(error.params.missingProperty);
  if (error.keyword === 'additionalProperties') base.push(error.params.additionalProperty);
  return base;
}

function labelFor(parts, labels = {}) {
  const dotted = parts.filter((p) => !/^\d+$/.test(p)).join('.');
  const position = parts.find((p) => /^\d+$/.test(p));
  const label = labels[dotted] ?? dotted;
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
 * Map ajv errors to Polish messages for non-technical editors. Errors from inside anyOf branches
 * are noise for a person (one per branch), so only the anyOf summary is kept.
 * @param {import('ajv').ErrorObject[]} errors
 * @param {Record<string, string>} [labels] Field path to Polish label.
 * @returns {{ field: string, message: string }[]}
 */
export function polishErrors(errors = [], labels = {}) {
  const anyOfPaths = new Set(errors.filter((e) => e.keyword === 'anyOf').map((e) => e.instancePath));
  const seen = new Set();
  const out = [];
  for (const error of errors) {
    if (error.keyword !== 'anyOf' && anyOfPaths.has(error.instancePath)) continue;
    const { dotted, text } = labelFor(fieldOf(error), labels);
    const message = messageFor(error, text);
    if (seen.has(message)) continue;
    seen.add(message);
    out.push({ field: dotted, message });
  }
  return out;
}
