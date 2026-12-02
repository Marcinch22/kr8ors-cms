// Main page: Polish login first, then hands the session to Studio, the client editor
// (/studio/app.js). The old Sveltia editor lives on /zaawansowane (advanced.js).

import {
  NETWORK_ERROR,
  REFRESH_KEY,
  TOKEN_KEY,
  api,
  createRefresher,
  readStore,
  removeStore,
  writeStore,
} from './login-flow.js';
import { mountLogin, renderBrand, renderProblem } from './login-view.js';

const STUDIO_LOAD_ERROR = 'Nie udało się wczytać edytora. Sprawdź połączenie i spróbuj ponownie.';

const main = () => document.getElementById('k8-main');
let studio = null;
let currentSite = null;

function storeTokens(token, refreshToken) {
  writeStore(TOKEN_KEY, token);
  if (refreshToken) writeStore(REFRESH_KEY, refreshToken);
}

function clearTokens() {
  removeStore(TOKEN_KEY);
  removeStore(REFRESH_KEY);
}

function addStylesheet(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

// Leaves Studio and shows the login card again (sign-out or an ended session).
function backToLogin() {
  studio?.unmount?.();
  studio = null;
  document.documentElement.classList.remove('k8-studio');
  showLogin(currentSite);
}

async function signOut() {
  const token = readStore(TOKEN_KEY);
  if (token) await api.logout(token);
  clearTokens();
  backToLogin();
}

const refresh = createRefresher({
  readRefresh: () => readStore(REFRESH_KEY),
  store: storeTokens,
  onEnded: () => {
    clearTokens();
    backToLogin();
  },
});

async function startStudio(user) {
  main().replaceChildren();
  document.documentElement.classList.add('k8-studio');
  addStylesheet('/studio/studio.css');
  try {
    const { mountStudio } = await import('/studio/app.js');
    studio = mountStudio(document.getElementById('k8-app'), {
      site: currentSite,
      user,
      getToken: () => readStore(TOKEN_KEY),
      refresh,
      signOut,
    });
  } catch {
    document.documentElement.classList.remove('k8-studio');
    renderProblem(main(), STUDIO_LOAD_ERROR);
  }
}

function showLogin(site) {
  mountLogin(main(), {
    siteName: site?.name ?? '',
    onSignedIn: ({ token, refreshToken, user }) => {
      storeTokens(token, refreshToken);
      startStudio(user);
    },
  });
}

// Returns true when the stored session is still good (refreshing it if needed) and Studio started.
async function resumeSession(storedToken) {
  let session = await api.session(storedToken);
  if (session.status === 401 && (await refresh())) session = await api.session(readStore(TOKEN_KEY));
  if (session.ok) {
    startStudio(session.data?.user);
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
  currentSite = site.data;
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
