// Hash router with the unsaved-changes guard. The back button works because every screen has
// its own hash; leaving a screen with unsaved changes asks first.

import { useEffect, useRef, useState } from '../vendor/hooks.js';
import { href, parseHash } from '../lib/routes.js';
import { askConfirm } from './notices.js';
import { LEAVE_QUESTION, isDirtyNow, setDirty } from './leave-guard.js';

const currentHash = () => location.hash || '#/';

export function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  const last = useRef(currentHash());
  useEffect(() => {
    const onChange = async () => {
      const next = currentHash();
      if (next === last.current) return;
      if (isDirtyNow()) {
        // Put the address back while we ask; the screen and its edits stay as they are.
        history.replaceState(null, '', last.current);
        if (!(await askConfirm(LEAVE_QUESTION))) return;
        setDirty(false);
        history.pushState(null, '', next);
      }
      last.current = next;
      setRoute(parseHash(next));
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  // Swap the address without a new history step (after a new entry gets its id).
  const replace = (next) => {
    const hash = href(next);
    history.replaceState(null, '', hash);
    last.current = hash;
    setRoute(next);
  };
  return [route, replace];
}

// Moves focus to the new screen's heading so screen readers announce it, and scrolls up.
export function useScreenFocus(route) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    const id = setTimeout(() => document.getElementById('st-screen-title')?.focus(), 50);
    return () => clearTimeout(id);
  }, [route.name, route.collection, route.id]);
}
