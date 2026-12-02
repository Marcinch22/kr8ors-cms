// Unsaved changes live in memory only. This guard asks before they are thrown away:
// on in-app navigation (see the router) and when the tab is closed or reloaded.

let dirty = false;
let installed = false;

export function setDirty(value) {
  dirty = !!value;
  if (!installed && typeof window !== 'undefined') {
    installed = true;
    window.addEventListener('beforeunload', (event) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }
}

export function isDirtyNow() {
  return dirty;
}

export const LEAVE_QUESTION = {
  title: 'Masz niezapisane zmiany',
  text: 'Jeśli wyjdziesz teraz, zmiany nie zostaną opublikowane i znikną.',
  ok: 'Wyjdź bez publikowania',
  cancel: 'Zostań',
  danger: true,
};
