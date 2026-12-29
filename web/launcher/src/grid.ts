import { isIconTile, newId, type DockEntry, type DynamicFolderTile, type FolderTile, type GridItem, type IconTile, type Tile } from './model';
import { DEFAULT_GLANCE } from './glance';
import type { Preset } from './rules/presets';
import type { Widget } from './widget';

/** Pure rules of an app grid: where tiles fit, moving, folders, resizing and making room. No DOM here, so tests cover it. */

export type Rect = { readonly col: number; readonly row: number; readonly w: number; readonly h: number };
export type GridSize = { readonly columns: number; readonly rows: number };
/** Anything with an id that takes cells: a grid item, or a box of an Android widget pane (src/appWidgetGrid.ts). */
export type Placed = Rect & { readonly id: string };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;
}

export function insideGrid(rect: Rect, size: GridSize): boolean {
  return rect.col >= 0 && rect.row >= 0 && rect.col + rect.w <= size.columns && rect.row + rect.h <= size.rows;
}

/** A widget or a portal: with Allow overlap, it shares cells with other tiles (README R77). */
export function sharesCells(tile: Tile): boolean {
  return tile.kind === 'widget' || tile.kind === 'portal';
}

/** True when two tiles may cover the same cells with Allow overlap: one of them is a widget or a portal. */
export function mayOverlap(a: Tile, b: Tile): boolean {
  return sharesCells(a) || sharesCells(b);
}

/** True when `rect` is inside the grid and each item under it, other than `ignoreId`, may overlap `tile`. */
export function fitsOver(items: ReadonlyArray<GridItem>, rect: Rect, size: GridSize, tile: Tile, ignoreId?: string): boolean {
  return insideGrid(rect, size) && items.every(item => item.id === ignoreId || !overlaps(item, rect) || mayOverlap(tile, item.tile));
}

/** The items that overlap another item. They are pinned: a drop or a change of columns or rows never pushes them (README R77). */
export function pinnedIds(items: ReadonlyArray<GridItem>): Set<string> {
  const pinned = new Set<string>();
  items.forEach((item, index) => {
    for (const other of items.slice(index + 1)) {
      if (overlaps(item, other)) {
        pinned.add(item.id);
        pinned.add(other.id);
      }
    }
  });
  return pinned;
}

export const LAYER_MOVES = ['front', 'forward', 'backward', 'back'] as const;
export type LayerMove = (typeof LAYER_MOVES)[number];

/**
 * The list with `id` moved in the order of layers: on top (`front`), one up, one down, or at the bottom (`back`). The
 * last item draws on top. A grid with Allow overlap (README R77) and a canvas (README R75) use it.
 */
export function layered<T extends { readonly id: string }>(items: ReadonlyArray<T>, id: string, move: LayerMove): T[] {
  const from = items.findIndex(item => item.id === id);
  if (from === -1) {
    return [...items];
  }
  const rest = items.filter(item => item.id !== id);
  const to = { front: rest.length, forward: Math.min(rest.length, from + 1), backward: Math.max(0, from - 1), back: 0 }[move];
  return [...rest.slice(0, to), items[from], ...rest.slice(to)];
}

/** The items in the order that they draw: portals first, because the pane of a portal shows behind the page (README R77). */
export function drawOrder<T extends { readonly tile: { readonly kind: string } }>(items: ReadonlyArray<T>): T[] {
  return [...items.filter(item => item.tile.kind === 'portal'), ...items.filter(item => item.tile.kind !== 'portal')];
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
  items: ReadonlyArray<Placed>,
  rect: Rect,
  size: GridSize,
  ignoreId?: string,
): boolean {
  return insideGrid(rect, size) && !items.some(item => item.id !== ignoreId && overlaps(item, rect));
}

/** The first free top-left cell for a w × h tile, row by row. */
export function firstFree(
  items: ReadonlyArray<Placed>,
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
  overlap = false,
): GridItem[] | null {
  const item = items.find(candidate => candidate.id === id);
  const rect = { col, row, w: item?.w ?? 1, h: item?.h ?? 1 };
  if (item === undefined || !(overlap ? fitsOver(items, rect, size, item.tile, id) : fits(items, rect, size, id))) {
    return null;
  }
  const moved = items.map(candidate => (candidate.id === id ? { ...candidate, col, row } : candidate));
  // With Allow overlap, a tile that lands on others goes on top of them (README R77).
  return overlap ? layered(moved, id, 'front') : moved;
}

/** Resizes a folder, the recent apps or a widget from the top-left cell. Returns null when the size does not fit or the item is a tile of one cell. */
export function resizeItem(
  items: ReadonlyArray<GridItem>,
  id: string,
  w: number,
  h: number,
  size: GridSize,
  overlap = false,
): GridItem[] | null {
  const item = items.find(candidate => candidate.id === id);
  if (item === undefined || isIconTile(item.tile) || w < 1 || h < 1) {
    return null;
  }
  const rect = { col: item.col, row: item.row, w, h };
  if (!(overlap ? fitsOver(items, rect, size, item.tile, id) : fits(items, rect, size, id))) {
    return null;
  }
  return items.map(candidate => (candidate.id === id ? { ...candidate, w, h } : candidate));
}

