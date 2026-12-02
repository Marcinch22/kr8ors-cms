// DOM side of the login card, shared by index.html and auth.html.
// document is only touched inside functions, so importing this file in Node is safe.

import {
  CODE_LENGTH,
  RESEND_DELAY_MS,
  api,
  fillDigits,
  isCodeComplete,
  isPlausibleEmail,
  parsePastedCode,
  resendLabel,
  startPolling,
} from './login-flow.js';

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child);
  }
  return node;
}

export function renderBrand(site, { setTitle = true } = {}) {
  const brand = document.getElementById('k8-brand');
  const trust = document.getElementById('k8-trust');
  const name = site?.name ?? '';
  if (name && setTitle) document.title = `Edycja strony ${name}`;
  if (brand) {
    brand.replaceChildren(
      site?.logoUrl
        ? el('img', { class: 'k8-logo', src: site.logoUrl, alt: name || 'Logo strony' })
        : el('p', { class: 'k8-site-name', text: name }),
    );
  }
  if (trust && site?.trustNote) {
    trust.textContent = site.trustNote;
    trust.hidden = false;
  }
}

function cardShell() {
  const title = el('h1', { class: 'k8-title', id: 'k8-title', tabindex: '-1' });
  const lead = el('p', { class: 'k8-lead' });
  const body = el('div', { class: 'k8-step' });
  const error = el('p', { class: 'k8-error', role: 'alert' });
  const status = el('p', { class: 'k8-status', role: 'status', 'aria-live': 'polite' });
  const card = el('section', { class: 'k8-card', 'aria-labelledby': 'k8-title' }, [
    title,
    lead,
    body,
    error,
    status,
  ]);
  return { card, title, lead, body, error, status };
}

export function renderProblem(host, message, { retry = true } = {}) {
  const parts = cardShell();
  parts.title.textContent = 'Nie udało się otworzyć edycji';
  parts.lead.textContent = message;
  if (retry) {
    const button = el('button', { class: 'k8-button', type: 'button', text: 'Spróbuj ponownie' });
    button.addEventListener('click', () => location.reload());
    parts.body.append(button);
  }
  host.replaceChildren(parts.card);
}

export function renderNotice(host, title, message) {
  const parts = cardShell();
  parts.title.textContent = title;
  parts.lead.textContent = message;
  host.replaceChildren(parts.card);
  return parts;
}

function setMessage(ctx, { error = '', status = '' }) {
  ctx.parts.error.textContent = error;
  ctx.parts.status.textContent = status;
}

function stopTimers(ctx) {
  ctx.stopPoll?.();
  ctx.stopPoll = null;
  clearInterval(ctx.resendTimer);
  ctx.resendTimer = null;
}

function finish(ctx, data) {
  if (ctx.done) return;
  ctx.done = true;
  stopTimers(ctx);
  setMessage(ctx, { status: 'Zalogowano.' });
  ctx.onSignedIn(data);
}

function renderEmailStep(ctx) {
  stopTimers(ctx);
  const { title, lead, body } = ctx.parts;
  title.textContent = ctx.siteName
    ? `Zaloguj się, aby edytować stronę ${ctx.siteName}`
    : 'Zaloguj się, aby edytować stronę';
  lead.textContent = 'Nie potrzebujesz hasła. Wyślemy Ci kod na e-mail.';
  const input = el('input', {
    class: 'k8-input', id: 'k8-email', type: 'email', name: 'email',
    autocomplete: 'email', inputmode: 'email', required: true, value: ctx.email,
  });
  const button = el('button', { class: 'k8-button', type: 'submit', text: 'Wyślij kod' });
  const form = el('form', { class: 'k8-form', novalidate: true }, [
    el('label', { class: 'k8-label', for: 'k8-email', text: 'Twój adres e-mail' }),
    input,
    button,
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendCode(ctx, input.value.trim(), button);
  });
  body.replaceChildren(form);
  input.focus();
}

async function sendCode(ctx, email, button) {
  if (!isPlausibleEmail(email)) {
    setMessage(ctx, { error: 'Wpisz pełny adres e-mail, na przykład anna@firma.pl.' });
    return;
  }
  button.disabled = true;
  button.textContent = 'Wysyłanie…';
  setMessage(ctx, {});
  const result = await api.start(email);
  button.disabled = false;
  button.textContent = 'Wyślij kod';
  if (!result.ok) {
    setMessage(ctx, { error: result.message });
    return;
  }
  ctx.email = email;
  ctx.loginId = result.data?.loginId;
  ctx.pollSecret = result.data?.pollSecret;
  renderCodeStep(ctx);
}

