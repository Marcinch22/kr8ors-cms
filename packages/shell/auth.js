// Popup fallback at /auth/authorize: Sveltia opens it when it has no valid user.
// We run the same Polish login, then answer Sveltia with the Decap popup handshake.

import {
  NETWORK_ERROR,
  REFRESH_KEY,
  TOKEN_KEY,
  api,
  formatSuccessMessage,
  HANDSHAKE_PINGS,
  isHandshakeEcho,
  readStore,
  writeStore,
} from './login-flow.js';
import { mountLogin, renderBrand, renderNotice, renderProblem } from './login-view.js';

const HANDSHAKE_TIMEOUT_MS = 10000;

const main = () => document.getElementById('k8-main');

// Resolves true once the opener echoed our ping and received the token.
function runHandshake(token, refreshToken) {
  return new Promise((resolve) => {
    const opener = window.opener;
    let finished = false;
    const end = (ok) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('message', onMessage);
      resolve(ok);
    };
    function onMessage(event) {
      // Only the same-origin opener may receive the token.
      if (event.origin !== location.origin || event.source !== opener) return;
      if (!isHandshakeEcho(event.data)) return;
      opener.postMessage(formatSuccessMessage(token, refreshToken), location.origin);
      end(true);
    }
    window.addEventListener('message', onMessage);
    // Never '*': the token must only reach a page on our own origin.
    for (const ping of HANDSHAKE_PINGS) opener.postMessage(ping, location.origin);
    setTimeout(() => end(false), HANDSHAKE_TIMEOUT_MS);
  });
}

async function complete(token, refreshToken) {
  writeStore(TOKEN_KEY, token);
  if (refreshToken) writeStore(REFRESH_KEY, refreshToken);
  renderNotice(main(), 'Zalogowano', 'Łączę z edytorem…');
  const ok = await runHandshake(token, refreshToken);
  if (ok) {
    window.close();
    return;
  }
  renderNotice(
    main(),
    'Zalogowano',
    'Zamknij to okno i odśwież kartę z edycją strony.',
  );
}

async function boot() {
  if (!window.opener || window.opener.closed) {
    renderProblem(
      main(),
      'To okno otwiera się z edytora strony. Zamknij je i wróć do karty z edycją.',
      { retry: false },
    );
    return;
  }
  const site = await api.site();
  if (!site.ok) {
    renderProblem(main(), site.status === 0 ? NETWORK_ERROR : site.message);
    return;
  }
  renderBrand(site.data);
  // A still-valid session spares the editor a second email. Sveltia needs the
  // refresh token too, so the shortcut only applies when we hold both.
  const stored = readStore(TOKEN_KEY);
  const storedRefresh = readStore(REFRESH_KEY);
  if (stored && storedRefresh && (await api.session(stored)).ok) {
    complete(stored, storedRefresh);
    return;
  }
  mountLogin(main(), {
    siteName: site.data?.name ?? '',
    onSignedIn: ({ token, refreshToken }) => complete(token, refreshToken),
  });
}

boot();
