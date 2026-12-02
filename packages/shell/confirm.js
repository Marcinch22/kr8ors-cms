// Page behind the email link (/auth/confirm). Opening the link only shows a button;
// the login is confirmed by a POST, so mail scanners that pre-open links cannot use
// it up. Kept as a file (not inline) because the CSP is script-src 'self'.

import { api } from './login-flow.js';
import { renderBrand } from './login-view.js';

// Returns {view:'form', l, t} | {view:'ok'} | {view:'fail'}.
export function confirmView(search) {
  const params = new URLSearchParams(search);
  const ok = params.get('ok');
  if (ok === '1') return { view: 'ok' };
  if (ok === '0') return { view: 'fail' };
  const l = params.get('l');
  const t = params.get('t');
  return l && t ? { view: 'form', l, t } : { view: 'fail' };
}

const TITLES = {
  form: 'Potwierdź logowanie',
  ok: 'Zalogowano',
  fail: 'Link nie działa',
};

function showView(state) {
  for (const view of Object.keys(TITLES)) {
    document.getElementById(`k8-confirm-${view}`).hidden = view !== state.view;
  }
  document.title = TITLES[state.view];
  if (state.view !== 'form') return;
  const form = document.getElementById('k8-confirm-form-el');
  form.elements.l.value = state.l;
  form.elements.t.value = state.t;
  // A double click must not send the one-time link twice.
  form.addEventListener('submit', () => {
    form.querySelector('button').disabled = true;
  });
}

if (typeof document !== 'undefined') {
  showView(confirmView(location.search));
  api.site().then((site) => {
    if (site.ok) renderBrand(site.data, { setTitle: false });
  });
}
