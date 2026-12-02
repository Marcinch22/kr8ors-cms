// Text editor for the body of a post: a plain text area with four buttons (bold, heading,
// list, link). What the editor types is what gets saved; nothing else to learn.

import { useRef } from '../vendor/hooks.js';
import { html } from './html.js';
import { fieldMeta, FieldShell } from './fields.js';
import { applyFormat } from '../lib/markdown-edit.js';

const TOOLS = [
  { kind: 'bold', label: 'Pogrubienie', text: 'B' },
  { kind: 'heading', label: 'Nagłówek', text: 'H' },
  { kind: 'list', label: 'Lista', text: '•' },
  { kind: 'link', label: 'Link', text: 'Link' },
];

export function MarkdownField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  const area = useRef(null);
  const format = (kind) => {
    const node = area.current;
    if (!node) return;
    const next = applyFormat(node.value, node.selectionStart, node.selectionEnd, kind);
    ctx.set(path, next.text);
    // Restore the selection after Preact writes the new value.
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(next.start, next.end);
    });
  };
  return html`<${FieldShell} field=${field} meta=${meta}>
    <div class="st-md-toolbar" role="toolbar" aria-label="Formatowanie tekstu" aria-controls=${meta.id}>
      ${TOOLS.map((t) => html`<button type="button" key=${t.kind} class=${`st-md-btn st-md-${t.kind}`}
        aria-label=${t.label} title=${t.label} onClick=${() => format(t.kind)}>${t.text}</button>`)}
    </div>
    <textarea ref=${area} class="st-input st-textarea st-md-area" rows="12" id=${meta.id} name=${meta.key}
      aria-describedby=${meta.describedBy} aria-invalid=${meta.error ? 'true' : undefined}
      value=${value ?? ''} onInput=${(e) => ctx.set(path, e.currentTarget.value)}
      onBlur=${() => ctx.touch(meta.key)} />
    <p class="st-hint">**pogrubienie**, ## nagłówek, - lista, [tekst](adres) dla linku.</p>
  <//>`;
}