function renderCodeStep(ctx) {
  const { title, lead, body } = ctx.parts;
  title.textContent = `Sprawdź skrzynkę ${ctx.email}.`;
  lead.textContent = 'Wpisz 6-cyfrowy kod albo kliknij link w wiadomości.';
  const boxes = buildCodeBoxes(ctx);
  const resend = el('button', { class: 'k8-link', type: 'button', disabled: true });
  const change = el('button', { class: 'k8-link', type: 'button', text: 'Zmień adres e-mail' });
  resend.addEventListener('click', () => resendCode(ctx, resend));
  change.addEventListener('click', () => {
    setMessage(ctx, {});
    renderEmailStep(ctx);
  });
  body.replaceChildren(
    boxes.fieldset,
    el('p', {
      class: 'k8-hint',
      text: 'Kod jest ważny 30 minut. Nie widzisz wiadomości? Zajrzyj do folderu Spam.',
    }),
    el('div', { class: 'k8-actions' }, [resend, change]),
  );
  setMessage(ctx, { status: `Wysłaliśmy kod na adres ${ctx.email}.` });
  startResendTimer(ctx, resend);
  beginPolling(ctx);
  boxes.inputs[0].focus();
}

function buildCodeBoxes(ctx) {
  const inputs = Array.from({ length: CODE_LENGTH }, (_, i) =>
    el('input', {
      class: 'k8-digit', type: 'text', inputmode: 'numeric', pattern: '[0-9]*',
      autocomplete: 'one-time-code', 'aria-label': `Cyfra ${i + 1} z ${CODE_LENGTH}`,
    }),
  );
  const fieldset = el('fieldset', { class: 'k8-code' }, [
    el('legend', { class: 'k8-label', text: 'Kod z wiadomości' }),
    el('div', { class: 'k8-digits' }, inputs),
  ]);
  ctx.inputs = inputs;
  inputs.forEach((input, index) => wireDigit(ctx, input, index));
  return { fieldset, inputs };
}

function applyDigits(ctx, index, text) {
  const current = ctx.inputs.map((input) => input.value.slice(-1));
  const { digits, focus } = fillDigits(current, index, text);
  ctx.inputs.forEach((input, i) => {
    input.value = digits[i];
  });
  ctx.inputs[focus].focus();
  if (isCodeComplete(digits)) submitCode(ctx, digits.join(''));
}

function wireDigit(ctx, input, index) {
  // Selecting on focus makes a new keystroke replace the old digit.
  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', () => applyDigits(ctx, index, input.value));
  input.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text') ?? '';
    event.preventDefault();
    applyDigits(ctx, parsePastedCode(text) ? 0 : index, text);
  });
  input.addEventListener('keydown', (event) => {
    const prev = ctx.inputs[index - 1];
    const next = ctx.inputs[index + 1];
    if (event.key === 'Backspace' && !input.value && prev) {
      event.preventDefault();
      prev.value = '';
      prev.focus();
    } else if (event.key === 'ArrowLeft' && prev) {
      event.preventDefault();
      prev.focus();
    } else if (event.key === 'ArrowRight' && next) {
      event.preventDefault();
      next.focus();
    }
  });
}

async function submitCode(ctx, code) {
  if (ctx.verifying || ctx.done) return;
  ctx.verifying = true;
  ctx.inputs.forEach((input) => { input.disabled = true; });
  setMessage(ctx, { status: 'Sprawdzam kod…' });
  const result = await api.verify(ctx.loginId, code);
  ctx.verifying = false;
  if (result.ok && result.data?.token) return finish(ctx, result.data);
  if (ctx.done) return;
  ctx.inputs.forEach((input) => {
    input.disabled = false;
    input.value = '';
  });
  setMessage(ctx, { error: result.ok ? undefined : result.message });
  ctx.inputs[0].focus();
}

function startResendTimer(ctx, button) {
  clearInterval(ctx.resendTimer);
  const enableAt = Date.now() + RESEND_DELAY_MS;
  const update = () => {
    const left = enableAt - Date.now();
    button.textContent = resendLabel(left);
    button.disabled = left > 0;
    if (left <= 0) clearInterval(ctx.resendTimer);
  };
  update();
  ctx.resendTimer = setInterval(update, 1000);
}

async function resendCode(ctx, button) {
  button.disabled = true;
  setMessage(ctx, {});
  const result = await api.start(ctx.email);
  if (!result.ok) {
    button.disabled = false;
    setMessage(ctx, { error: result.message });
    return;
  }
  ctx.loginId = result.data?.loginId;
  ctx.pollSecret = result.data?.pollSecret;
  setMessage(ctx, { status: `Wysłaliśmy nowy kod na adres ${ctx.email}.` });
  startResendTimer(ctx, button);
  beginPolling(ctx);
  ctx.inputs[0].focus();
}

function beginPolling(ctx) {
  ctx.stopPoll?.();
  ctx.stopPoll = startPolling({
    loginId: ctx.loginId,
    pollSecret: ctx.pollSecret,
    onConfirmed: (data) => finish(ctx, data),
    onExpired: () => setMessage(ctx, { error: 'Kod wygasł. Kliknij „Wyślij kod ponownie”.' }),
  });
}

// onSignedIn receives {token, refreshToken, user} from either the code or the email link.
export function mountLogin(host, { siteName = '', onSignedIn }) {
  const ctx = { parts: cardShell(), siteName, onSignedIn, email: '', done: false };
  host.replaceChildren(ctx.parts.card);
  renderEmailStep(ctx);
  return { destroy: () => stopTimers(ctx) };
}
