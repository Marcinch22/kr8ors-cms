// Staff page /zaawansowane: Polish login first, then the full Sveltia CMS (the old editor).

import {
  NETWORK_ERROR,
  REFRESH_KEY,
  SVELTIA_PREFS_KEY,
  SVELTIA_USER_KEY,
  TOKEN_KEY,
  api,
  buildSveltiaUser,
  checkSveltiaUser,
  mergePrefs,
  readStore,
  removeStore,
  writeStore,
} from './login-flow.js';
import { mountLogin, renderBrand, renderProblem } from './login-view.js';

const WATCH_INTERVAL_MS = 2000;
// One extra tick of grace so a brief rewrite of Sveltia's user record cannot sign
// the editor out by accident.
const WATCH_MISSES_BEFORE_SIGN_OUT = 2;

const main = () => document.getElementById('k8-main');

function storeTokens(token, refreshToken) {
  writeStore(TOKEN_KEY, token);
  if (refreshToken) writeStore(REFRESH_KEY, refreshToken);
}

function clearTokens() {
  removeStore(TOKEN_KEY);
  removeStore(REFRESH_KEY);
}

async function signOut(token) {
  if (token) await api.logout(token);
  clearTokens();
  location.reload();
}

// Sveltia refreshes the access token on its own; we follow it instead of logging out.
function startSignOutWatch(initialToken) {
  let misses = 0;
  const timer = setInterval(() => {
    const own = readStore(TOKEN_KEY);
    const check = checkSveltiaUser(readStore(SVELTIA_USER_KEY), own);
    if (check.action === 'sync') storeTokens(check.token, check.refreshToken);
    misses = check.action === 'signOut' ? misses + 1 : 0;
    if (misses < WATCH_MISSES_BEFORE_SIGN_OUT) return;
    clearInterval(timer);
    signOut(own ?? initialToken);
  }, WATCH_INTERVAL_MS);
}

function addStylesheet(href) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

function loadSveltia() {
  const config = document.createElement('link');
  config.rel = 'cms-config-url';
  config.type = 'application/yaml';
  config.href = '/config.yml';
  document.head.append(config);
  const script = document.createElement('script');
  script.src = '/vendor/sveltia-cms/sveltia-cms.js';
  // Overrides must come after Sveltia's own styles to win the cascade.
  script.addEventListener('load', () => addStylesheet('/sveltia-overrides.css'));
  script.addEventListener('error', () => {
    document.documentElement.classList.remove('k8-cms');
    renderProblem(main(), 'Nie udało się wczytać edytora. Sprawdź połączenie i spróbuj ponownie.');
  });
  document.body.append(script);
}

function startCms(token, refreshToken, user) {
  const sveltiaUser = buildSveltiaUser(token, refreshToken, user);
  writeStore(SVELTIA_USER_KEY, JSON.stringify(sveltiaUser));
  writeStore(SVELTIA_PREFS_KEY, mergePrefs(readStore(SVELTIA_PREFS_KEY), { locale: 'pl' }));
  document.documentElement.classList.add('k8-cms');
  loadSveltia();
  startSignOutWatch(token);
}

function showLogin(site) {
  mountLogin(main(), {
    siteName: site?.name ?? '',
    onSignedIn: ({ token, refreshToken, user }) => {
      storeTokens(token, refreshToken);
      startCms(token, refreshToken, user);
    },
  });
}

// Returns true when the stored session is still good and the editor was started.
async function resumeSession(storedToken) {
  const check = checkSveltiaUser(readStore(SVELTIA_USER_KEY), storedToken);
  // No Sveltia token means the editor signed out inside Sveltia (which may reload
  // before our watch runs), so honour that sign-out.
  if (check.action === 'signOut') {
    await api.logout(storedToken);
    clearTokens();
    return false;
  }
  if (check.action === 'sync') storeTokens(check.token, check.refreshToken);
  const token = readStore(TOKEN_KEY) ?? storedToken;
  const session = await api.session(token);
  if (session.ok) {
    startCms(token, readStore(REFRESH_KEY), session.data?.user);
    return true;
  }
  if (session.status === 0) throw new Error('offline');
  clearTokens();
  return false;
}

async function boot() {
  const site = await api.site();
  if (!site.ok) {
    renderProblem(main(), site.status === 0 ? NETWORK_ERROR : site.message);
    return;
  }
  renderBrand(site.data);
  const token = readStore(TOKEN_KEY);
  try {
    if (token && (await resumeSession(token))) return;
  } catch {
    renderProblem(main(), NETWORK_ERROR);
    return;
  }
  showLogin(site.data);
}

boot();
