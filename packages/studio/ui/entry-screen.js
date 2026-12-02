// Edit screen of one entry (or a new one). Pages with tiles get the page editor; other
// collections get a simple form. The publish bar sits at the bottom.

import { html } from './html.js';
import { bodyField, dataFields, entryTitle, tilesField } from '../lib/fields.js';
import { href } from '../lib/routes.js';
import { slugify } from '../lib/slug.js';
import { isUnder } from '../lib/paths.js';
import { FieldEditor, FieldList } from './fields.js';
import { PublishBar } from './publish-bar.js';
import { useEntry } from './use-entry.js';
import { askConfirm, showToast } from './notices.js';
import { setDirty } from './leave-guard.js';
import { Icon } from './icons.js';
import { ErrorCard, Loading } from './common.js';

function SlugPreview({ collection, data }) {
  const slug = slugify(entryTitle(collection, data));
  return html`<p class="st-hint st-slug">Adres wpisu: <strong>${slug || '(pojawi się po wpisaniu tytułu)'}</strong></p>`;
}

function PageLayout({ ctx, collection, current, isNew }) {
  const tf = tilesField(collection);
  const settings = dataFields(collection).filter((f) => f !== tf);
  const settingsOpen = isNew || settings.some((f) => Object.keys(ctx.errors).some((k) => isUnder(k, f.name) && ctx.visible(k)));
  return html`
    <details class="st-card st-settings" open=${settingsOpen}>
      <summary class="st-settings-summary">Ustawienia strony <span class="st-hint">tytuł i opis widoczne w Google</span></summary>
      <${FieldList} ctx=${ctx} fields=${settings} path=${[]} value=${current.data} />
    </details>
    <${FieldEditor} ctx=${ctx} field=${tf} path=${[tf.name]} value=${current.data?.[tf.name]} />`;
}

function FormLayout({ ctx, collection, current }) {
  const value = bodyField(collection) ? { ...current.data, body: current.body } : current.data;
  return html`<div class="st-card st-form">
    <${FieldList} ctx=${ctx} fields=${collection.fields ?? []} path=${[]} value=${value} />
  </div>`;
}

async function deleteEntry(api, collection, id, sha, title) {
  const ok = await askConfirm({
    title: `Usunąć „${title}”?`,
    text: 'Wpis zniknie ze strony. Starsze wersje zostaną w historii zmian.',
    ok: 'Usuń wpis', danger: true,
  });
  if (!ok) return;
  const result = await api.remove(collection.name, id, sha);
  if (!result.ok) return showToast(result.message);
  setDirty(false);
  showToast('Usunięto wpis.');
  location.hash = href({ name: 'list', collection: collection.name });
}

export function EntryScreen({ api, collection, routeId, onCreated }) {
  const { ctx, state, actions } = useEntry({ api, collection, routeId, onCreated });
  if (state.load.state === 'loading' || !state.current) return html`<${Loading} />`;
  if (state.load.state === 'error') return html`<${ErrorCard} message=${state.load.message} />`;
  const title = entryTitle(collection, state.current.data) || (state.isNew ? 'Nowy wpis' : 'Bez tytułu');
  const errorCount = Object.keys(state.errors).length;
  const isPage = !!tilesField(collection);
  const reload = () => { setDirty(false); location.reload(); };
  return html`<div class=${`st-screen st-entry${isPage ? ' st-entry-page' : ''}`}>
    <header class="st-screen-head">
      <p class="st-eyebrow">${collection.label}</p>
      <h1 class="st-title" tabindex="-1" id="st-screen-title">${title}</h1>
      ${state.isNew && html`<${SlugPreview} collection=${collection} data=${state.current.data} />`}
      ${!state.isNew && html`<nav class="st-entry-links" aria-label="Więcej">
        <a class="st-link" href=${href({ name: 'history', collection: collection.name, id: routeId })}>
          <${Icon} name="history" size=${18} /> Historia zmian</a>
        <button type="button" class="st-link-btn st-danger-text"
          onClick=${() => deleteEntry(api, collection, routeId, state.sha, title)}>
          <${Icon} name="trash" size=${18} /> Usuń wpis</button>
      </nav>`}
    </header>
    ${isPage
      ? html`<${PageLayout} ctx=${ctx} collection=${collection} current=${state.current} isNew=${state.isNew} />`
      : html`<${FormLayout} ctx=${ctx} collection=${collection} current=${state.current} />`}
    <${PublishBar} state=${state} errorCount=${errorCount} onPublish=${actions.publish}
      onShowErrors=${actions.showAllErrors} onReload=${reload} />
  </div>`;
}
