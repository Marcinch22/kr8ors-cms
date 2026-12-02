// State of one entry on the edit screen: loading, edits, validation, publish and its status.

import { useEffect, useMemo, useRef, useState } from '../vendor/hooks.js';
import { serverFieldErrors } from '../api-client.js';
import { bodyField, newEntry, todayIso } from '../lib/fields.js';
import { isDirty } from '../lib/dirty.js';
import { getIn, isUnder, pathKey, setIn } from '../lib/paths.js';
import { validateEntry } from '../lib/validate.js';
import { watchPublish } from '../lib/publish-watch.js';
import { setDirty } from './leave-guard.js';

function useLoader(api, collection, routeId, createdRef, setters) {
  useEffect(() => {
    if (routeId && routeId === createdRef.current) return undefined;
    let alive = true;
    const { setLoad, setOriginal, setCurrent, setSha } = setters;
    const ready = (value, sha) => {
      setOriginal(value);
      setCurrent(structuredClone(value));
      setSha(sha);
      setLoad({ state: 'ready', message: '' });
    };
    if (!routeId) {
      ready(newEntry(collection, { today: todayIso() }), null);
      return undefined;
    }
    setLoad({ state: 'loading', message: '' });
    api.entry(collection.name, routeId).then((r) => {
      if (!alive) return;
      if (!r.ok) return setLoad({ state: 'error', message: r.message });
      ready({ data: r.data?.data ?? {}, body: r.data?.body ?? '' }, r.data?.sha ?? null);
    });
    return () => { alive = false; };
  }, [collection.name, routeId]);
}

function makeCtx({ api, errors, serverErrors, touched, showAll, setTouched, setCurrent, setServerErrors, hasBody }) {
  const touch = (key) => setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  const update = (path, fn) => {
    const key = pathKey(path);
    touch(key);
    setCurrent((cur) => {
      if (hasBody && path.length === 1 && path[0] === 'body') return { ...cur, body: fn(cur.body) };
      return { ...cur, data: setIn(cur.data, path, fn(getIn(cur.data, path))) };
    });
    setServerErrors((prev) => {
      const hits = Object.keys(prev).filter((k) => isUnder(k, key) || isUnder(key, k));
      if (!hits.length) return prev;
      const next = { ...prev };
      hits.forEach((k) => delete next[k]);
      return next;
    });
  };
  return {
    api,
    errors,
    visible: (key) => showAll || touched.has(key) || key in serverErrors,
    touch,
    update,
    set: (path, value) => update(path, () => value),
  };
}

export function useEntry({ api, collection, routeId, onCreated }) {
  const [load, setLoad] = useState({ state: 'loading', message: '' });
  const [original, setOriginal] = useState(null);
  const [current, setCurrent] = useState(null);
  const [sha, setSha] = useState(null);
  const [touched, setTouched] = useState(new Set());
  const [showAll, setShowAll] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [publish, setPublish] = useState({ phase: null, message: '', conflict: false, siteUrl: '' });
  const createdRef = useRef(null);
  const stopRef = useRef(null);
  const hasBody = !!bodyField(collection);

  useLoader(api, collection, routeId, createdRef, { setLoad, setOriginal, setCurrent, setSha });
  useEffect(() => () => stopRef.current?.(), []);

  const clientErrors = useMemo(
    () => (current ? validateEntry(collection.fields ?? [], current.data, current.body) : {}),
    [current, collection],
  );
  const errors = { ...clientErrors, ...serverErrors };
  const dirty = isDirty(original, current);
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);

  const ctx = makeCtx({ api, errors, serverErrors, touched, showAll, setTouched, setCurrent, setServerErrors, hasBody });
  const state = { load, current, original, sha, dirty, errors, clientErrors, serverErrors, publish, isNew: !routeId };
  const actions = {
    publish: () => doPublish({ api, collection, routeId, state, hasBody, createdRef, stopRef, onCreated,
      setShowAll, setPublish, setServerErrors, setOriginal, setSha }),
    showAllErrors: () => setShowAll(true),
  };
  return { ctx, state, actions };
}

async function doPublish(o) {
  const { api, collection, routeId, state, hasBody } = o;
  if (Object.keys(state.clientErrors).length) return o.setShowAll(true);
  const snapshot = structuredClone(state.current);
  const payload = { data: snapshot.data, ...(hasBody && { body: snapshot.body }) };
  o.stopRef.current?.();
  o.setPublish({ phase: 'saving', message: '', conflict: false, siteUrl: '' });
  o.setServerErrors({});
  const result = routeId
    ? await api.save(collection.name, routeId, { ...payload, sha: state.sha })
    : await api.create(collection.name, payload);
  if (!result.ok) return publishFailed(o, result);
  o.setOriginal(snapshot);
  o.setSha(result.data?.sha ?? null);
  if (!routeId && result.data?.id) {
    o.createdRef.current = result.data.id;
    o.onCreated?.(result.data.id);
  }
  o.stopRef.current = watchPublish({
    getStatus: () => api.status(),
    commit: result.data?.commit,
    onPhase: (phase, status) => o.setPublish((p) => ({ ...p, phase, siteUrl: status?.siteUrl ?? p.siteUrl })),
  });
}

function publishFailed(o, result) {
  if (result.status === 409) {
    return o.setPublish({ phase: null, message: '', conflict: true, siteUrl: '' });
  }
  if (result.status === 422) {
    const fieldErrors = serverFieldErrors(result.data);
    o.setServerErrors(fieldErrors);
    o.setShowAll(true);
    const fieldBased = Object.keys(fieldErrors).length > 0;
    const message = fieldBased ? 'Popraw zaznaczone pola i opublikuj ponownie.' : result.message;
    return o.setPublish({ phase: null, message, fieldBased, conflict: false, siteUrl: '' });
  }
  return o.setPublish({ phase: null, message: result.message, conflict: false, siteUrl: '' });
}
