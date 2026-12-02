// Pure operations on tile lists (and any other list): add, remove with undo, move.
// Every function returns new arrays; the input is never changed.

import { newTile } from './fields.js';

export function canAdd(field, items) {
  return field.max === undefined || (items?.length ?? 0) < field.max;
}

export function canRemove(field, items) {
  return field.min === undefined || (items?.length ?? 0) > field.min;
}

export function insertAt(items, item, at = items.length) {
  const index = Math.max(0, Math.min(at, items.length));
  return { items: [...items.slice(0, index), item, ...items.slice(index)], index };
}

export function addTile(tiles, typeDef, at = tiles.length) {
  const { items, index } = insertAt(tiles, newTile(typeDef), at);
  return { tiles: items, index };
}

// Returns the new list plus what undo needs to put the item back where it was.
export function removeAt(items, index) {
  if (index < 0 || index >= items.length) return { items, removed: null };
  const removed = { item: items[index], index };
  return { items: [...items.slice(0, index), ...items.slice(index + 1)], removed };
}

export function undoRemove(items, removed) {
  if (!removed) return items;
  return insertAt(items, removed.item, removed.index).items;
}

export function moveItem(items, from, to) {
  if (from === to || from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const copy = [...items];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

// Where the selection goes after a move, so the side panel keeps showing the same tile.
export function followIndex(selected, from, to) {
  if (selected === null || selected === undefined) return selected;
  if (selected === from) return to;
  if (from < selected && to >= selected) return selected - 1;
  if (from > selected && to <= selected) return selected + 1;
  return selected;
}

// Where the selection goes after removing index `removed`.
export function selectionAfterRemove(selected, removed) {
  if (selected === null || selected === undefined || selected === removed) return null;
  return selected > removed ? selected - 1 : selected;
}
