import type { GridItem, GridSettings } from '../model';
import type { Insets } from '../protocol';

/** Where the parts of a grid page sit, in CSS pixels. */
export type Metrics = {
  readonly width: number;
  readonly height: number;
  readonly padX: number;
  readonly top: number;
  readonly cellW: number;
  readonly cellH: number;
  readonly dockTop: number;
  readonly dockH: number;
  /** Height of the drop zones (Remove, App info, Uninstall) at the top while a tile drags. */
  readonly zoneH: number;
  readonly iconSize: number;
};

export function metrics(grid: GridSettings, width: number, height: number, insets: Insets): Metrics {
  const padX = 8;
  // While a tile drags, the drop zones fill the band above the grid. The band ends where the grid starts, so a drop
  // on the top row never lands in Remove, and it is at least 48 pixels tall, also under a short status bar.
  const zoneH = Math.max(insets.top, 40) + 8;
  const top = zoneH;
  const dockH = grid.dockEnabled ? grid.iconSize + 28 : 0;
  const bottom = insets.bottom + 6;
  const gridH = Math.max(1, height - top - dockH - bottom);
  const cellW = (width - padX * 2) / grid.columns;
  const cellH = gridH / grid.rows;
  const dockTop = height - bottom - dockH;
  return {
    width,
    height,
    padX,
    top,
    cellW,
    cellH,
    dockTop,
    dockH,
    zoneH,
    iconSize: Math.max(20, Math.min(grid.iconSize, cellW - 12, cellH - (grid.showLabels ? 24 : 8))),
  };
}

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The size of one cell and of an app icon in it. `Metrics` has these, and so has a folder tile. */
export type CellGeometry = { readonly cellW: number; readonly cellH: number; readonly iconSize: number };

/**
 * The icon of an app tile in its cell, relative to the cell (`.tile`): centred across, and centred down together with
 * its name when the name fits.
 */
export function cellIcon(cell: CellGeometry, showLabels: boolean): { x: number; y: number; size: number; label: boolean } {
  const { size, label } = scaledIcon(cell.iconSize, 1, cell.cellW, cell.cellH, showLabels);
  const content = label ? size + LABEL_SPACE : size;
  return { x: (cell.cellW - size) / 2, y: (cell.cellH - content) / 2, size, label };
}

/**
 * The box of a folder (README R48): the union of the app icon boxes of the cells that it spans, like the stock
 * launcher. A 1 × 1 folder is one icon; a 2 × 1 folder runs from the left edge of the first cell's icon to the right
 * edge of the second's, one icon high. `labelY`: the top of the folder's name, where an app's name sits in the last
 * row, so the names of one row line up. Null when apps show no name.
 */
export function folderBox(cells: Box, cell: CellGeometry, showLabels: boolean): Box & { readonly labelY: number | null } {
  const icon = cellIcon(cell, showLabels);
  const w = Math.max(1, Math.round(cells.width / cell.cellW));
  const h = Math.max(1, Math.round(cells.height / cell.cellH));
  const box = { x: cells.x + icon.x, y: cells.y + icon.y, width: (w - 1) * cell.cellW + icon.size, height: (h - 1) * cell.cellH + icon.size };
  return { ...box, labelY: icon.label ? box.y + box.height + LABEL_GAP : null };
}

export function cellBox(m: Metrics, item: Pick<GridItem, 'col' | 'row' | 'w' | 'h'>): Box {
  return { x: m.padX + item.col * m.cellW, y: m.top + item.row * m.cellH, width: item.w * m.cellW, height: item.h * m.cellH };
}

/** The cell under a point, which may lie outside the grid. */
export function cellAt(m: Metrics, x: number, y: number): { col: number; row: number } {
  return { col: Math.floor((x - m.padX) / m.cellW), row: Math.floor((y - m.top) / m.cellH) };
}

/** Left edge of dock place `index` when the dock shows `count` apps, centred like the dock row. */
export function dockSlotX(m: Metrics, count: number, index: number): number {
  return (m.width - count * m.cellW) / 2 + index * m.cellW;
}

export function translate(x: number, y: number): string {
  return `translate3d(${x}px, ${y}px, 0)`;
}

/** The gap between an icon and its name (`.tile` gap). */
const LABEL_GAP = 4;
/** Height of a label under an icon with its gap (`.label` line height and `.tile` gap). */
const LABEL_SPACE = 15 + LABEL_GAP;
/** Padding of a tile on each side (`.tile`). */
const TILE_PAD = 4;

/**
 * The icon of an app with its own scale (README R41) in a box of `boxW` × `boxH`. A larger icon takes the label's space
 * first: the label goes away when both do not fit. The icon never grows past the box, so it never covers a neighbour.
 */
export function scaledIcon(iconSize: number, scale: number, boxW: number, boxH: number, labels: boolean): { size: number; label: boolean } {
  const room = Math.min(boxW, boxH) - TILE_PAD * 2;
  const size = Math.max(12, Math.round(Math.min(iconSize * scale, room)));
  return { size, label: labels && size + LABEL_SPACE <= boxH - TILE_PAD * 2 };
}
