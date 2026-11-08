import { entryOf, sizeOf, type DragSource, type DropTarget, type Layout } from '../drop';
import { folderLayout, insideGrid, itemAt } from '../grid';
import { takesTiles, type GridItem, type GridSettings } from '../model';
import { cellAt, cellBox, dockSlotX, folderBox, folderSlotArea, tileShape, type Metrics } from './metrics';

/** CSS pixels. Not press.ts's `Point`: this file has no DOM types, so the tests and the editor use it. */
type Point = { readonly x: number; readonly y: number };

/**
 * The drop target on the grid or the dock under a point of the grid page (CSS pixels of the page), or null outside
 * the grid. The phone (GridApp.tsx) checks its drop zones and the open folder first; the layout editor (web/editor)
 * its Remove area.
 *
 * - The dock takes a tile of one cell from 4 pixels above its top.
 * - A tile of one cell on the centre of another (45 % of the icon size), or anywhere on a folder or a dynamic folder,
 *   merges (a dynamic folder pins an app, README R70). Widgets and portals take no tile.
 * - A tile from a folder tile of more than one cell, back on that folder tile, moves to the slot under the point.
 * - A folder lands by its top-left corner, where the ghost shows it: `offset` is where the finger holds the tile.
 */
export function gridTarget(m: Metrics, layout: Layout, grid: GridSettings, source: DragSource, offset: Point, at: Point): DropTarget | null {
  const { x, y } = at;
  const entry = entryOf(source);
  if (grid.dockEnabled && y >= m.dockTop - 4 && entry !== null) {
    const others = layout.dock.filter(other => other.id !== entry.id);
    const index = Math.floor((x - dockSlotX(m, others.length + 1, 0)) / m.cellW);
    return { kind: 'dock', index: Math.max(0, Math.min(others.length, index)) };
  }
  if (entry !== null) {
    const { col, row } = cellAt(m, x, y);
    if (!insideGrid({ col, row, w: 1, h: 1 }, grid)) {
      return null;
    }
    const occupant = itemAt(layout.items, col, row, source.from === 'grid' ? source.item.id : undefined);
    if (occupant !== undefined && takesTiles(occupant.tile)) {
      if (occupant.tile.kind === 'folder' || occupant.tile.kind === 'dynamic') {
        const index = occupant.tile.kind === 'folder' && source.from === 'folder' && source.folderId === occupant.id ? folderSlotAt(m, grid, occupant, at) : null;
        return index === null ? { kind: 'merge', itemId: occupant.id } : { kind: 'folder', folderId: occupant.id, index };
      }
      const icon = tileShape(m, grid, cellBox(m, occupant), occupant.tile, occupant.iconScale ?? 1);
      if (Math.hypot(x - (icon.x + icon.width / 2), y - (icon.y + icon.height / 2)) < m.iconSize * 0.45) {
        return { kind: 'merge', itemId: occupant.id };
      }
    }
    return { kind: 'cell', col, row };
  }
  const { w, h } = sizeOf(source);
  const col = Math.round((x - offset.x - m.padX) / m.cellW);
  const row = Math.round((y - offset.y - m.top) / m.cellH);
  return { kind: 'cell', col: Math.max(0, Math.min(grid.columns - w, col)), row: Math.max(0, Math.min(grid.rows - h, row)) };
}

/**
 * The place in the tile list of a folder tile under the point: the slot that it shows there (FolderTile.tsx). Null for a
 * folder of one cell, which shows no slots.
 *
 * Known limit: a folder that scrolls (`horizontal` or `vertical` with more tiles than slots) gives null, because its
 * scroll offset is not in the layout; a drop there leaves the tile in its place. Revisit if a reorder inside such a
 * tile is needed: pass the scroll offset in.
 */
export function folderSlotAt(m: Metrics, grid: GridSettings, folder: GridItem, at: Point): number | null {
  if (folder.tile.kind !== 'folder' || folder.w * folder.h === 1) {
    return null;
  }
  const { tiles, overflow } = folder.tile;
  const area = folderSlotArea(folderBox(cellBox(m, folder), m, grid.showLabels));
  const layout = folderLayout(area.width, area.height, m.iconSize, folder, grid.folderDensity, tiles.length, overflow);
  if (layout.shown === 0 || layout.shown > layout.columns * layout.rows) {
    return null;
  }
  const col = Math.max(0, Math.min(layout.columns - 1, Math.floor((at.x - area.x) / layout.slotW)));
  const row = Math.max(0, Math.min(layout.rows - 1, Math.floor((at.y - area.y) / layout.slotH)));
  // Sideways scrolling fills each column top to bottom; the others fill each row. The preview spot and the empty
  // spots after the last tile take the last tile's place.
  const spot = overflow === 'horizontal' ? col * layout.rows + row : row * layout.columns + col;
  return Math.min(spot, layout.shown - 1);
}
