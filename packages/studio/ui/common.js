// Small shared pieces: loading line and problem card.

import { html } from './html.js';

export function Loading({ text = 'Wczytuję…' }) {
  return html`<div class="st-screen"><p class="st-loading" role="status"><span class="st-spinner" aria-hidden="true"></span>${text}</p></div>`;
}

export function ErrorCard({ message, title = 'Nie udało się wczytać', onRetry }) {
  return html`<div class="st-screen"><div class="st-card st-error-card" role="alert">
    <h1 class="st-title">${title}</h1>
    <p>${message}</p>
    <button type="button" class="st-btn st-btn-quiet" onClick=${onRetry ?? (() => location.reload())}>Spróbuj ponownie</button>
  </div></div>`;
}
