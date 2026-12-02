// History of one entry: date, person, "Przywróć tę wersję" (with confirm). A restore is a
// new publish, so the same honest status line follows it.

import { useEffect, useRef, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { historyList } from '../api-client.js';
import { formatDateTime } from '../lib/format.js';
import { href } from '../lib/routes.js';
import { watchPublish } from '../lib/publish-watch.js';
import { askConfirm, showToast } from './notices.js';
import { ErrorCard, Loading } from './common.js';
import { PhaseLine } from './publish-bar.js';

const KINDS = [['Nowy wpis', 'Utworzenie'], ['Przywrócenie', 'Przywrócenie wersji'], ['Usunięcie', 'Usunięcie'], ['Zmiana', 'Zmiana']];

function kindOf(message) {
  const text = String(message ?? '');
  return KINDS.find(([prefix]) => text.startsWith(prefix))?.[1] ?? 'Zmiana';
}

function useHistory(api, collection, id) {
  const [list, setList] = useState({ state: 'loading', items: [], message: '' });
  const load = () => api.history(collection, id).then((r) => setList(r.ok
    ? { state: 'ok', items: historyList(r.data), message: '' }
    : { state: 'error', items: [], message: r.message }));
  useEffect(() => { load(); }, [collection, id]);
  return [list, load];
}

function useRestore(api, collection, id, reload) {
  const [phase, setPhase] = useState({ phase: null, siteUrl: '', busy: false });
  const stopRef = useRef(null);
  useEffect(() => () => stopRef.current?.(), []);
  const restore = async (version) => {
    const when = formatDateTime(version.date);
    const ok = await askConfirm({
      title: 'Przywrócić tę wersję?',
      text: `Treść wróci do wersji z ${when}. Obecna wersja zostanie w historii, więc możesz do niej wrócić.`,
      ok: 'Przywróć i opublikuj',
    });
    if (!ok) return;
    setPhase({ phase: 'saving', siteUrl: '', busy: true });
    const result = await api.restore(collection.name, id, version.sha);
    if (!result.ok) {
      setPhase({ phase: null, siteUrl: '', busy: false });
      return showToast(result.message);
    }
    showToast(`Przywrócono wersję z ${when}.`);
    reload();
    stopRef.current?.();
    stopRef.current = watchPublish({
      getStatus: () => api.status(),
      commit: result.data?.commit,
      onPhase: (p, status) => setPhase((s) => ({ phase: p, siteUrl: status?.siteUrl ?? s.siteUrl, busy: p === 'saving' })),
    });
  };
  return [phase, restore];
}

export function HistoryScreen({ api, collection, id }) {
  const [list, reload] = useHistory(api, collection.name, id);
  const [phase, restore] = useRestore(api, collection, id, reload);
  if (list.state === 'loading') return html`<${Loading} />`;
  if (list.state === 'error') return html`<${ErrorCard} message=${list.message} />`;
  return html`<div class="st-screen st-history">
    <header class="st-screen-head">
      <p class="st-eyebrow">${collection.label}</p>
      <h1 class="st-title" tabindex="-1" id="st-screen-title">Historia zmian</h1>
      <p class="st-hint">Każda publikacja to osobna wersja. Możesz wrócić do każdej z nich.</p>
    </header>
    <div class="st-history-status" role="status" aria-live="polite">
      ${phase.phase && html`<${PhaseLine} phase=${phase.phase} siteUrl=${phase.siteUrl} />`}</div>
    <ol class="st-card st-history-list">
      ${list.items.map((v, i) => html`<li class="st-history-row" key=${v.sha}>
        <div class="st-history-text">
          <span class="st-history-date">${formatDateTime(v.date)}</span>
          <span class="st-hint">${kindOf(v.message)}${v.author ? `, ${v.author}` : ''}</span>
        </div>
        ${i === 0
          ? html`<span class="st-badge">Obecna wersja</span>`
          : html`<button type="button" class="st-btn st-btn-quiet" disabled=${phase.busy}
              onClick=${() => restore(v)}>Przywróć tę wersję</button>`}
      </li>`)}
    </ol>
    ${list.items.length === 0 && html`<p class="st-empty">Brak zapisanych wersji.</p>`}
    <p><a class="st-link" href=${href({ name: 'entry', collection: collection.name, id })}>Wróć do edycji</a></p>
  </div>`;
}
