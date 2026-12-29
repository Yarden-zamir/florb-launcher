/**
 * What a drop does to a grid page and the dock. Pure rules, so tests cover them; GridApp.tsx only finds the target
 * under the finger and shows it.
 */
import { dropOnItem, entryOfItem, fits, fitsOver, itemOfEntry, makeRoom, moveInList, moveItem, removeFromFolder, removeItem, updateDynamic, updateFolder, type GridSize } from './grid';
import { isIconTile, takesTiles, type DockEntry, type GridItem, type IconTile } from './model';
import { withPin } from './rules/rule';

/**
 * What a long press picked up. A tile of one cell can come from the grid, a folder or the dock, or from a list
 * outside the layout (a dynamic folder, the app list of the layout editor), which adds a copy with a new id.
 */
export type DragSource =
  | { readonly from: 'grid'; readonly item: GridItem }
  | { readonly from: 'folder'; readonly folderId: string; readonly entry: DockEntry }
  | { readonly from: 'dock'; readonly entry: DockEntry }
  | { readonly from: 'list'; readonly entry: DockEntry };

export type DropTarget =
  /** The tile's top-left cell. Tiles under it move to the nearest free cells. */
  | { readonly kind: 'cell'; readonly col: number; readonly row: number }
  /** Onto a tile of one cell (makes a folder), a folder (joins it) or a dynamic folder (pins an app, README R70). */
  | { readonly kind: 'merge'; readonly itemId: string }
  /** The tile's place in the dock after the drop. */
  | { readonly kind: 'dock'; readonly index: number }
  /**
   * At this place in the tile list of a folder: the open folder, or the folder tile on the grid that the tile came
   * from. A tile from the same folder moves there; any other tile of one cell goes in there (README R58). In an open
   * dynamic folder the place does not count: an app is pinned last (README R70).
   */
  | { readonly kind: 'folder'; readonly folderId: string; readonly index: number }
  | { readonly kind: 'remove' };

export type Layout = { readonly items: ReadonlyArray<GridItem>; readonly dock: ReadonlyArray<DockEntry> };

/** The source as an entry of a folder or the dock, or null for a tile of more than one cell. */
export function entryOf(source: DragSource): DockEntry | null {
  if (source.from === 'grid') {
    // A tile that this version does not know may be one that no folder takes.
    return isIconTile(source.item.tile) && source.item.tile.kind !== 'unknown' ? entryOfItem(source.item) : null;
  }
  return source.entry;
}

/** The tile of one cell that the source carries, or null for a tile of more than one cell. */
export function iconTileOf(source: DragSource): IconTile | null {
  return entryOf(source)?.tile ?? null;
}

/** The app that the source carries (App info, Uninstall), or null for any other tile. */
export function packageOf(source: DragSource): string | null {
  const tile = iconTileOf(source);
  return tile?.kind === 'app' ? tile.packageName : null;
}

/** The layout without the dragged tile. */
export function lift(layout: Layout, source: DragSource): Layout {
  switch (source.from) {
    case 'grid':
      return { ...layout, items: removeItem(layout.items, source.item.id) };
    case 'folder':
      return { ...layout, items: removeFromFolder(layout.items, source.folderId, source.entry.id) };
    case 'dock':
      return { ...layout, dock: layout.dock.filter(entry => entry.id !== source.entry.id) };
    case 'list':
      return layout;
  }
}

/** The w × h of the tile that the source carries on the grid. */
export function sizeOf(source: DragSource): { w: number; h: number } {
  return source.from === 'grid' ? { w: source.item.w, h: source.item.h } : { w: 1, h: 1 };
}

/**
 * The tiles of the folder `folderId` in the order of the drop, while a tile drags to a place in it (target `folder`);
 * null for any other drag. The open folder and the folder tile show this order, with the dragged tile at its place.
 * `target`: the phone's targets include its drop zones.
 */
export function reorderedTiles(
  drag: { readonly target: { readonly kind: string; readonly folderId?: string } | null; readonly preview: Layout | null },
  folderId: string,
): ReadonlyArray<DockEntry> | null {
  if (drag.target?.kind !== 'folder' || drag.target.folderId !== folderId) {
    return null;
  }
  const folder = drag.preview?.items.find(item => item.id === folderId);
  return folder?.tile.kind === 'folder' ? folder.tile.tiles : null;
}

function indexOfId(list: ReadonlyArray<DockEntry>, id: string): number {
  const index = list.findIndex(entry => entry.id === id);
  if (index < 0) {
    throw new RangeError(`No tile ${id} in the list`);
  }
  return index;
}

