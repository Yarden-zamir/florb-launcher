import { KEYS, newId, toJson, type FolderTile, type GridItem, type GridSettings, type LauncherData, type Tile } from './model';
import type { Widget } from './widget';
import type { AppEntry, Json, Recents } from './protocol';

/** Pure rules of an app grid: where tiles fit, moving, folders, resizing and making room. No DOM here, so tests cover it. */

export type Rect = { readonly col: number; readonly row: number; readonly w: number; readonly h: number };
export type GridSize = { readonly columns: number; readonly rows: number };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;
}

export function insideGrid(rect: Rect, size: GridSize): boolean {
  return rect.col >= 0 && rect.row >= 0 && rect.col + rect.w <= size.columns && rect.row + rect.h <= size.rows;
}

/** The item that covers the cell, if any. */
export function itemAt(
  items: ReadonlyArray<GridItem>,
  col: number,
  row: number,
  ignoreId?: string,
): GridItem | undefined {
  return items.find(item => item.id !== ignoreId && overlaps(item, { col, row, w: 1, h: 1 }));
}

/** True when the rectangle is inside the grid and covers no item other than `ignoreId`. */
export function fits(
  items: ReadonlyArray<GridItem>,
  rect: Rect,
  size: GridSize,
  ignoreId?: string,
): boolean {
  return insideGrid(rect, size) && !items.some(item => item.id !== ignoreId && overlaps(item, rect));
}

/** The first free top-left cell for a w × h tile, row by row. */
export function firstFree(
  items: ReadonlyArray<GridItem>,
  w: number,
  h: number,
  size: GridSize,
): { col: number; row: number } | null {
  for (let row = 0; row + h <= size.rows; row++) {
    for (let col = 0; col + w <= size.columns; col++) {
      if (fits(items, { col, row, w, h }, size)) {
        return { col, row };
      }
    }
  }
  return null;
}

/** Moves an item. Returns null when it does not fit there. */
export function moveItem(
  items: ReadonlyArray<GridItem>,
  id: string,
  col: number,
  row: number,
  size: GridSize,
): GridItem[] | null {
  const item = items.find(candidate => candidate.id === id);
  if (item === undefined || !fits(items, { col, row, w: item.w, h: item.h }, size, id)) {
    return null;
  }
  return items.map(candidate => (candidate.id === id ? { ...candidate, col, row } : candidate));
}

/** Resizes a folder, the recent apps or a widget from the top-left cell. Returns null when the size does not fit or the item is an app. */
export function resizeItem(
  items: ReadonlyArray<GridItem>,
  id: string,
  w: number,
  h: number,
  size: GridSize,
): GridItem[] | null {
  const item = items.find(candidate => candidate.id === id);
  if (item === undefined || item.tile.kind === 'app' || w < 1 || h < 1) {
    return null;
  }
  if (!fits(items, { col: item.col, row: item.row, w, h }, size, id)) {
    return null;
  }
  return items.map(candidate => (candidate.id === id ? { ...candidate, w, h } : candidate));
}

/** Places a new app tile at the cell, or at the first free cell. Returns null when the grid is full. */
export function addApp(
  items: ReadonlyArray<GridItem>,
  packageName: string,
  size: GridSize,
  at?: { col: number; row: number },
): GridItem[] | null {
  const cell =
    at !== undefined && fits(items, { ...at, w: 1, h: 1 }, size) ? at : firstFree(items, 1, 1, size);
  if (cell === null) {
    return null;
  }
  return [...items, { id: newId('app'), ...cell, w: 1, h: 1, tile: { kind: 'app', packageName } }];
}

/**
 * Drops an app on another tile: on an app it makes a folder of both at the target's place, on a folder it joins the
 * folder. The dragged tile, if it was on this grid, leaves its old place.
 */
export function dropAppOnItem(
  items: ReadonlyArray<GridItem>,
  packageName: string,
  targetId: string,
  draggedId?: string,
): GridItem[] {
  const rest = items.filter(item => item.id !== draggedId);
  return rest.map(item => {
    if (item.id !== targetId) {
      return item;
    }
    if (item.tile.kind === 'app') {
      if (item.tile.packageName === packageName) {
        return item;
      }
      // A new kind of tile: the app's gestures do not carry over.
      return {
        id: newId('folder'),
        col: item.col,
        row: item.row,
        w: item.w,
        h: item.h,
        tile: { kind: 'folder', name: 'Folder', apps: [item.tile.packageName, packageName], overflow: 'preview' },
      };
    }
    if (item.tile.kind !== 'folder') {
      throw new TypeError(`An app cannot drop on a ${item.tile.kind} tile (applyDrop refuses it)`);
    }
    return item.tile.apps.includes(packageName)
      ? item
      : { ...item, tile: { ...item.tile, apps: [...item.tile.apps, packageName] } };
  });
}

