// Studio root: loads the site's editor setup once, then shows the screen for the current hash.

import { useEffect, useRef, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { href, parentRoute } from '../lib/routes.js';
import { useHashRoute, useScreenFocus } from './router.js';
import { HomeScreen } from './home.js';
import { EntryListScreen } from './entry-list.js';
import { EntryScreen } from './entry-screen.js';
import { HistoryScreen } from './history-screen.js';
import { DialogHost, ToastHost } from './notices.js';
import { ErrorCard, Loading } from './common.js';
import { Icon } from './icons.js';

function useSetup(api) {
  const [setup, setSetup] = useState({ state: 'loading' });
  useEffect(() => {
    Promise.all([api.schema(), api.content()]).then(([schema, content]) => {
      const failed = [schema, content].find((r) => !r.ok);
      if (failed) return setSetup({ state: failed.expired ? 'expired' : 'error', message: failed.message });
      const counts = new Map((content.data?.collections ?? []).map((c) => [c.name, c.count]));
      const collections = (schema.data?.collections ?? []).map((c) => ({ ...c, count: counts.get(c.name) }));
      setSetup({ state: 'ok', collections });
    });
  }, [api]);
  return setup;
}

function backLabel(route, collections) {
  const parent = parentRoute(route);
  if (!parent) return null;
  if (parent.name === 'home') return { parent, label: 'Start' };
  if (parent.name === 'list') return { parent, label: collections.find((c) => c.name === parent.collection)?.label ?? 'Lista' };
  return { parent, label: 'Edycja' };
}

function TopBar({ site, user, route, collections, signOut }) {
  const back = backLabel(route, collections);
  return html`<header class="st-topbar"><div class="st-topbar-inner">
    ${back
      ? html`<a class="st-back" href=${href(back.parent)} aria-label=${`Wróć: ${back.label}`}>
          <${Icon} name="back" size=${22} /><span class="st-back-text">${back.label}</span></a>`
      : html`<span class="st-site-name">${site?.name ?? ''}</span>`}
    <div class="st-topbar-actions">
      ${site?.siteUrl && html`<a class="st-top-link" href=${site.siteUrl} target="_blank" rel="noopener">
        <${Icon} name="external" size=${18} /><span class="st-hide-narrow">Zobacz stronę</span></a>`}
      <button type="button" class="st-top-link" onClick=${signOut} title=${user?.email ?? ''}>Wyloguj</button>
    </div>
  </div></header>`;
}

function Screen({ api, route, collections, onCreated, aliases }) {
  if (route.name === 'home') return html`<${HomeScreen} api=${api} collections=${collections} />`;
  const collection = collections.find((c) => c.name === route.collection);
  if (!collection || route.name === 'notFound') {
    return html`<${ErrorCard} title="Nie ma takiej strony" message="Ten adres nie prowadzi do niczego w edytorze."
      onRetry=${() => { location.hash = '#/'; }} />`;
  }
  if (route.name === 'list') return html`<${EntryListScreen} key=${collection.name} api=${api} collection=${collection} />`;
  if (route.name === 'history') {
    return html`<${HistoryScreen} key=${`${collection.name}/${route.id}`} api=${api} collection=${collection} id=${route.id} />`;
  }
  const id = route.name === 'entry' ? route.id : null;
  // A just-created entry keeps its screen (and its publish status) when the address gets the new id.
  const key = `${collection.name}/${aliases[`${collection.name}/${id}`] ?? id ?? '_nowy'}`;
  return html`<${EntryScreen} key=${key} api=${api} collection=${collection} routeId=${id} onCreated=${onCreated} />`;
}

export function App({ api, site, user, signOut }) {
  const setup = useSetup(api);
  const [route, replaceRoute] = useHashRoute();
  const aliases = useRef({});
  useScreenFocus(route);
  const collections = setup.state === 'ok' ? setup.collections : [];
  const onCreated = (newId) => {
    aliases.current[`${route.collection}/${newId}`] = '_nowy';
    replaceRoute({ name: 'entry', collection: route.collection, id: newId });
  };
  let body;
  if (setup.state === 'loading' || setup.state === 'expired') body = html`<${Loading} />`;
  else if (setup.state === 'error') body = html`<${ErrorCard} message=${setup.message} />`;
  else body = html`<${Screen} api=${api} route=${route} collections=${collections} onCreated=${onCreated} aliases=${aliases.current} />`;
  return html`<div class="st-app">
    <button type="button" class="st-skip" onClick=${() => document.getElementById('st-main')?.focus()}>Przejdź do treści</button>
    <${TopBar} site=${site} user=${user} route=${route} collections=${collections} signOut=${signOut} />
    <main class="st-main" id="st-main" tabindex="-1">${body}</main>
    <${ToastHost} />
    <${DialogHost} />
  </div>`;
}
