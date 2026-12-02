// Toasts (with an optional "Cofnij" action) and confirm dialogs, shared by every screen.

import { useEffect, useRef, useState } from '../vendor/hooks.js';
import { html } from './html.js';

function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      value = next;
      listeners.forEach((fn) => fn(value));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function useStore(store) {
  const [value, setValue] = useState(store.get());
  useEffect(() => store.subscribe(setValue), [store]);
  return value;
}

const toastStore = createStore(null);
let toastTimer = null;
let toastId = 0;

export function showToast(text, { actionLabel, onAction, timeoutMs = 7000 } = {}) {
  clearTimeout(toastTimer);
  toastId += 1;
  toastStore.set({ id: toastId, text, actionLabel, onAction });
  toastTimer = setTimeout(() => toastStore.set(null), timeoutMs);
}

export function hideToast() {
  clearTimeout(toastTimer);
  toastStore.set(null);
}

export function ToastHost() {
  const toast = useStore(toastStore);
  const act = () => {
    const fn = toast?.onAction;
    hideToast();
    fn?.();
  };
  return html`<div class="st-toast-host" aria-live="polite" role="status">
    ${toast && html`<div class="st-toast" key=${toast.id}>
      <span>${toast.text}</span>
      ${toast.actionLabel && html`<button type="button" class="st-toast-action" onClick=${act}>${toast.actionLabel}</button>`}
    </div>`}
  </div>`;
}

const dialogStore = createStore(null);

// Resolves true when the editor confirms. Uses the native <dialog>: focus trap and Escape for free.
export function askConfirm({ title, text = '', ok = 'Tak', cancel = 'Anuluj', danger = false }) {
  return new Promise((resolve) => {
    dialogStore.get()?.resolve(false);
    dialogStore.set({ title, text, ok, cancel, danger, resolve });
  });
}

export function DialogHost() {
  const dialog = useStore(dialogStore);
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (dialog && node && !node.open) node.showModal?.();
  }, [dialog]);
  if (!dialog) return null;
  const close = (answer) => {
    ref.current?.close?.();
    dialogStore.set(null);
    dialog.resolve(answer);
  };
  return html`<dialog class="st-dialog" ref=${ref} aria-labelledby="st-dialog-title"
      onCancel=${(e) => { e.preventDefault(); close(false); }}>
    <h2 id="st-dialog-title" class="st-dialog-title">${dialog.title}</h2>
    ${dialog.text && html`<p class="st-dialog-text">${dialog.text}</p>`}
    <div class="st-dialog-actions">
      <button type="button" class="st-btn" onClick=${() => close(false)}>${dialog.cancel}</button>
      <button type="button" class=${dialog.danger ? 'st-btn st-btn-danger' : 'st-btn st-btn-primary'}
        onClick=${() => close(true)}>${dialog.ok}</button>
    </div>
  </dialog>`;
}
