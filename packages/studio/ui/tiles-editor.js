// Page editor: the page as a column of tile previews. Click a tile to edit it in the side
// panel (a bottom sheet on phones); add, remove with undo, move with arrows or by dragging.

import { useEffect, useRef, useState } from '../vendor/hooks.js';
import { html } from './html.js';
import { tileType } from '../lib/fields.js';
import { isUnder, pathKey } from '../lib/paths.js';
import { addTile, canAdd, canRemove, followIndex, moveItem, removeAt, selectionAfterRemove, undoRemove } from '../lib/tiles.js';
import { TilePreview } from './tile-previews.js';
import { FieldList } from './fields.js';
import { Icon, tileIcon } from './icons.js';
import { showToast } from './notices.js';

const focusLater = (id) => requestAnimationFrame(() => document.getElementById(id)?.focus());

function tileError(ctx, key) {
  const hit = Object.keys(ctx.errors).find((k) => isUnder(k, key) && ctx.visible(k));
  return hit ? ctx.errors[hit] : '';
}

function TileTools({ index, count, removable, label, onMove, onRemove }) {
  const n = index + 1;
  return html`<div class="st-tile-tools">
    <button type="button" class="st-icon-btn" id=${`tile-up-${index}`} disabled=${index === 0}
      aria-label=${`Przesuń kafelek ${n} (${label}) wyżej`} title="Przesuń wyżej" onClick=${() => onMove(index, index - 1, 'up')}>
      <${Icon} name="up" size=${20} /></button>
    <button type="button" class="st-icon-btn" id=${`tile-down-${index}`} disabled=${index === count - 1}
      aria-label=${`Przesuń kafelek ${n} (${label}) niżej`} title="Przesuń niżej" onClick=${() => onMove(index, index + 1, 'down')}>
      <${Icon} name="down" size=${20} /></button>
    <button type="button" class="st-icon-btn st-icon-danger" disabled=${!removable}
      aria-label=${`Usuń kafelek ${n} (${label})`} title=${removable ? 'Usuń' : 'Strona musi mieć co najmniej jeden kafelek'}
      onClick=${() => onRemove(index)}><${Icon} name="trash" size=${20} /></button>
  </div>`;
}

function TileFrame({ ctx, tile, typeDef, index, count, removable, selected, drag, onOpen, onMove, onRemove }) {
  const label = typeDef?.label ?? 'Kafelek';
  const error = tileError(ctx, pathKey([...ctx.tilesPath, index]));
  const classes = ['st-tile-frame', selected && 'st-tile-selected', error && 'st-tile-invalid',
    drag.over === index && 'st-tile-dropping'].filter(Boolean).join(' ');
  return html`<li class=${classes} draggable="true"
      onDragStart=${(e) => drag.start(e, index)} onDragOver=${(e) => drag.over_(e, index)}
      onDragEnd=${drag.end} onDrop=${(e) => drag.drop(e, index)}>
    <div class="st-tile-bar">
      <span class="st-tile-kind"><span class="st-grip" aria-hidden="true"><${Icon} name="grip" size=${18} /></span>
        <${Icon} name=${tileIcon(typeDef?.icon)} size=${18} /> ${label}</span>
      <${TileTools} index=${index} count=${count} removable=${removable} label=${label} onMove=${onMove} onRemove=${onRemove} />
    </div>
    <button type="button" class="st-tile-open" id=${`tile-open-${index}`} onClick=${() => onOpen(index)}
      aria-label=${`Edytuj kafelek ${index + 1}: ${label}`} aria-expanded=${selected ? 'true' : 'false'}>
      <${TilePreview} tile=${tile} typeDef=${typeDef} />
      <span class="st-tile-edit" aria-hidden="true"><${Icon} name="pencil" size=${16} /> Edytuj</span>
    </button>
    ${error && html`<p class="st-tile-error">${error}</p>`}
  </li>`;
}

function TilePanel({ ctx, field, index, tile, focusKey, onClose, onRemove, removable }) {
  const typeDef = tileType(field, tile?.type);
  const heading = useRef(null);
  // Focus moves in when a tile is opened, not when the open tile is moved.
  useEffect(() => { heading.current?.focus(); }, [focusKey]);
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  return html`<div class="st-panel-backdrop" onClick=${onClose}></div>
  <aside class="st-panel" role="dialog" aria-modal="false" aria-labelledby="st-panel-title" onKeyDown=${onKey}>
    <div class="st-panel-head">
      <h2 class="st-panel-title" id="st-panel-title" tabindex="-1" ref=${heading}>
        Kafelek ${index + 1}: ${typeDef?.label ?? 'nieznany rodzaj'}</h2>
      <button type="button" class="st-btn st-btn-quiet" onClick=${onClose}>Gotowe</button>
    </div>
    <div class="st-panel-body">
      ${typeDef
        ? html`<${FieldList} ctx=${ctx} fields=${typeDef.fields ?? []} path=${[...ctx.tilesPath, index]} value=${tile} />`
        : html`<p class="st-hint">Tego kafelka nie można edytować. Możesz go usunąć.</p>`}
      <button type="button" class="st-link-btn st-danger-text" disabled=${!removable} onClick=${() => onRemove(index)}>
        Usuń ten kafelek</button>
    </div>
  </aside>`;
}