/** Takes an app out of a folder. A folder with one app left becomes that app; an empty folder goes away. */
export function removeFromFolder(
  items: ReadonlyArray<GridItem>,
  folderId: string,
  packageName: string,
): GridItem[] {
  return items.flatMap(item => {
    if (item.id !== folderId || item.tile.kind !== 'folder') {
      return [item];
    }
    const apps = item.tile.apps.filter(app => app !== packageName);
    if (apps.length === 0) {
      return [];
    }
    if (apps.length === 1) {
      return [{ id: item.id, col: item.col, row: item.row, w: 1, h: 1, tile: { kind: 'app', packageName: apps[0] } as Tile }];
    }
    return [{ ...item, tile: { ...item.tile, apps } }];
  });
}

export function removeItem(items: ReadonlyArray<GridItem>, id: string): GridItem[] {
  return items.filter(item => item.id !== id);
}

export function updateFolder(
  items: ReadonlyArray<GridItem>,
  folderId: string,
  change: (tile: FolderTile) => FolderTile,
): GridItem[] {
  return items.map(item =>
    item.id === folderId && item.tile.kind === 'folder' ? { ...item, tile: change(item.tile) } : item,
  );
}

/** The apps that a tile places on the grid. The recent apps place none: they only show apps. */
export function tileApps(tile: Tile): ReadonlyArray<string> {
  switch (tile.kind) {
    case 'app':
      return [tile.packageName];
    case 'folder':
      return tile.apps;
    case 'recents':
    case 'widget':
      return [];
  }
}

/** `tile` at the first free place `h` rows high, as wide as fits up to the full width, or null when none is free. */
function addWide(items: ReadonlyArray<GridItem>, size: GridSize, tile: Tile, h: number): GridItem[] | null {
  for (let w = size.columns; w >= 1; w--) {
    const cell = firstFree(items, w, h, size);
    if (cell !== null) {
      return [...items, { id: newId(tile.kind), ...cell, w, h, tile }];
    }
  }
  return null;
}

/** A full-width row of recent apps at the first free row, or null when no row is free. */
export function addRecents(items: ReadonlyArray<GridItem>, size: GridSize): GridItem[] | null {
  return addWide(items, size, { kind: 'recents' }, 1);
}

/** A widget tile two rows high at the first free place, else one row high, or null when no row is free. */
export function addWidget(items: ReadonlyArray<GridItem>, size: GridSize, widget: Widget): GridItem[] | null {
  return addWide(items, size, { kind: 'widget', widget }, 2) ?? addWide(items, size, { kind: 'widget', widget }, 1);
}

/** Every package name on a grid, in folders too. */
export function packagesOn(items: ReadonlyArray<GridItem>): Set<string> {
  return new Set(items.flatMap(item => tileApps(item.tile)));
}

/** Keeps the items that fit a smaller grid. Items that no longer fit move to free cells, or go away when none is left. */
/**
 * The data keys to write for new grid settings. A smaller grid moves the tiles of every grid pane that no longer fit,
 * and shortens the dock. The phone writes them through the bridge (data.ts), the layout editor into the layout.
 */
export function gridSettingsEntries(data: LauncherData, grid: GridSettings): Record<string, Json> {
  const entries: Record<string, Json> = { [KEYS.grid]: toJson(grid) };
  if (grid.columns !== data.grid.columns || grid.rows !== data.grid.rows) {
    const size = { columns: grid.columns, rows: grid.rows };
    for (const [paneId, pane] of Object.entries(data.panes)) {
      entries[KEYS.pane(paneId)] = toJson({ items: fitToSize(pane.items, size) });
    }
    entries[KEYS.dock] = toJson(data.dock.slice(0, grid.columns));
  }
  return entries;
}

export function fitToSize(items: ReadonlyArray<GridItem>, size: GridSize): GridItem[] {
  const kept: GridItem[] = [];
  const homeless: GridItem[] = [];
  for (const item of items) {
    (fits(kept, item, size) ? kept : homeless).push(item);
  }
  for (const item of homeless) {
    const w = Math.min(item.w, size.columns);
    const h = Math.min(item.h, size.rows);
    const cell = firstFree(kept, w, h, size) ?? firstFree(kept, 1, 1, size);
    if (cell !== null) {
      const fitsFull = fits(kept, { ...cell, w, h }, size);
      kept.push({ ...item, ...cell, w: fitsFull ? w : 1, h: fitsFull ? h : 1 });
    }
  }
  return kept;
}

