// Entries of one collection: title, date, small photo, and the one primary button "Dodaj wpis".

import { useEffect, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { href } from '../lib/routes.js';
import { formatDate } from '../lib/format.js';
import { Thumb } from './image-field.js';
import { Icon } from './icons.js';
import { ErrorCard, Loading } from './common.js';

function addLabel(collection) {
  if (collection.icon === 'page' || collection.icon === 'search') return 'Dodaj stronę';
  if (collection.icon === 'people') return 'Dodaj osobę';
  return 'Dodaj wpis';
}

export function EntryListScreen({ api, collection }) {
  const [list, setList] = useState({ state: 'loading', entries: [], message: '' });
  useEffect(() => {
    let alive = true;
    api.entries(collection.name).then((r) => {
      if (!alive) return;
      setList(r.ok ? { state: 'ok', entries: r.data?.entries ?? [], message: '' } : { state: 'error', entries: [], message: r.message });
    });
    return () => { alive = false; };
  }, [collection.name]);
  if (list.state === 'loading') return html`<${Loading} />`;
  if (list.state === 'error') return html`<${ErrorCard} message=${list.message} />`;
  return html`<div class="st-screen st-list">
    <header class="st-screen-head st-list-head">
      <h1 class="st-title" tabindex="-1" id="st-screen-title">${collection.label}</h1>
      <a class="st-btn st-btn-primary" href=${href({ name: 'new', collection: collection.name })}>
        <${Icon} name="plus" size=${20} /> ${addLabel(collection)}</a>
    </header>
    ${list.entries.length === 0 && html`<p class="st-empty">Nie ma tu jeszcze nic. Kliknij „${addLabel(collection)}”.</p>`}
    <ul class="st-entry-list">
      ${list.entries.map((e) => html`<li key=${e.id}>
        <a class="st-entry-row" href=${href({ name: 'entry', collection: collection.name, id: e.id })}>
          <${Thumb} path=${e.image} className="st-row-thumb" />
          <span class="st-row-text">
            <span class="st-row-title">${e.title || e.id}</span>
            ${e.date && html`<span class="st-row-date">${formatDate(e.date)}</span>`}
          </span>
          <span class="st-row-chevron" aria-hidden="true">›</span>
        </a></li>`)}
    </ul>
  </div>`;
}
