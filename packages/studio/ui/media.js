// Photo previews. <img src> cannot send the Bearer header, so images are fetched with it and
// shown as blob: URLs. One cache for the whole app; uploads are remembered without a refetch.

import { useEffect, useState } from '../vendor/hooks.js';

let mediaApi = null;
const cache = new Map();

export function setMediaApi(api) {
  mediaApi = api;
}

export function rememberLocal(path, blob) {
  cache.set(path, Promise.resolve(URL.createObjectURL(blob)));
}

function loadUrl(path) {
  if (!cache.has(path)) {
    const promise = mediaApi
      ? mediaApi.mediaBlob(path).then((r) => (r.ok ? URL.createObjectURL(r.data) : null))
      : Promise.resolve(null);
    cache.set(path, promise);
    // A failed load may be a network blip: allow a retry on the next render.
    promise.then((url) => { if (!url) cache.delete(path); });
  }
  return cache.get(path);
}

// Returns {url, state}: state is 'none' (no path), 'loading', 'ok' or 'error'.
export function useMediaUrl(path) {
  const [result, setResult] = useState({ url: null, state: path ? 'loading' : 'none' });
  useEffect(() => {
    if (!path) {
      setResult({ url: null, state: 'none' });
      return undefined;
    }
    let alive = true;
    setResult((prev) => (prev.url ? prev : { url: null, state: 'loading' }));
    loadUrl(path).then((url) => {
      if (alive) setResult({ url, state: url ? 'ok' : 'error' });
    });
    return () => { alive = false; };
  }, [path]);
  return result;
}
