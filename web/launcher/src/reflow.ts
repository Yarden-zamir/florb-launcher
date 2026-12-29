/**
 * What a change of columns or rows does to the grids and the dock (README R42). Pure rules, so tests cover them.
 *
 * 1. Every item that still fits keeps its column and row, counted from the top left. The dock stays at the bottom.
 * 2. An item that does not fit moves to the free place nearest to its old place (fewest steps along rows and columns;
 *    a tie goes to the place that comes first, row by row). Items move in reading order of their old places.
 * 3. A folder, the recent apps or a widget shrinks only when it fits nowhere at its size: the largest size that fits,
 *    at the free place nearest to its old place.
 * 4. Items that fit nowhere, also at 1 × 1, go into a folder "Overflow" in the bottom-right cell (a tile alone stays a
 *    tile there). The item that was in that cell moves by rule 2. A folder in Overflow gives its tiles; a widget or
 *    the recent apps that fit nowhere stay out until the grid grows. Dock tiles past the new column count go into the
 *    Overflow folder of Home.
 * 5. Every size comes from the layout before the first change (`ReflowBase`), so a return to that size gives that
 *    layout back exactly. Any other change of the layout makes the current layout the new base.
 */
import { entryOfItem, fits, insideGrid, itemOfEntry, nearestFree, overlaps, pinnedIds, type GridSize } from './grid';
import { KEYS, isIconTile, toJson, type DockEntry, type GridItem, type GridSettings, type LauncherData, type ReflowBase } from './model';
import type { Json } from './protocol';

export const OVERFLOW_NAME = 'Overflow';
const OVERFLOW_ID = 'overflow';

type Placement = { readonly placed: GridItem[]; readonly homeless: GridItem[] };

/** Sizes from the item's own size down to 1 × 1, largest area first; on a tie the wider one first. */
function shrinkSizes(item: GridItem, size: GridSize): Array<{ w: number; h: number }> {
  const sizes: Array<{ w: number; h: number }> = [];
  for (let w = Math.min(item.w, size.columns); w >= 1; w--) {
    for (let h = Math.min(item.h, size.rows); h >= 1; h--) {
      sizes.push({ w, h });
    }
  }
  return sizes.sort((a, b) => b.w * b.h - a.w * a.h || b.w - a.w);
}

function place(items: ReadonlyArray<GridItem>, size: GridSize, reserved: GridItem | null): Placement {
  const placed: GridItem[] = reserved === null ? [] : [reserved];
  const moving: GridItem[] = [];
  // Tiles that overlap (README R77) keep their place first, while it is inside the grid; the others go around them.
  const pinned = pinnedIds(items);
  const stays = (item: GridItem) => pinned.has(item.id) && insideGrid(item, size) && (reserved === null || !overlaps(item, reserved));
  for (const item of items.filter(stays)) {
    placed.push(item);
  }
  for (const item of items.filter(candidate => !stays(candidate))) {
    (fits(placed, item, size) ? placed : moving).push(item);
  }
  const homeless: GridItem[] = [];
  const readingOrder = [...moving].sort((a, b) => a.row - b.row || a.col - b.col);
  for (const item of readingOrder) {
    const spot = shrinkSizes(item, size).reduce<GridItem | null>((found, { w, h }) => {
      if (found !== null) {
        return found;
      }
      const cell = nearestFree(placed, { col: item.col, row: item.row, w, h }, size);
      return cell === null ? null : { ...item, ...cell, w, h };
    }, null);
    if (spot === null) {
      homeless.push(item);
    } else {
      placed.push(spot);
    }
  }
  return { placed: placed.filter(item => item !== reserved), homeless };
}

/** A free id for the Overflow folder. It is the same for the same items, so a computed layout compares equal. */
function overflowId(items: ReadonlyArray<GridItem>): string {
  const taken = new Set(items.map(item => item.id));
  let id = OVERFLOW_ID;
  for (let next = 2; taken.has(id); next++) {
    id = `${OVERFLOW_ID}-${next}`;
  }
  return id;
}

/** The tiles of one cell that homeless items give to Overflow: a folder gives its tiles; a widget or the recent apps none. */
function entriesOf(homeless: ReadonlyArray<GridItem>): DockEntry[] {
  return homeless.flatMap(item => (item.tile.kind === 'folder' ? item.tile.tiles : isIconTile(item.tile) && item.tile.kind !== 'unknown' ? [entryOfItem(item)] : []));
}

