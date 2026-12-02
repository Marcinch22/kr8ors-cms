// The bar at the bottom of the edit screen: the one primary button "Opublikuj" and an honest
// line about what is happening (unsaved changes, saving, building, live, failed).

import { html } from './html.js';
import { CONFLICT_TEXT, publishText } from '../lib/status-text.js';
import { countLabel } from '../lib/format.js';
import { Icon } from './icons.js';

const BUSY = ['saving', 'saved', 'building'];

export function PhaseLine({ phase, siteUrl }) {
  const busy = BUSY.includes(phase);
  const tone = phase === 'live' ? 'ok' : phase === 'failed' ? 'bad' : busy ? 'busy' : 'none';
  return html`<p class=${`st-phase st-tone-${tone}`}>
    ${busy && html`<span class="st-spinner" aria-hidden="true"></span>`}
    ${phase === 'live' && html`<span class="st-dot" aria-hidden="true"></span>`}
    <span>${publishText(phase)}${phase === 'saving' ? '…' : ''}</span>
    ${phase === 'live' && siteUrl && html`<a class="st-link" href=${siteUrl} target="_blank" rel="noopener">
      Zobacz stronę <${Icon} name="external" size=${16} /></a>`}
  </p>`;
}

function IdleLine({ state }) {
  if (state.dirty) return html`<p class="st-phase st-tone-warn"><span class="st-dot" aria-hidden="true"></span>Masz niezapisane zmiany</p>`;
  if (state.isNew) return html`<p class="st-phase">Nowy wpis nie jest jeszcze opublikowany.</p>`;
  return html`<p class="st-phase">Brak nowych zmian.</p>`;
}

function Problems({ state, errorCount, onShowErrors, onReload }) {
  const { publish, serverErrors } = state;
  const serverMessages = [...new Set(Object.values(serverErrors))].slice(0, 5);
  return html`
    ${publish.conflict && html`<div class="st-problem" role="alert">
      <p>${CONFLICT_TEXT}</p>
      <button type="button" class="st-btn st-btn-quiet" onClick=${onReload}>Odśwież</button></div>`}
    ${publish.message && !(publish.fieldBased && serverMessages.length === 0) && html`<p class="st-problem" role="alert">${publish.message}</p>`}
    ${serverMessages.length > 0 && html`<ul class="st-problem-list">${serverMessages.map((m) => html`<li key=${m}>${m}</li>`)}</ul>`}
    ${errorCount > 0 && !publish.conflict && serverMessages.length === 0 && html`<p class="st-hint st-fix-hint">
      Popraw ${countLabel(errorCount, 'pole', 'pola', 'pól')}, aby opublikować.
      <button type="button" class="st-link-btn" onClick=${onShowErrors}>Pokaż</button></p>`}`;
}

export function PublishBar({ state, errorCount, onPublish, onShowErrors, onReload }) {
  const { publish } = state;
  const working = publish.phase === 'saving';
  const canPublish = !working && errorCount === 0 && !publish.conflict && (state.dirty || state.isNew);
  const showPhase = publish.phase && !(state.dirty && !BUSY.includes(publish.phase));
  return html`<div class="st-publish-bar">
    <div class="st-publish-inner">
      <div class="st-publish-status" aria-live="polite" role="status">
        ${showPhase ? html`<${PhaseLine} phase=${publish.phase} siteUrl=${publish.siteUrl} />` : html`<${IdleLine} state=${state} />`}
        <${Problems} state=${state} errorCount=${errorCount} onShowErrors=${onShowErrors} onReload=${onReload} />
      </div>
      <button type="button" class="st-btn st-btn-primary st-publish-btn" disabled=${!canPublish}
        aria-disabled=${canPublish ? undefined : 'true'} onClick=${onPublish}>
        ${working ? 'Zapisuję…' : 'Opublikuj'}
      </button>
    </div>
  </div>`;
}