/** Places a new tile of one cell at the cell, or at the first free cell. Returns null when the grid is full. */
export function addTile(
  items: ReadonlyArray<GridItem>,
  tile: IconTile,
  size: GridSize,
  at?: { col: number; row: number },
): GridItem[] | null {
  const cell =
    at !== undefined && fits(items, { ...at, w: 1, h: 1 }, size) ? at : firstFree(items, 1, 1, size);
  if (cell === null) {
    return null;
  }
  return [...items, { id: newId(tile.kind), ...cell, w: 1, h: 1, tile }];
}

/** The tile of one cell as an entry of a folder or the dock: it keeps its id, gestures and icon scale. */
export function entryOfItem(item: GridItem): DockEntry {
  if (!isIconTile(item.tile)) {
    throw new TypeError(`A ${item.tile.kind} cannot go into a folder or the dock`);
  }
  const placeFields = ['col', 'row', 'w', 'h'];
  return { ...(Object.fromEntries(Object.entries(item).filter(([field]) => !placeFields.includes(field))) as DockEntry), tile: item.tile };
}

/** An entry of a folder or the dock as a grid item of one cell at a cell. */
export function itemOfEntry(entry: DockEntry, col: number, row: number): GridItem {
  return { ...entry, col, row, w: 1, h: 1 };
}

/**
 * Drops a tile of one cell on another tile: on a tile of one cell it makes a folder of both at the target's place, on
 * a folder it joins the folder. Both tiles keep their ids, gestures and icon scales inside the folder.
 */
export function dropOnItem(items: ReadonlyArray<GridItem>, entry: DockEntry, targetId: string): GridItem[] {
  return items.map(item => {
    if (item.id !== targetId) {
      return item;
    }
    if (isIconTile(item.tile)) {
      // A new tile: the gestures of the target go with it into the folder.
      return {
        id: newId('folder'),
        col: item.col,
        row: item.row,
        w: item.w,
        h: item.h,
        tile: { kind: 'folder', name: 'Folder', tiles: [entryOfItem(item), entry], overflow: 'preview' },
      };
    }
    if (item.tile.kind !== 'folder') {
      throw new TypeError(`A tile cannot drop on a ${item.tile.kind} tile (applyDrop refuses it)`);
    }
    return { ...item, tile: { ...item.tile, tiles: [...item.tile.tiles, entry] } };
  });
}

/** Takes a tile out of a folder. A folder with one tile left becomes that tile; an empty folder goes away. */
export function removeFromFolder(items: ReadonlyArray<GridItem>, folderId: string, entryId: string): GridItem[] {
  return items.flatMap(item => {
    if (item.id !== folderId || item.tile.kind !== 'folder') {
      return [item];
    }
    const tiles = item.tile.tiles.filter(entry => entry.id !== entryId);
    const [last] = tiles;
    if (last === undefined) {
      return [];
    }
    if (tiles.length === 1) {
      return [itemOfEntry(last, item.col, item.row)];
    }
    return [{ ...item, tile: { ...item.tile, tiles } }];
  });
}