/**
 * A drop of `source` on the dynamic folder `folderId` (README R70): the app moves into the folder's pinned apps, last.
 * Null for a tile that is no app, and for a full pinned list. The same layout when the app is pinned already and comes
 * from the dynamic folder itself.
 */
function pinDrop(layout: Layout, source: DragSource, folderId: string): Layout | null {
  const folder = layout.items.find(item => item.id === folderId);
  const tile = iconTileOf(source);
  if (folder?.tile.kind !== 'dynamic' || tile?.kind !== 'app') {
    return null;
  }
  const rule = withPin(folder.tile.rule, tile.packageName);
  if (rule === null) {
    return null;
  }
  const lifted = lift(layout, source);
  return rule === folder.tile.rule && lifted === layout ? layout : { ...lifted, items: updateDynamic(lifted.items, folderId, dynamic => ({ ...dynamic, rule })) };
}

/**
 * The layout after the drop, or null when the drop is not possible there: then nothing changes and the tile goes
 * back. `dockLimit` is the number of dock places.
 */
/** `overlap`: the grid setting Allow overlap (README R77). */
export function applyDrop(layout: Layout, source: DragSource, target: DropTarget, size: GridSize, dockLimit: number, overlap = false): Layout | null {
  const entry = entryOf(source);
  switch (target.kind) {
    case 'remove':
      return lift(layout, source);
    case 'dock': {
      if (entry === null) {
        return null;
      }
      if (source.from === 'dock') {
        return { ...layout, dock: moveInList(layout.dock, indexOfId(layout.dock, entry.id), target.index) };
      }
      if (layout.dock.length >= dockLimit) {
        return null;
      }
      const lifted = lift(layout, source);
      const dock = [...lifted.dock];
      dock.splice(Math.min(target.index, dock.length), 0, entry);
      return { ...lifted, dock };
    }
    case 'folder': {
      const folder = layout.items.find(item => item.id === target.folderId);
      if (folder?.tile.kind === 'dynamic') {
        return pinDrop(layout, source, folder.id);
      }
      if (entry === null || folder === undefined || folder.tile.kind !== 'folder') {
        return null;
      }
      if (source.from === 'folder' && source.folderId === folder.id) {
        const tiles = moveInList(folder.tile.tiles, indexOfId(folder.tile.tiles, source.entry.id), target.index);
        return { ...layout, items: updateFolder(layout.items, folder.id, tile => ({ ...tile, tiles })) };
      }
      // Lifting the last but one tile of another folder can dissolve that folder, never the target.
      const lifted = lift(layout, source);
      const items = updateFolder(lifted.items, folder.id, tile => {
        const tiles = [...tile.tiles];
        tiles.splice(Math.max(0, Math.min(target.index, tiles.length)), 0, entry);
        return { ...tile, tiles };
      });
      return { ...lifted, items };
    }
    case 'merge': {
      if (source.from === 'folder' && source.folderId === target.itemId) {
        // Back into the folder that it came from: the tile stays where it was.
        return layout;
      }
      const onto = layout.items.find(item => item.id === target.itemId);
      if (onto?.tile.kind === 'dynamic') {
        return pinDrop(layout, source, onto.id);
      }
      if (entry === null || onto === undefined || !takesTiles(onto.tile) || (source.from === 'grid' && source.item.id === target.itemId)) {
        return null;
      }
      const lifted = lift(layout, source);
      // Lifting the last but one tile of a folder can dissolve that folder, never the target: it is another item.
      return { ...lifted, items: dropOnItem(lifted.items, entry, target.itemId) };
    }
    case 'cell': {
      const { w, h } = sizeOf(source);
      const rect = { col: target.col, row: target.row, w, h };
      if (source.from === 'grid') {
        const room = makeRoom(layout.items, rect, size, source.item.id, overlap ? source.item.tile : undefined);
        const moved = room === null ? null : moveItem(room, source.item.id, target.col, target.row, size, overlap);
        return moved === null ? null : { ...layout, items: moved };
      }
      if (entry === null) {
        return null;
      }
      const lifted = lift(layout, source);
      const room = makeRoom(lifted.items, rect, size, undefined, overlap ? entry.tile : undefined);
      // The drop lands where the finger is, or not at all. A new item is last, so it is on top.
      const lands = room !== null && (overlap ? fitsOver(room, rect, size, entry.tile) : fits(room, rect, size));
      return room === null || !lands ? null : { ...lifted, items: [...room, itemOfEntry(entry, target.col, target.row)] };
    }
  }
}
