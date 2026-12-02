// Hash routes, so the browser's back button works without server routes:
// #/  #/c/<collection>  #/c/<collection>/<id>  #/c/<collection>/<id>/historia  #/c/<collection>/_nowy

export const NEW_ID = '_nowy';

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

export function parseHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '').replace(/^\/+|\/+$/g, '');
  if (raw === '') return { name: 'home' };
  const parts = raw.split('/').map(decode);
  if (parts.some((p) => !p)) return { name: 'notFound' };
  const [head, collection, id, tail] = parts;
  if (head !== 'c' || !collection) return { name: 'notFound' };
  if (parts.length === 2) return { name: 'list', collection };
  if (parts.length === 3) return id === NEW_ID ? { name: 'new', collection } : { name: 'entry', collection, id };
  if (parts.length === 4 && tail === 'historia' && id !== NEW_ID) return { name: 'history', collection, id };
  return { name: 'notFound' };
}

const enc = encodeURIComponent;

export function href(route) {
  switch (route.name) {
    case 'list':
      return `#/c/${enc(route.collection)}`;
    case 'entry':
      return `#/c/${enc(route.collection)}/${enc(route.id)}`;
    case 'new':
      return `#/c/${enc(route.collection)}/${NEW_ID}`;
    case 'history':
      return `#/c/${enc(route.collection)}/${enc(route.id)}/historia`;
    default:
      return '#/';
  }
}

// Where "Wróć" leads from each screen.
export function parentRoute(route) {
  if (route.name === 'history') return { name: 'entry', collection: route.collection, id: route.id };
  if (route.name === 'entry' || route.name === 'new') return { name: 'list', collection: route.collection };
  if (route.name === 'list' || route.name === 'notFound') return { name: 'home' };
  return null;
}
