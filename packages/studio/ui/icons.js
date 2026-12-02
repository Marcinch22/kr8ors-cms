// Inline SVG icons (no icon font, no CDN). Keys come from studio.json: collection icons
// page, post, people, search, list; tile icons hero, textImage, cards, faq, tile.

import { html } from './html.js';

const PATHS = {
  page: 'M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7 M9 16h7',
  post: 'M4 5h16v14H4z M8 9h8 M8 13h8 M8 17h5',
  people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6 M16 5.5a3 3 0 0 1 0 5.5 M18 14c2 .8 3 2.6 3 6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M16 16l5 5',
  list: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  hero: 'M3 5h18v14H3z M7 10h10 M9 14h6',
  textImage: 'M3 5h8v14H3z M14 8h7 M14 12h7 M14 16h5',
  cards: 'M3 6h5v12H3z M9.5 6h5v12h-5z M16 6h5v12h-5z',
  faq: 'M12 18h.01 M9 9a3 3 0 1 1 4 2.8c-.6.3-1 .9-1 1.6V14 M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
  tile: 'M4 4h16v16H4z',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
  back: 'M15 5l-7 7 7 7',
  grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
  photo: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15.5 9.5h.01',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  history: 'M3 12a9 9 0 1 0 3-6.7 M3 4v5h5 M12 7v5l3 3',
  pencil: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
};

export function Icon({ name, size = 24, className = '' }) {
  const d = PATHS[name] ?? PATHS.list;
  return html`<svg class=${`st-icon ${className}`} width=${size} height=${size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true" focusable="false">${d.split(' M').map((part, i) =>
      html`<path key=${i} d=${i === 0 ? part : `M${part}`} />`)}</svg>`;
}

export function collectionIcon(key) {
  return ['page', 'post', 'people', 'search', 'list'].includes(key) ? key : 'list';
}

export function tileIcon(key) {
  return ['hero', 'textImage', 'cards', 'faq'].includes(key) ? key : 'tile';
}