/** The free top-left cell for a w × h tile that is nearest to `from` (steps along rows and columns). */
function nearestFree(items: ReadonlyArray<GridItem>, from: Rect, size: GridSize): { col: number; row: number } | null {
  let best: { col: number; row: number; distance: number } | null = null;
  for (let row = 0; row + from.h <= size.rows; row++) {
    for (let col = 0; col + from.w <= size.columns; col++) {
      const distance = Math.abs(col - from.col) + Math.abs(row - from.row);
      if ((best === null || distance < best.distance) && fits(items, { col, row, w: from.w, h: from.h }, size)) {
        best = { col, row, distance };
      }
    }
  }
  return best === null ? null : { col: best.col, row: best.row };
}

/**
 * Makes `rect` free for a dropped tile: every other tile under it moves to the nearest free place. The tile that
 * moves (`movingId`, when it comes from this grid) does not count, so its old place is free. Returns the items with
 * the moved tiles (the moving tile unchanged), or null when a tile finds no place or `rect` leaves the grid.
 */
export function makeRoom(
  items: ReadonlyArray<GridItem>,
  rect: Rect,
  size: GridSize,
  movingId?: string,
): GridItem[] | null {
  if (!insideGrid(rect, size)) {
    return null;
  }
  const others = items.filter(item => item.id !== movingId);
  const displaced = others.filter(item => overlaps(item, rect));
  if (displaced.length === 0) {
    return [...items];
  }
  const reserved: GridItem = { id: '', ...rect, tile: { kind: 'app', packageName: '' } };
  const placed: GridItem[] = [reserved, ...others.filter(item => !overlaps(item, rect))];
  const moved = new Map<string, GridItem>();
  for (const item of displaced) {
    const spot = nearestFree(placed, item, size);
    if (spot === null) {
      return null;
    }
    const next = { ...item, ...spot };
    placed.push(next);
    moved.set(item.id, next);
  }
  return items.map(item => moved.get(item.id) ?? item);
}

/** Moves the entry at `from` to `to` in a list. Out-of-range indexes clamp to the list. */
export function moveInList<T>(list: ReadonlyArray<T>, from: number, to: number): T[] {
  if (from < 0 || from >= list.length) {
    throw new RangeError(`No entry at ${from}`);
  }
  const next = [...list];
  const [entry] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, entry);
  return next;
}

export type FolderLayout = {
  /** Icon slots per row and per column inside the folder. */
  readonly columns: number;
  readonly rows: number;
  readonly slotW: number;
  readonly slotH: number;
  readonly icon: number;
  /** Apps shown as full icons. With `preview`, the rest go into a 2 × 2 grid in the last spot. */
  readonly shown: number;
  readonly preview: boolean;
};

/**
 * How a folder of w × h cells lays out its apps. It packs icons a little smaller than on the grid, so a 2 × 2
 * folder fits about 3 × 3 icons. `vertical` and `horizontal` keep one fixed side and scroll the other.
 */
export function folderLayout(
  innerW: number,
  innerH: number,
  iconSize: number,
  appCount: number,
  overflow: 'preview' | 'horizontal' | 'vertical',
): FolderLayout {
  const wanted = Math.max(24, Math.round(iconSize * 0.82));
  const gap = Math.max(6, Math.round(wanted * 0.15));
  // Round, not floor: a folder two cells wide holds three icons, slightly smaller, like common launchers.
  const columns = Math.max(1, Math.round(innerW / (wanted + gap)));
  const rows = Math.max(1, Math.round(innerH / (wanted + gap)));
  // Whole pixels, so a row of slots never adds up to a hair more than the width and wraps.
  const slotW = Math.floor(innerW / columns);
  const slotH = Math.floor(innerH / rows);
  const icon = Math.max(20, Math.min(wanted, slotW - gap, slotH - gap));
  const capacity = columns * rows;
  if (overflow !== 'preview' || appCount <= capacity) {
    return { columns, rows, slotW, slotH, icon, shown: appCount, preview: false };
  }
  return { columns, rows, slotW, slotH, icon, shown: capacity - 1, preview: true };
}

/** The recent apps that a tile shows: installed, not hidden, newest first, at most `count`. */
export function recentApps(recents: Recents, apps: ReadonlyMap<string, AppEntry>, count: number): AppEntry[] {
  return recents.apps.flatMap(packageName => {
    const app = apps.get(packageName);
    return app === undefined || app.hidden ? [] : [app];
  }).slice(0, count);
}
