// Photo field: current photo, then pick one from the site's photos or add a new one
// (file chooser or drag and drop). A new photo is sent at once; the entry changes only on "Opublikuj".

import { useEffect, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { fieldMeta, FieldShell } from './fields.js';
import { rememberLocal, useMediaUrl } from './media.js';
import { Icon } from './icons.js';
import { ACCEPT, fileNameOf, imageFileProblem, stripDataUrl } from '../lib/upload.js';

export function Thumb({ path, className = 'st-thumb', alt = '' }) {
  const { url, state } = useMediaUrl(path);
  if (url) return html`<img class=${className} src=${url} alt=${alt} />`;
  return html`<span class=${`${className} st-thumb-empty`} aria-hidden="true">
    ${state === 'loading' ? '' : html`<${Icon} name="photo" />`}</span>`;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(stripDataUrl(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function uploadFile(api, file, onDone, setState) {
  const problem = imageFileProblem(file);
  if (problem) return setState({ busy: false, error: problem });
  setState({ busy: true, error: '' });
  const base64 = await readBase64(file).catch(() => null);
  if (base64 === null) return setState({ busy: false, error: 'Nie udało się odczytać pliku.' });
  const result = await api.upload(file.name, base64);
  if (!result.ok || !result.data?.path) return setState({ busy: false, error: result.message });
  rememberLocal(result.data.path, file);
  setState({ busy: false, error: '' });
  onDone(result.data.path);
}

function DropZone({ id, api, onDone }) {
  const [state, setState] = useState({ busy: false, error: '' });
  const [over, setOver] = useState(false);
  const take = (file) => file && uploadFile(api, file, onDone, setState);
  return html`<div class=${`st-drop${over ? ' st-drop-over' : ''}`}
      onDragOver=${(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave=${() => setOver(false)}
      onDrop=${(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer?.files?.[0]); }}>
    <input class="st-visually-hidden" type="file" id=${id} accept=${ACCEPT} disabled=${state.busy}
      onChange=${(e) => { take(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
    <label for=${id} class="st-btn st-btn-quiet">Wybierz z komputera</label>
    <p class="st-hint">albo przeciągnij zdjęcie tutaj (PNG, JPG, WEBP, AVIF, do 10 MB)</p>
    <p class="st-status" role="status" aria-live="polite">${state.busy ? 'Wysyłam zdjęcie…' : ''}</p>
    ${state.error && html`<p class="st-field-error" role="alert">${state.error}</p>`}
  </div>`;
}

function MediaPicker({ id, api, current, onPick, onClose }) {
  const [list, setList] = useState({ state: 'loading', images: [], message: '' });
  useEffect(() => {
    api.mediaList().then((r) => setList(r.ok
      ? { state: 'ok', images: r.data?.images ?? [], message: '' }
      : { state: 'error', images: [], message: r.message }));
  }, [api]);
  return html`<div class="st-picker" role="group" aria-label="Wybierz zdjęcie">
    <${DropZone} id=${`${id}-file`} api=${api} onDone=${onPick} />
    ${list.state === 'loading' && html`<p class="st-hint">Wczytuję zdjęcia…</p>`}
    ${list.state === 'error' && html`<p class="st-field-error">${list.message}</p>`}
    ${list.images.length > 0 && html`<p class="st-label">Zdjęcia na stronie</p>`}
    <ul class="st-picker-grid">
      ${list.images.map((img) => html`<li key=${img.path}>
        <button type="button" class=${`st-picker-item${img.path === current ? ' st-picker-current' : ''}`}
          aria-pressed=${img.path === current ? 'true' : 'false'} onClick=${() => onPick(img.path)}>
          <${Thumb} path=${img.path} className="st-picker-img" />
          <span class="st-picker-name">${img.name ?? fileNameOf(img.path)}</span>
        </button></li>`)}
    </ul>
    <button type="button" class="st-btn st-btn-quiet" onClick=${onClose}>Zamknij</button>
  </div>`;
}

export function ImageField({ ctx, field, path, value }) {
  const meta = fieldMeta(ctx, field, path);
  const [open, setOpen] = useState(false);
  const pick = (next) => {
    ctx.set(path, next);
    ctx.touch(meta.key);
    setOpen(false);
  };
  return html`<${FieldShell} field=${field} meta=${meta} as="fieldset">
    <div class="st-image">
      <${Thumb} path=${value} className="st-image-preview" alt=${value ? `Wybrane zdjęcie: ${fileNameOf(value)}` : ''} />
      <div class="st-image-actions">
        <button type="button" class="st-btn st-btn-quiet" id=${meta.id} aria-expanded=${open ? 'true' : 'false'}
          aria-describedby=${meta.describedBy} onClick=${() => setOpen(!open)}>
          ${value ? 'Zmień zdjęcie' : 'Dodaj zdjęcie'}
        </button>
        ${value && !field.required && html`<button type="button" class="st-link-btn" onClick=${() => pick('')}>Usuń zdjęcie</button>`}
      </div>
    </div>
    ${open && html`<${MediaPicker} id=${meta.id} api=${ctx.api} current=${value} onPick=${pick} onClose=${() => setOpen(false)} />`}
  <//>`;
}