function TypePicker({ field, onPick, onClose }) {
  const first = useRef(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    // Centre it: the fixed publish bar would hide a picker at the very bottom.
    first.current?.closest('.st-type-picker')?.scrollIntoView({ block: 'center' });
  }, []);
  return html`<div class="st-type-picker" role="group" aria-label="Wybierz rodzaj kafelka"
      onKeyDown=${(e) => e.key === 'Escape' && onClose()}>
    <p class="st-label">Jaki kafelek dodać?</p>
    <ul class="st-type-list">${(field.types ?? []).map((t, i) => html`<li key=${t.type}>
      <button type="button" class="st-type-btn" ref=${i === 0 ? first : undefined} onClick=${() => onPick(t)}>
        <${Icon} name=${tileIcon(t.icon)} size=${28} /><span>${t.label}</span></button></li>`)}</ul>
    <button type="button" class="st-link-btn" onClick=${onClose}>Anuluj</button>
  </div>`;
}

function useDrag(onMove) {
  const [state, setState] = useState({ from: null, over: null });
  return {
    over: state.over,
    start: (e, index) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
      setState({ from: index, over: null });
    },
    over_: (e, index) => {
      if (state.from === null) return;
      e.preventDefault();
      if (state.over !== index) setState({ ...state, over: index });
    },
    drop: (e, index) => {
      e.preventDefault();
      if (state.from !== null) onMove(state.from, index);
      setState({ from: null, over: null });
    },
    end: () => setState({ from: null, over: null }),
  };
}

export function TilesEditor({ ctx: parentCtx, field, path, value }) {
  const tiles = Array.isArray(value) ? value : [];
  const ctx = { ...parentCtx, tilesPath: path };
  const [selected, setSelected] = useState(null);
  const [picking, setPicking] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const open = (index) => {
    setSelected(index);
    setPicking(false);
    setFocusKey((k) => k + 1);
    // On phones the sheet covers the lower part: bring the tile to the top so edits stay visible.
    requestAnimationFrame(() => document.getElementById(`tile-open-${index}`)?.closest('.st-tile-frame')
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const close = () => { const was = selected; setSelected(null); if (was !== null) focusLater(`tile-open-${was}`); };
  const move = (from, to, via) => {
    ctx.update(path, (list) => moveItem(list ?? [], from, to));
    setSelected((s) => followIndex(s, from, to));
    if (via) focusLater(`tile-${via}-${to}`);
  };
  const remove = (index) => {
    let removed = null;
    ctx.update(path, (list) => { const r = removeAt(list ?? [], index); removed = r.removed; return r.items; });
    setSelected((s) => selectionAfterRemove(s, index));
    showToast('Usunięto kafelek.', {
      actionLabel: 'Cofnij',
      onAction: () => ctx.update(path, (list) => undoRemove(list ?? [], removed)),
    });
  };
  const add = (typeDef) => {
    const at = selected === null ? tiles.length : selected + 1;
    ctx.set(path, addTile(tiles, typeDef, at).tiles);
    open(at);
  };
  const drag = useDrag(move);
  const removable = canRemove(field, tiles);
  return html`<section class=${`st-tiles${selected !== null ? ' st-tiles-with-panel' : ''}`} aria-label=${field.label}>
    <ol class="st-tile-list">${tiles.map((tile, index) => html`<${TileFrame} key=${index} ctx=${ctx} tile=${tile}
      typeDef=${tileType(field, tile?.type)} index=${index} count=${tiles.length} removable=${removable}
      selected=${selected === index} drag=${drag} onOpen=${open} onMove=${move} onRemove=${remove} />`)}</ol>
    ${tiles.length === 0 && html`<p class="st-empty">Ta strona nie ma jeszcze kafelków. Dodaj pierwszy.</p>`}
    ${ctx.visible(pathKey(path)) && ctx.errors[pathKey(path)] && html`<p class="st-field-error">${ctx.errors[pathKey(path)]}</p>`}
    ${picking
      ? html`<${TypePicker} field=${field} onPick=${add} onClose=${() => setPicking(false)} />`
      : html`<button type="button" class="st-btn st-add-tile" disabled=${!canAdd(field, tiles)} onClick=${() => setPicking(true)}>
          <${Icon} name="plus" size=${20} /> ${canAdd(field, tiles) ? 'Dodaj kafelek' : 'Strona ma już najwięcej kafelków'}</button>`}
    ${selected !== null && tiles[selected] && html`<${TilePanel} ctx=${ctx} field=${field} index=${selected}
      tile=${tiles[selected]} focusKey=${focusKey} onClose=${close} onRemove=${remove} removable=${removable} />`}
  </section>`;
}