/** The items of one grid at a new size (rules 1 to 4). `extra` also goes into Overflow: the dock tiles that left. */
export function reflowItems(items: ReadonlyArray<GridItem>, size: GridSize, extra: ReadonlyArray<DockEntry> = []): GridItem[] {
  const order = new Map(items.map((item, index) => [item.id, index]));
  const inOrder = (placed: ReadonlyArray<GridItem>) => [...placed].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  const first = place(items, size, null);
  if (entriesOf(first.homeless).length + extra.length === 0) {
    return inOrder(first.placed);
  }
  const corner = { col: size.columns - 1, row: size.rows - 1, w: 1, h: 1 };
  const reserved: GridItem = { id: '', ...corner, tile: { kind: 'app', packageName: '' } };
  const second = place(items, size, reserved);
  const placed = inOrder(second.placed);
  const tiles = [...entriesOf(second.homeless), ...extra];
  const [single] = tiles;
  if (tiles.length === 1 && single !== undefined) {
    return [...placed, itemOfEntry(single, corner.col, corner.row)];
  }
  const id = overflowId([...items, ...tiles.map(entry => itemOfEntry(entry, 0, 0))]);
  return [...placed, { id, ...corner, tile: { kind: 'folder', name: OVERFLOW_NAME, tiles, overflow: 'preview' } }];
}

export type Reflowed = { readonly panes: Readonly<Record<string, ReadonlyArray<GridItem>>>; readonly dock: ReadonlyArray<DockEntry> };

/**
 * The grids and the dock at a new size. Dock tiles past the column count go into the Overflow folder of the grid
 * `dockPane`; with no such grid, only the base keeps them.
 */
export function reflow(base: ReflowBase, size: GridSize, dockPane: string | null): Reflowed {
  const dockExtras = base.dock.slice(size.columns);
  const paneIds = new Set(Object.keys(base.panes));
  if (dockPane !== null && dockExtras.length > 0) {
    paneIds.add(dockPane);
  }
  const panes: Record<string, ReadonlyArray<GridItem>> = {};
  for (const paneId of paneIds) {
    panes[paneId] = reflowItems(base.panes[paneId] ?? [], size, paneId === dockPane ? dockExtras : []);
  }
  return { panes, dock: base.dock.slice(0, size.columns) };
}

/** True for two JSON values with the same content, in any key order. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, index) => sameJson(entry, b[index]));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const keysA = Object.keys(a).filter(key => (a as Record<string, unknown>)[key] !== undefined);
  const keysB = Object.keys(b).filter(key => (b as Record<string, unknown>)[key] !== undefined);
  return keysA.length === keysB.length && keysA.every(key => sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** True when the layout is still what `base` gives at `size`: no other change came after the last change of size. */
function stillFrom(base: ReflowBase, data: LauncherData, size: GridSize, dockPane: string | null): boolean {
  const expected = reflow(base, size, dockPane);
  const paneIds = new Set([...Object.keys(expected.panes), ...Object.keys(data.panes)]);
  return sameJson(expected.dock, data.dock) && [...paneIds].every(paneId => sameJson(expected.panes[paneId] ?? [], data.panes[paneId]?.items ?? []));
}

/** The grid that takes the dock apps that do not fit: Home when it has grid data, else the first grid by id. */
function dockPaneOf(data: LauncherData, homeId: string | null): string | null {
  if (homeId !== null && data.panes[homeId] !== undefined) {
    return homeId;
  }
  return Object.keys(data.panes).sort()[0] ?? null;
}

/**
 * The data keys to write for new grid settings. A new column or row count moves the tiles of every grid pane and the
 * dock by the rules above, and keeps the base in `reflow` (null removes it: the layout is the base again). The phone
 * writes them through the bridge (data.ts), the layout editor into the layout. `homeId`: the pane at 0, 0.
 */
export function gridSettingsEntries(data: LauncherData, grid: GridSettings, homeId: string | null): Record<string, Json> {
  const entries: Record<string, Json> = { [KEYS.grid]: toJson(grid) };
  const before = { columns: data.grid.columns, rows: data.grid.rows };
  const size = { columns: grid.columns, rows: grid.rows };
  if (size.columns === before.columns && size.rows === before.rows) {
    return entries;
  }
  const dockPane = dockPaneOf(data, homeId);
  const base: ReflowBase =
    data.reflow !== null && stillFrom(data.reflow, data, before, dockPane)
      ? data.reflow
      : { ...before, panes: Object.fromEntries(Object.entries(data.panes).map(([paneId, pane]) => [paneId, pane.items])), dock: data.dock };
  const next = reflow(base, size, dockPane);
  for (const [paneId, items] of Object.entries(next.panes)) {
    entries[KEYS.pane(paneId)] = toJson({ ...data.panes[paneId], items });
  }
  entries[KEYS.dock] = toJson(next.dock);
  entries[KEYS.reflow] = size.columns === base.columns && size.rows === base.rows ? null : toJson(base);
  return entries;
}
