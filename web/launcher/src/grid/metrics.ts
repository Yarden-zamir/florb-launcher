import { isIconTile, type GridItem, type GridSettings, type IconShape, type Tile } from '../model';
import type { Insets } from '../protocol';
import { styleOf } from '../folderStyle';

/** Corner radius of an icon shape, as a part of the icon size. */
const RADIUS: Record<IconShape, number> = { circle: 0.5, squircle: 0.32, rounded: 0.22, square: 0.06 };

export function radius(shape: IconShape, size: number): number {
  return RADIUS[shape] * size;
}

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
  // The page dots float over the bottom (`insets.dots`): the dock or the last row ends above them.
  const bottom = insets.bottom + Math.max(6, insets.dots);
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
    // The grid icon and its name fit a cell (`scaledIcon` at scale 1 keeps both).
    iconSize: Math.max(20, Math.min(grid.iconSize, cellW - 12, cellH - TILE_PAD * 2 - (grid.showLabels ? LABEL_SPACE : 0))),
  };
}

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The size of one cell and of an app icon in it. `Metrics` has these, and so has a folder tile. */
export type CellGeometry = { readonly cellW: number; readonly cellH: number; readonly iconSize: number };

/**
 * The icon of a tile of one cell in a box (a cell, or a dock place), as `.tile` draws it: centred across, and centred
 * down together with its name when the name fits. `scale`: the app's own icon size (README R41).
 */
export function iconIn(box: Box, iconSize: number, scale: number, showLabels: boolean): Box & { readonly label: boolean } {
  const { size, label } = scaledIcon(iconSize, scale, box.width, box.height, showLabels);
  const content = label ? size + LABEL_SPACE : size;
  return { x: box.x + (box.width - size) / 2, y: box.y + (box.height - content) / 2, width: size, height: size, label };
}

/** The icon of a tile in its cell at scale 1, relative to the cell. */
export function cellIcon(cell: CellGeometry, showLabels: boolean): { x: number; y: number; size: number; label: boolean } {
  const icon = iconIn({ x: 0, y: 0, width: cell.cellW, height: cell.cellH }, cell.iconSize, 1, showLabels);
  return { x: icon.x, y: icon.y, size: icon.width, label: icon.label };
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

/**
 * Where a folder box lays out its slots (FolderTile.tsx): inside its border (1) and padding (4) on each side. The size
 * keeps one more pixel to spare, so a row of whole-pixel slots never wraps.
 */
export function folderSlotArea(box: Box): Box {
  return { x: box.x + 5, y: box.y + 5, width: box.width - 12, height: box.height - 12 };
}

/** A box with the corner radius of what it shows. */
export type Shape = Box & { readonly radius: number };

/** The corner radius of the icon of a tile of one cell: a contact is round, the rest take the icon shape. */
export function iconRadius(tile: Tile, shape: IconShape, size: number): number {
  return tile.kind === 'contact' ? size / 2 : radius(shape, size);
}

/**
 * What a tile shows on the grid in the cells `cells`: the icon of a tile of one cell, the folder box of a folder or
 * the recent apps (README R48), the whole cells of a widget. The tile, its drop place, its drag ghost and its resize
 * frame all take this box and radius, so each looks like the tile. A folder takes the corner of its style (README R85).
 */
export function tileShape(cell: CellGeometry, grid: Pick<GridSettings, 'showLabels' | 'iconShape' | 'folderStyle' | 'dynamicStyle'>, cells: Box, tile: Tile, scale = 1): Shape {
  if (isIconTile(tile)) {
    const icon = iconIn(cells, cell.iconSize, scale, grid.showLabels);
    return { x: icon.x, y: icon.y, width: icon.width, height: icon.height, radius: iconRadius(tile, grid.iconShape, icon.width) };
  }
  if (tile.kind === 'widget') {
    return { ...cells, radius: 0 };
  }
  if (tile.kind === 'portal') {
    return portalBox(cells, cell, grid, tile.showName === true);
  }
  const box = folderBox(cells, cell, grid.showLabels);
  const corner = tile.kind === 'folder' || tile.kind === 'dynamic' ? styleOf(grid, tile).corner : grid.iconShape;
  return { x: box.x, y: box.y, width: box.width, height: box.height, radius: folderRadius(corner, cell.iconSize, box) };
}

/**
 * The box of a portal (README R68) in its cells: the cells less the tile padding on each side, less the name line under
 * it when it shows its name. The corner is the corner of a folder box (R48), so a portal looks like the tiles beside it.
 * The pane's view fills exactly this box.
 */
export function portalBox(cells: Box, cell: CellGeometry, grid: Pick<GridSettings, 'iconShape'>, showName: boolean): Shape {
  const box = {
    x: cells.x + TILE_PAD,
    y: cells.y + TILE_PAD,
    width: Math.max(1, cells.width - TILE_PAD * 2),
    height: Math.max(1, cells.height - TILE_PAD * 2 - (showName ? LABEL_SPACE : 0)),
  };
  return { ...box, radius: folderRadius(grid.iconShape, cell.iconSize, box) };
}

/** The corner of a folder box: the corner of an app icon, never rounder than the box allows. */
export function folderRadius(shape: IconShape, iconSize: number, box: Pick<Box, 'width' | 'height'>): number {
  return radius(shape, Math.min(iconSize, box.width, box.height));
}

/** The icon box of a dock tile in its place (`dockSlotX`), with its own icon scale. */
export function dockIcon(m: Metrics, x: number, scale: number): Box {
  return iconIn({ x, y: m.dockTop, width: m.cellW, height: m.dockH }, m.iconSize, scale, false);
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

/**
 * How far the name of a tile may grow with Android's font size (`--label-fit` in styles.css): into the room under it in
 * its cell, so it never covers the tile below.
 */
export function labelFit(m: Pick<Metrics, 'cellH' | 'iconSize'>): number {
  return 1 + Math.max(0, (m.cellH - m.iconSize - LABEL_SPACE) / 2) / LABEL_LINE;
}

/** The gap between an icon and its name (`.tile` gap). */
const LABEL_GAP = 4;
const LABEL_LINE = 15;
/** Height of a label under an icon with its gap (`.label` line height and `.tile` gap). */
const LABEL_SPACE = LABEL_LINE + LABEL_GAP;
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
