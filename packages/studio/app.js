// Studio entry point (contract section 4). The shell imports this after login and calls
// mountStudio(root, {site, user, getToken, refresh, signOut}).

import { render } from './vendor/preact.js';
import { html } from './ui/html.js';
import { createApi } from './api-client.js';
import { setMediaApi } from './ui/media.js';
import { App } from './ui/app-view.js';

export function mountStudio(root, { site, user, getToken, refresh, signOut }) {
  const api = createApi({ getToken, refresh });
  setMediaApi(api);
  render(html`<${App} api=${api} site=${site} user=${user} signOut=${signOut} />`, root);
  return { unmount: () => render(null, root) };
}
