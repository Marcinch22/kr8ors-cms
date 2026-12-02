// Form widgets for studio.json fields. Every widget gets the same `ctx`:
// {errors, visible(key), touch(key), set(path, value)} from the entry screen.

import { html } from './html.js';
import { pathId, pathKey } from '../lib/paths.js';
import { ImageField } from './image-field.js';
import { MarkdownField } from './markdown-field.js';
import { ListField, ObjectField } from './field-groups.js';
import { TilesEditor } from './tiles-editor.js';

export function fieldMeta(ctx, field, path) {
  const id = pathId(path);
  const key = pathKey(path);
  const error = ctx.visible(key) ? ctx.errors[key] : '';
  const describedBy = [field.hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  return { id, key, error, describedBy };
}

export function FieldShell({ field, meta, counter, children, as = 'div' }) {
  const label = html`${field.label}${field.required && html`<span class="st-req" aria-hidden="true"> *</span>`}`;
  const head = as === 'fieldset'
    ? html`<legend class="st-label">${label}</legend>`
    : html`<label class="st-label" for=${meta.id}>${label}</label>`;
  const Tag = as;
  return html`<${Tag} class=${`st-field${meta.error ? ' st-field-invalid' : ''}`}>
    <div class="st-label-row">${head}${counter}</div>
    ${field.hint && html`<p class="st-hint" id=${`${meta.id}-hint`}>${field.hint}</p>`}
    ${children}
    ${meta.error && html`<p class="st-field-error" id=${`${meta.id}-err`}>${meta.error}</p>`}
  </${Tag}>`;
}

function Counter({ value, max }) {
  if (!max) return null;
  const length = [...String(value ?? '')].length;
  return html`<span class=${`st-counter${length > max ? ' st-counter-over' : ''}`} aria-hidden="true">${length}/${max}</span>`;
}

function inputProps(ctx, field, path, meta) {
  return {
    id: meta.id,
    name: meta.key,
    'aria-invalid': meta.error ? 'true' : undefined,
    'aria-describedby': meta.describedBy,
    'aria-required': field.required ? 'true' : undefined,
    onBlur: () => ctx.touch(meta.key),
  };
}

function TextField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  const props = inputProps(ctx, field, path, meta);
  const onInput = (e) => ctx.set(path, e.currentTarget.value);
  const multiline = field.widget === 'text' || (field.maxlength ?? 0) > 200;
  const input = multiline
    ? html`<textarea class="st-input st-textarea" rows="4" ...${props} value=${value ?? ''} onInput=${onInput} />`
    : html`<input class="st-input" type="text" ...${props} value=${value ?? ''} onInput=${onInput} />`;
  return html`<${FieldShell} field=${field} meta=${meta}
    counter=${html`<${Counter} value=${value} max=${field.maxlength} />`}>${input}<//>`;
}

function NumberField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  const onInput = (e) => {
    const text = e.currentTarget.value.replace(',', '.');
    ctx.set(path, text === '' ? null : Number(text));
  };
  return html`<${FieldShell} field=${field} meta=${meta}>
    <input class="st-input st-input-short" type="number" inputmode=${field.int ? 'numeric' : 'decimal'}
      step=${field.int ? 1 : 'any'} min=${field.min} max=${field.max}
      ...${inputProps(ctx, field, path, meta)} value=${value ?? ''} onInput=${onInput} />
  <//>`;
}

function DateField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  return html`<${FieldShell} field=${field} meta=${meta}>
    <input class="st-input st-input-short" type="date" ...${inputProps(ctx, field, path, meta)}
      value=${value ?? ''} onInput=${(e) => ctx.set(path, e.currentTarget.value)} />
  <//>`;
}

function BooleanField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  return html`<div class="st-field">
    <label class="st-switch" for=${meta.id}>
      <input type="checkbox" role="switch" id=${meta.id} checked=${!!value}
        aria-describedby=${meta.describedBy} onChange=${(e) => ctx.set(path, e.currentTarget.checked)} />
      <span class="st-switch-track" aria-hidden="true"></span>
      <span class="st-switch-label">${field.label}</span>
    </label>
    ${field.hint && html`<p class="st-hint" id=${`${meta.id}-hint`}>${field.hint}</p>`}
  </div>`;
}

const optionLabel = (field, option) => field.optionLabels?.[option] ?? option;

function SelectField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  if (field.multiple) {
    const chosen = Array.isArray(value) ? value : [];
    const toggle = (option, on) =>
      ctx.set(path, on ? [...chosen, option] : chosen.filter((v) => v !== option));
    return html`<${FieldShell} field=${field} meta=${meta} as="fieldset">
      <div class="st-checks">${(field.options ?? []).map((option) => html`<label class="st-check" key=${option}>
        <input type="checkbox" checked=${chosen.includes(option)} onChange=${(e) => toggle(option, e.currentTarget.checked)} />
        <span>${optionLabel(field, option)}</span></label>`)}</div>
    <//>`;
  }
  return html`<${FieldShell} field=${field} meta=${meta}>
    <select class="st-input st-select" ...${inputProps(ctx, field, path, meta)} value=${value ?? ''}
      onChange=${(e) => ctx.set(path, e.currentTarget.value)}>
      ${(!field.required || !value) && html`<option value="">Wybierz…</option>`}
      ${(field.options ?? []).map((option) => html`<option key=${option} value=${option}>${optionLabel(field, option)}</option>`)}
    </select>
  <//>`;
}

const WIDGETS = {
  string: TextField,
  text: TextField,
  number: NumberField,
  date: DateField,
  boolean: BooleanField,
  select: SelectField,
  image: ImageField,
  markdown: MarkdownField,
  list: ListField,
  object: ObjectField,
  tiles: TilesEditor,
};

export function FieldEditor({ ctx, field, path, value }) {
  const Widget = WIDGETS[field.widget] ?? TextField;
  return html`<${Widget} ctx=${ctx} field=${field} path=${path} value=${value} />`;
}

export function FieldList({ ctx, fields, path, value }) {
  return html`${fields.map((field) => html`<${FieldEditor} key=${field.name} ctx=${ctx} field=${field}
    path=${[...path, field.name]} value=${value?.[field.name]} />`)}`;
}