/** The app with a new icon scale (README R41); no `iconScale` key at 1. A grid item or a dock entry. */
export function withIconScale<T extends GridItem | DockEntry>(item: T, scale: number): T {
  if (item.tile.kind !== 'app') {
    throw new TypeError(`Only an app has an icon scale, not a ${item.tile.kind}`);
  }
  const next: { -readonly [K in keyof T]: T[K] } = { ...item };
  delete next.iconScale;
  return scale === 1 ? next : { ...next, iconScale: scale };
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

/** The grid with the dynamic folder `folderId` changed. */
export function updateDynamic(items: ReadonlyArray<GridItem>, folderId: string, change: (tile: DynamicFolderTile) => DynamicFolderTile): GridItem[] {
  return items.map(item => (item.id === folderId && item.tile.kind === 'dynamic' ? { ...item, tile: change(item.tile) } : item));
}

/**
 * The apps that a tile places on the grid, in folders too. A dynamic folder places none: it only shows apps. A
 * shortcut is not its app: an app with a shortcut on the grid is not on the grid.
 */
export function tileApps(tile: Tile): ReadonlyArray<string> {
  switch (tile.kind) {
    case 'app':
      return [tile.packageName];
    case 'folder':
      return tile.tiles.flatMap(entry => tileApps(entry.tile));
    case 'shortcut':
    case 'contact':
    case 'link':
    case 'dynamic':
    case 'widget':
    case 'portal':
    case 'glance':
    case 'unknown':
      return [];
  }
}

/** The size of a new portal (README R68): 4 × 2 cells, or less on a smaller grid. */
export function portalSize(size: GridSize): { readonly w: number; readonly h: number } {
  return { w: Math.min(4, size.columns), h: Math.min(2, size.rows) };
}

/**
 * A portal of `paneId` at `at` when it fits there, else at the free place nearest to `at`, else at the first free
 * place of a smaller size. Null when the grid has no free cell.
 */
export function addPortal(items: ReadonlyArray<GridItem>, size: GridSize, paneId: string, at: { readonly col: number; readonly row: number }): GridItem[] | null {
  const tile: Tile = { kind: 'portal', paneId };
  const { w, h } = portalSize(size);
  for (let height = h; height >= 1; height--) {
    for (let width = w; width >= 1; width--) {
      const col = Math.max(0, Math.min(at.col, size.columns - width));
      const row = Math.max(0, Math.min(at.row, size.rows - height));
      const spot = nearestFree(items, { col, row, w: width, h: height }, size);
      if (spot !== null) {
        return [...items, { id: newId('portal'), ...spot, w: width, h: height, tile }];
      }
    }
  }
  return null;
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

/** A full-width At a Glance tile (README R74) at the first free row, or null when no row is free. */
export function addGlance(items: ReadonlyArray<GridItem>, size: GridSize): GridItem[] | null {
  return addWide(items, size, DEFAULT_GLANCE, 1);
}

/** A full-width row of a dynamic folder of the preset at the first free row, or null when no row is free. */
export function addDynamic(items: ReadonlyArray<GridItem>, size: GridSize, preset: Preset): GridItem[] | null {
  return addWide(items, size, { kind: 'dynamic', name: preset.name, rule: preset.rule, overflow: 'preview' }, 1);
}

/** A widget tile two rows high at the first free place, else one row high, or null when no row is free. */
export function addWidget(items: ReadonlyArray<GridItem>, size: GridSize, widget: Widget): GridItem[] | null {
  return addWide(items, size, { kind: 'widget', widget }, 2) ?? addWide(items, size, { kind: 'widget', widget }, 1);
}

/** Every package name on a grid, in folders too. */
export function packagesOn(items: ReadonlyArray<GridItem>): Set<string> {
  return new Set(items.flatMap(item => tileApps(item.tile)));
}

/** The free top-left cell for a w × h tile that is nearest to `from` (steps along rows and columns). */
export function nearestFree(items: ReadonlyArray<Placed>, from: Rect, size: GridSize): { col: number; row: number } | null {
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
  /** With Allow overlap (README R77), the tile that lands: tiles that it may overlap stay where they are. */
  over?: Tile,
): GridItem[] | null {
  if (!insideGrid(rect, size)) {
    return null;
  }
  const others = items.filter(item => item.id !== movingId);
  const displaced = others.filter(item => overlaps(item, rect) && (over === undefined || !mayOverlap(over, item.tile)));
  if (displaced.length === 0) {
    return [...items];
  }
  // A pinned tile (one that overlaps another) never moves: the drop cannot land there.
  const pinned = pinnedIds(others);
  if (displaced.some(item => pinned.has(item.id))) {
    return null;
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
  /** Tiles shown as full icons. With `preview`, the rest go into the preview grid in the last spot (README R85). */
  readonly shown: number;
  readonly preview: boolean;
};

/**
 * App slots on one axis of a folder that spans `cells` cells: `floor(cells × density)`, at least `cells`. With 1.5:
 * 1 → 1, 2 → 3, 3 → 4, 4 → 6. Only the span and the density count, never the grid size or the screen (README R40).
 */
export function folderSlots(cells: number, density: number): number {
  if (!Number.isInteger(cells) || cells < 1 || !(density >= 1)) {
    throw new RangeError(`No folder slots for ${cells} cells at density ${density}`);
  }
  return Math.max(cells, Math.floor(cells * density));
}

/**
 * How a folder of w × h cells lays out its apps in its inner box: `folderSlots` per axis, icons as large as the
 * grid icon at most and small enough for the slots. `vertical` and `horizontal` keep these slots and scroll the rest.
 */
export function folderLayout(
  innerW: number,
  innerH: number,
  iconSize: number,
  span: { readonly w: number; readonly h: number },
  density: number,
  count: number,
  overflow: 'preview' | 'horizontal' | 'vertical',
): FolderLayout {
  const columns = folderSlots(span.w, density);
  const rows = folderSlots(span.h, density);
  // Whole pixels, so a row of slots never adds up to a hair more than the width and wraps.
  const slotW = Math.floor(innerW / columns);
  const slotH = Math.floor(innerH / rows);
  const gap = Math.max(4, Math.round(Math.min(slotW, slotH) * 0.16));
  const icon = Math.max(12, Math.min(iconSize, slotW - gap, slotH - gap));
  const capacity = columns * rows;
  if (overflow !== 'preview' || count <= capacity) {
    return { columns, rows, slotW, slotH, icon, shown: count, preview: false };
  }
  return { columns, rows, slotW, slotH, icon, shown: capacity - 1, preview: true };
}
