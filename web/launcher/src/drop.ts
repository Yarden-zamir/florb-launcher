/**
 * What a drop does to a grid page and the dock. Pure rules, so tests cover them; GridApp.tsx only finds the target
 * under the finger and shows it.
 */
import { addApp, dropAppOnItem, makeRoom, moveInList, moveItem, removeFromFolder, removeItem, tileApps, type GridSize } from './grid';
import { takesApps, type GridItem } from './model';

/**
 * What a long press picked up. An app can come from the grid, a folder or the dock, or from a list of apps outside
 * the layout (the app list of the layout editor), which adds it.
 */
export type DragSource =
  | { readonly from: 'grid'; readonly item: GridItem }
  | { readonly from: 'folder'; readonly folderId: string; readonly packageName: string }
  | { readonly from: 'dock'; readonly packageName: string }
  | { readonly from: 'list'; readonly packageName: string };

export type DropTarget =
  /** The tile's top-left cell. Tiles under it move to the nearest free cells. */
  | { readonly kind: 'cell'; readonly col: number; readonly row: number }
  /** Onto an app (makes a folder) or a folder (joins it). */
  | { readonly kind: 'merge'; readonly itemId: string }
  /** The app's place in the dock after the drop. */
  | { readonly kind: 'dock'; readonly index: number }
  /** Inside the open folder, at this place in its app list. */
  | { readonly kind: 'folder'; readonly index: number }
  | { readonly kind: 'remove' };

export type Layout = { readonly items: ReadonlyArray<GridItem>; readonly dock: ReadonlyArray<string> };

/** The app that the source carries, or null for a folder. */
export function packageOf(source: DragSource): string | null {
  if (source.from === 'grid') {
    return source.item.tile.kind === 'app' ? source.item.tile.packageName : null;
  }
  return source.packageName;
}

/** The layout without the dragged tile. */
export function lift(layout: Layout, source: DragSource): Layout {
  switch (source.from) {
    case 'grid':
      return { ...layout, items: removeItem(layout.items, source.item.id) };
    case 'folder':
      return { ...layout, items: removeFromFolder(layout.items, source.folderId, source.packageName) };
    case 'dock':
      return { ...layout, dock: layout.dock.filter(name => name !== source.packageName) };
    case 'list':
      return layout;
  }
}

/** The w × h of the tile that the source carries on the grid. */
export function sizeOf(source: DragSource): { w: number; h: number } {
  return source.from === 'grid' ? { w: source.item.w, h: source.item.h } : { w: 1, h: 1 };
}

/**
 * The layout after the drop, or null when the drop is not possible there: then nothing changes and the tile goes
 * back. `dockLimit` is the number of dock places.
 */
export function applyDrop(layout: Layout, source: DragSource, target: DropTarget, size: GridSize, dockLimit: number): Layout | null {
  const packageName = packageOf(source);
  switch (target.kind) {
    case 'remove':
      return lift(layout, source);
    case 'dock': {
      if (packageName === null) {
        return null;
      }
      if (source.from === 'dock') {
        return { ...layout, dock: moveInList(layout.dock, layout.dock.indexOf(packageName), target.index) };
      }
      // The dock holds an app once: a second copy goes back instead of taking the place of the first.
      if (layout.dock.length >= dockLimit || layout.dock.includes(packageName)) {
        return null;
      }
      const lifted = lift(layout, source);
      const dock = [...lifted.dock];
      dock.splice(Math.min(target.index, dock.length), 0, packageName);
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
      const apps = moveInList(tile.apps, tile.apps.indexOf(source.packageName), target.index);
      return { ...layout, items: layout.items.map(item => (item.id === folder.id ? { ...item, tile: { ...tile, apps } } : item)) };
    }
    case 'merge': {
      const onto = layout.items.find(item => item.id === target.itemId);
      if (source.from === 'folder' && source.folderId === target.itemId) {
        // Back into the folder that it came from: the app stays where it was.
        return layout;
      }
      if (packageName === null || onto === undefined || !takesApps(onto.tile) || (source.from === 'grid' && source.item.id === target.itemId)) {
        return null;
      }
      // Two copies of one app make no folder, and a folder holds an app once: the dragged copy goes back.
      if (tileApps(onto.tile).includes(packageName)) {
        return null;
      }
      const lifted = lift(layout, source);
      return { ...lifted, items: dropAppOnItem(lifted.items, packageName, target.itemId) };
    }
    case 'cell': {
      const { w, h } = sizeOf(source);
      const rect = { col: target.col, row: target.row, w, h };
      if (source.from === 'grid') {
        const room = makeRoom(layout.items, rect, size, source.item.id);
        const moved = room === null ? null : moveItem(room, source.item.id, target.col, target.row, size);
        return moved === null ? null : { ...layout, items: moved };
      }
      if (packageName === null) {
        return null;
      }
      const lifted = lift(layout, source);
      const room = makeRoom(lifted.items, rect, size);
      const added = room === null ? null : addApp(room, packageName, size, { col: target.col, row: target.row });
      // addApp falls back to the first free cell; a drop must land where the finger is.
      const landed = added?.at(-1);
      return added === null || landed === undefined || landed.col !== target.col || landed.row !== target.row ? null : { ...lifted, items: added };
    }
  }
}
