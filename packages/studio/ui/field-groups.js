// Lists (of single values or of small objects) and objects.

import { html } from './html.js';
import { emptyItem } from '../lib/fields.js';
import { canAdd, canRemove, insertAt, moveItem, removeAt } from '../lib/tiles.js';
import { FieldEditor, FieldList, fieldMeta } from './fields.js';
import { Icon } from './icons.js';

function ItemTools({ index, count, removable, label, onMove, onRemove }) {
  return html`<div class="st-item-tools">
    <button type="button" class="st-icon-btn" disabled=${index === 0} onClick=${() => onMove(index, index - 1)}
      aria-label=${`Przesuń wyżej: ${label}`} title="Przesuń wyżej"><${Icon} name="up" size=${20} /></button>
    <button type="button" class="st-icon-btn" disabled=${index === count - 1} onClick=${() => onMove(index, index + 1)}
      aria-label=${`Przesuń niżej: ${label}`} title="Przesuń niżej"><${Icon} name="down" size=${20} /></button>
    <button type="button" class="st-icon-btn st-icon-danger" disabled=${!removable} onClick=${() => onRemove(index)}
      aria-label=${`Usuń: ${label}`} title="Usuń"><${Icon} name="trash" size=${20} /></button>
  </div>`;
}

function itemLabel(field, item, index) {
  if (field.fields) {
    const first = field.fields.find((f) => f.widget === 'string');
    const text = first && typeof item?.[first.name] === 'string' ? item[first.name].trim() : '';
    return text || `Pozycja ${index + 1}`;
  }
  return `Pozycja ${index + 1}`;
}

export function ListField({ ctx, field, path, value }) {
  const items = Array.isArray(value) ? value : [];
  const meta = fieldMeta(ctx, field, path);
  const move = (from, to) => ctx.set(path, moveItem(items, from, to));
  const remove = (index) => ctx.set(path, removeAt(items, index).items);
  const add = () => ctx.set(path, insertAt(items, emptyItem(field)).items);
  const removable = canRemove(field, items);
  return html`<fieldset class=${`st-field st-group${meta.error ? ' st-field-invalid' : ''}`}>
    <legend class="st-label">${field.label}${field.required && html`<span class="st-req" aria-hidden="true"> *</span>`}</legend>
    ${field.hint && html`<p class="st-hint">${field.hint}</p>`}
    <ol class="st-items">
      ${items.map((item, index) => {
        const label = itemLabel(field, item, index);
        const itemPath = [...path, index];
        const tools = html`<${ItemTools} index=${index} count=${items.length} removable=${removable}
          label=${label} onMove=${move} onRemove=${remove} />`;
        if (!field.fields) {
          return html`<li class="st-item st-item-inline" key=${index}>
            <div class="st-item-grow"><${FieldEditor} ctx=${ctx} field=${{ ...field.field, label, name: String(index) }}
              path=${itemPath} value=${item} /></div>
            ${tools}
          </li>`;
        }
        return html`<li class="st-item" key=${index}>
          <div class="st-item-head"><span class="st-item-title">${label}</span>${tools}</div>
          <${FieldList} ctx=${ctx} fields=${field.fields} path=${itemPath} value=${item} />
        </li>`;
      })}
    </ol>
    ${meta.error && html`<p class="st-field-error" id=${`${meta.id}-err`}>${meta.error}</p>`}
    <button type="button" class="st-btn st-btn-quiet" disabled=${!canAdd(field, items)} onClick=${add}>
      <${Icon} name="plus" size=${20} /> Dodaj pozycję
    </button>
  </fieldset>`;
}

export function ObjectField({ ctx, field, path, value }) {
  return html`<fieldset class="st-field st-group">
    <legend class="st-label">${field.label}</legend>
    ${field.hint && html`<p class="st-hint">${field.hint}</p>`}
    <${FieldList} ctx=${ctx} fields=${field.fields ?? []} path=${path} value=${value} />
  </fieldset>`;
}
