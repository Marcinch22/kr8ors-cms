// Small look-alikes of the site's sections, so the page in Studio reads like the real page.
// One template per known tile type, a plain fallback for any other type.

import { html } from './html.js';
import { useMediaUrl } from './media.js';
import { Icon, tileIcon } from './icons.js';

const text = (value) => (typeof value === 'string' ? value : '');

function Placeholder({ children }) {
  return html`<span class="st-pv-placeholder">${children}</span>`;
}

function PreviewImage({ path, className }) {
  const { url } = useMediaUrl(path || null);
  if (url) return html`<img class=${className} src=${url} alt="" />`;
  return html`<span class=${`${className} st-pv-noimg`} aria-hidden="true"><${Icon} name="photo" size=${32} /></span>`;
}

function Hero({ tile }) {
  const { url } = useMediaUrl(tile.image || null);
  const style = url ? { backgroundImage: `linear-gradient(rgb(0 0 0 / 45%), rgb(0 0 0 / 45%)), url("${url}")` } : undefined;
  return html`<div class="st-pv st-pv-hero" style=${style}>
    <p class="st-pv-h1">${text(tile.heading) || html`<${Placeholder}>Nagłówek<//>`}</p>
    ${text(tile.text) && html`<p class="st-pv-lead">${tile.text}</p>`}
    ${text(tile.buttonText) && html`<span class="st-pv-button">${tile.buttonText}</span>`}
  </div>`;
}

function TextImage({ tile }) {
  const left = tile.imageSide === 'left';
  return html`<div class=${`st-pv st-pv-textimage${left ? ' st-pv-left' : ''}`}>
    <${PreviewImage} path=${tile.image} className="st-pv-img" />
    <div class="st-pv-copy">
      <p class="st-pv-h2">${text(tile.heading) || html`<${Placeholder}>Nagłówek<//>`}</p>
      <p class="st-pv-body">${text(tile.text)}</p>
    </div>
  </div>`;
}

function Cards({ tile }) {
  const items = Array.isArray(tile.items) ? tile.items : [];
  return html`<div class="st-pv st-pv-cards">
    <p class="st-pv-h2">${text(tile.heading) || html`<${Placeholder}>Nagłówek<//>`}</p>
    <div class="st-pv-grid">${items.map((item, i) => html`<div class="st-pv-card" key=${i}>
      <p class="st-pv-card-title">${text(item?.title) || html`<${Placeholder}>Nazwa<//>`}</p>
      <p class="st-pv-body">${text(item?.text)}</p>
      ${text(item?.price) && html`<p class="st-pv-price">${item.price}</p>`}
    </div>`)}</div>
  </div>`;
}

function Faq({ tile }) {
  const items = Array.isArray(tile.items) ? tile.items : [];
  return html`<div class="st-pv st-pv-faq">
    <p class="st-pv-h2">${text(tile.heading) || html`<${Placeholder}>Nagłówek<//>`}</p>
    <ul class="st-pv-qa">${items.map((item, i) => html`<li key=${i}>
      <p class="st-pv-q">${text(item?.q) || html`<${Placeholder}>Pytanie<//>`}</p>
      <p class="st-pv-body">${text(item?.a)}</p>
    </li>`)}</ul>
  </div>`;
}

// Unknown tile type: show its first texts and photo, so the editor still recognises it.
function Generic({ tile, typeDef }) {
  const fields = typeDef?.fields ?? [];
  const texts = fields.filter((f) => ['string', 'text'].includes(f.widget)).map((f) => text(tile[f.name])).filter(Boolean);
  const image = fields.find((f) => f.widget === 'image');
  return html`<div class="st-pv st-pv-generic">
    <p class="st-pv-kind"><${Icon} name=${tileIcon(typeDef?.icon)} size=${18} /> ${typeDef?.label ?? 'Kafelek'}</p>
    ${image && tile[image.name] && html`<${PreviewImage} path=${tile[image.name]} className="st-pv-img st-pv-img-small" />`}
    ${texts.slice(0, 2).map((t, i) => html`<p key=${i} class=${i === 0 ? 'st-pv-h2' : 'st-pv-body'}>${t}</p>`)}
  </div>`;
}

const TEMPLATES = { hero: Hero, textImage: TextImage, cards: Cards, faq: Faq };

export function TilePreview({ tile, typeDef }) {
  const Template = TEMPLATES[tile?.type] ?? Generic;
  return html`<${Template} tile=${tile ?? {}} typeDef=${typeDef} />`;
}
