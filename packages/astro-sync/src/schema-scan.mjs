// A small reader for the zod code in src/content.config.ts. It cannot run the file (it imports
// `astro:content`), so it walks the source text: brackets, strings, comments and regex literals are
// skipped correctly, and local `const x = z.object(...)` names are followed. Its one job is to find
// which fields are image() fields, as dotted paths without indexes (`sections.image`).

const OPEN = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '']);

function prevChar(text, i) {
  let j = i - 1;
  while (j >= 0 && /\s/.test(text[j])) j -= 1;
  return j < 0 ? '' : text[j];
}

function skipRegex(text, i) {
  let inClass = false;
  for (let j = i + 1; j < text.length; j += 1) {
    if (text[j] === '\\') j += 1;
    else if (text[j] === '[') inClass = true;
    else if (text[j] === ']') inClass = false;
    else if (text[j] === '/' && !inClass) return j + 1;
    else if (text[j] === '\n') return -1;
  }
  return -1;
}

/** Index just past a string, comment or regex literal starting at `i`, or -1 when none starts there. */
export function skipLiteral(text, i) {
  const c = text[i];
  if (c === '"' || c === "'" || c === '`') {
    for (let j = i + 1; j < text.length; j += 1) {
      if (text[j] === '\\') j += 1;
      else if (text[j] === c) return j + 1;
    }
    return text.length;
  }
  if (c !== '/') return -1;
  if (text[i + 1] === '/') {
    const end = text.indexOf('\n', i);
    return end < 0 ? text.length : end;
  }
  if (text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    return end < 0 ? text.length : end + 2;
  }
  return REGEX_BEFORE.has(prevChar(text, i)) ? skipRegex(text, i) : -1;
}

/** Index of the bracket that closes the one at `open`, or -1. */
export function matchClose(text, open) {
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    const skipped = skipLiteral(text, i);
    if (skipped > i) { i = skipped - 1; continue; }
    if (OPEN[text[i]]) stack.push(OPEN[text[i]]);
    else if (CLOSE.has(text[i])) {
      if (stack.pop() !== text[i]) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** Split text at depth-0 occurrences of `sep` (commas in an object or array literal). */
export function splitTopLevel(text, sep = ',') {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const skipped = skipLiteral(text, i);
    if (skipped > i) { i = skipped - 1; continue; }
    if (OPEN[text[i]]) depth += 1;
    else if (CLOSE.has(text[i])) depth -= 1;
    else if (depth === 0 && text[i] === sep) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** The expression that starts at `start` and ends at a depth-0 `;`, `,` or closing bracket. */
export function readExpression(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const skipped = skipLiteral(text, i);
    if (skipped > i) { i = skipped - 1; continue; }
    const c = text[i];
    if (OPEN[c]) depth += 1;
    else if (CLOSE.has(c)) { if (depth === 0) return text.slice(start, i).trim(); depth -= 1; }
    else if (depth === 0 && (c === ';' || c === ',')) return text.slice(start, i).trim();
    else if (depth === 0 && c === '\n' && /[\w)\]}'"`]$/.test(text.slice(start, i).trimEnd())
      && !/^\s*[.?]/.test(text.slice(i + 1))) return text.slice(start, i).trim();
  }
  return text.slice(start).trim();
}

/** Text inside the brackets of a call or literal whose opening bracket is the first one at or after `from`. */
function insideFirst(text, bracket, from = 0) {
  const open = text.indexOf(bracket, from);
  const close = open < 0 ? -1 : matchClose(text, open);
  return close < 0 ? '' : text.slice(open + 1, close);
}

/** `{ a: x, 'b-c': y }` body to [[name, expression]]; spreads are skipped. */
export function objectProps(body) {
  return splitTopLevel(body)
    .map((part) => part.match(/^(['"]?)([\w$-]+)\1\s*:\s*([\s\S]*)$/))
    .filter(Boolean)
    .map((m) => [m[2], m[3]]);
}

/** Resolve `const name = <expr>` in the given scope texts (innermost first). */
function resolveName(name, scopes) {
  for (const scope of scopes) {
    const m = new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*`).exec(scope);
    if (m) return readExpression(scope, m.index + m[0].length);
  }
  return undefined;
}

/** For an arrow function `(...) => expr` or `(...) => { ...; return expr; }`: the returned expression and its body. */
export function arrowResult(expr) {
  const arrow = /^(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>\s*/.exec(expr) ?? /^\(\s*\{[^}]*\}\s*\)\s*=>\s*/.exec(expr);
  if (!arrow) return { expr, body: '' };
  const rest = expr.slice(arrow[0].length);
  if (!rest.startsWith('{')) return { expr: rest, body: '' };
  const body = insideFirst(rest, '{');
  const ret = /\breturn\s+/.exec(body);
  return { expr: ret ? readExpression(body, ret.index + ret[0].length) : '', body };
}

/**
 * Dotted paths of every image() field inside a zod expression.
 * @param {string} expr Zod expression text.
 * @param {string[]} scopes Texts to look up local names in, innermost first.
 * @param {string} [prefix] Dotted path of the expression.
 * @param {Set<string>} [seen] Names already followed (stops cycles).
 * @returns {string[]}
 */
export function imagePaths(expr, scopes, prefix = '', seen = new Set()) {
  const text = expr.trim();
  if (/^image\s*\(/.test(text)) return prefix ? [prefix] : [];
  const call = /^z\s*\.\s*(\w+)\s*\(/.exec(text);
  if (call) {
    const args = insideFirst(text, '(');
    if (call[1] === 'object') {
      return objectProps(insideFirst(args, '{')).flatMap(([name, value]) =>
        imagePaths(value, scopes, prefix ? `${prefix}.${name}` : name, seen));
    }
    if (call[1] === 'union' || call[1] === 'discriminatedUnion') {
      return splitTopLevel(insideFirst(args, '[')).flatMap((member) => imagePaths(member, scopes, prefix, seen));
    }
    const first = splitTopLevel(args)[0];
    return first ? imagePaths(first, scopes, prefix, seen) : [];
  }
  const name = /^([A-Za-z_$][\w$]*)\b(?!\s*\()/.exec(text)?.[1];
  if (!name || name === 'z' || seen.has(name)) return [];
  const resolved = resolveName(name, scopes);
  return resolved ? imagePaths(resolved, scopes, prefix, new Set([...seen, name])) : [];
}
