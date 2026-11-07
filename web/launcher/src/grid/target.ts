import { entryOf, sizeOf, type DragSource, type DropTarget, type Layout } from '../drop';
import { insideGrid, itemAt } from '../grid';
import { takesTiles, type GridSettings } from '../model';
import { cellAt, cellBox, dockSlotX, tileShape, type Metrics } from './metrics';

/** CSS pixels. Not press.ts's `Point`: this file has no DOM types, so the tests and the editor use it. */
type Point = { readonly x: number; readonly y: number };

/**
 * The drop target on the grid or the dock under a point of the grid page (CSS pixels of the page), or null outside
 * the grid. The phone (GridApp.tsx) checks its drop zones and the open folder first; the layout editor (web/editor)
 * its Remove area.
 *
 * - The dock takes a tile of one cell from 4 pixels above its top.
 * - A tile of one cell on the centre of another (45 % of the icon size), or anywhere on a folder, merges. The recent
 *   apps and widgets take no tile.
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
      if (occupant.tile.kind === 'folder') {
        return { kind: 'merge', itemId: occupant.id };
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
