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

/** Height of a folder's name under its box (`.label` line height and the `.folder-wrap` gap). */
export const FOLDER_LABEL_H = 18;

/** The box of a folder larger than 1 × 1 inside its cells (FolderTile.tsx): 6 pixels in at the sides, the name below. */
export function folderBox(cells: Box, showLabels: boolean): Box {
  const labelH = showLabels ? FOLDER_LABEL_H : 0;
  return { x: cells.x + 6, y: cells.y + 5, width: cells.width - 12, height: cells.height - labelH - 10 };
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

/** Height of a label under an icon with its gap (`.label` line height and `.tile` gap). */
const LABEL_SPACE = 19;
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
