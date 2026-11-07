/**
 * What a drop does to a grid page and the dock. Pure rules, so tests cover them; GridApp.tsx only finds the target
 * under the finger and shows it.
 */
import { dropOnItem, entryOfItem, fits, itemOfEntry, makeRoom, moveInList, moveItem, removeFromFolder, removeItem, type GridSize } from './grid';
import { isIconTile, takesTiles, type DockEntry, type GridItem, type IconTile } from './model';

/**
 * What a long press picked up. A tile of one cell can come from the grid, a folder or the dock, or from a list
 * outside the layout (the recent apps, the app list of the layout editor), which adds a copy with a new id.
 */
export type DragSource =
  | { readonly from: 'grid'; readonly item: GridItem }
  | { readonly from: 'folder'; readonly folderId: string; readonly entry: DockEntry }
  | { readonly from: 'dock'; readonly entry: DockEntry }
  | { readonly from: 'list'; readonly entry: DockEntry };

export type DropTarget =
  /** The tile's top-left cell. Tiles under it move to the nearest free cells. */
  | { readonly kind: 'cell'; readonly col: number; readonly row: number }
  /** Onto a tile of one cell (makes a folder) or a folder (joins it). */
  | { readonly kind: 'merge'; readonly itemId: string }
  /** The tile's place in the dock after the drop. */
  | { readonly kind: 'dock'; readonly index: number }
  /** Inside the folder that the tile came from (the open folder, or its tile on the grid), at this place in its tile list. */
  | { readonly kind: 'folder'; readonly index: number }
  | { readonly kind: 'remove' };

export type Layout = { readonly items: ReadonlyArray<GridItem>; readonly dock: ReadonlyArray<DockEntry> };

/** The source as an entry of a folder or the dock, or null for a folder, the recent apps or a widget. */
export function entryOf(source: DragSource): DockEntry | null {
  if (source.from === 'grid') {
    return isIconTile(source.item.tile) ? entryOfItem(source.item) : null;
  }
  return source.entry;
}

/** The tile of one cell that the source carries, or null for a folder, the recent apps or a widget. */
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
 * The tiles of the folder `folderId` in the order of the drop, while its own tile drags inside it (target `folder`);
 * null for any other drag. The open folder and the folder tile show this order. `target`: the phone's targets include
 * its drop zones.
 */
export function reorderedTiles(
  drag: { readonly source: DragSource; readonly target: { readonly kind: string } | null; readonly preview: Layout | null },
  folderId: string,
): ReadonlyArray<DockEntry> | null {
  if (drag.target?.kind !== 'folder' || drag.source.from !== 'folder' || drag.source.folderId !== folderId) {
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
 * The layout after the drop, or null when the drop is not possible there: then nothing changes and the tile goes
 * back. `dockLimit` is the number of dock places.
 */
export function applyDrop(layout: Layout, source: DragSource, target: DropTarget, size: GridSize, dockLimit: number): Layout | null {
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
      if (source.from !== 'folder') {
        return null;
      }
      const folder = layout.items.find(item => item.id === source.folderId);
      if (folder === undefined || folder.tile.kind !== 'folder') {
        return null;
      }
      const tile = folder.tile;
      const tiles = moveInList(tile.tiles, indexOfId(tile.tiles, source.entry.id), target.index);
      return { ...layout, items: layout.items.map(item => (item.id === folder.id ? { ...item, tile: { ...tile, tiles } } : item)) };
    }
    case 'merge': {
      if (source.from === 'folder' && source.folderId === target.itemId) {
        // Back into the folder that it came from: the tile stays where it was.
        return layout;
      }
      const onto = layout.items.find(item => item.id === target.itemId);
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
        const room = makeRoom(layout.items, rect, size, source.item.id);
        const moved = room === null ? null : moveItem(room, source.item.id, target.col, target.row, size);
        return moved === null ? null : { ...layout, items: moved };
      }
      if (entry === null) {
        return null;
      }
      const lifted = lift(layout, source);
      const room = makeRoom(lifted.items, rect, size);
      // The drop lands where the finger is, or not at all.
      return room === null || !fits(room, rect, size) ? null : { ...lifted, items: [...room, itemOfEntry(entry, target.col, target.row)] };
    }
  }
}
