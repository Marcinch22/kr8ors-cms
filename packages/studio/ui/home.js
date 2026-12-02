// Home: "Co chcesz dziś zmienić?" with one large tile per collection and the site status line.

import { useEffect, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { href } from '../lib/routes.js';
import { countLabel } from '../lib/format.js';
import { homeStatusLine } from '../lib/status-text.js';
import { Icon, collectionIcon } from './icons.js';

function countText(icon, n) {
  if (icon === 'page' || icon === 'search') return countLabel(n, 'strona', 'strony', 'stron');
  if (icon === 'people') return countLabel(n, 'osoba', 'osoby', 'osób');
  return countLabel(n, 'wpis', 'wpisy', 'wpisów');
}

function StatusLine({ api }) {
  const [status, setStatus] = useState({ loading: true });
  useEffect(() => {
    api.status().then((r) => setStatus(r.ok ? r.data : null));
  }, [api]);
  if (status?.loading) return html`<p class="st-site-status st-tone-none" role="status">Sprawdzam stan strony…</p>`;
  const line = homeStatusLine(status);
  return html`<p class=${`st-site-status st-tone-${line.tone}`} role="status">
    <span class="st-dot" aria-hidden="true"></span>${line.text}</p>`;
}

export function HomeScreen({ api, collections }) {
  return html`<div class="st-screen st-home">
    <h1 class="st-title st-home-title" tabindex="-1" id="st-screen-title">Co chcesz dziś zmienić?</h1>
    <${StatusLine} api=${api} />
    <ul class="st-home-grid">
      ${collections.map((c) => html`<li key=${c.name}>
        <a class="st-home-tile" href=${href({ name: 'list', collection: c.name })}>
          <span class="st-home-icon"><${Icon} name=${collectionIcon(c.icon)} size=${32} /></span>
          <span class="st-home-label">${c.label}</span>
          <span class="st-home-count">${typeof c.count === 'number' ? countText(c.icon, c.count) : ''}</span>
        </a></li>`)}
    </ul>
  </div>`;
}
