/** Where the open folder (FolderOverlay.tsx) draws its parts. Plain functions, so tests cover them. */
import type { Insets } from '../protocol';

export const OVERLAY_COLUMNS = 3;
export const OVERLAY_ROWS = 4;
export const PER_PAGE = OVERLAY_COLUMNS * OVERLAY_ROWS;

/** Where the open folder draws its parts, in CSS pixels. GridApp uses it to find the place under the finger. */
export type OverlayGeometry = {
  readonly slotW: number;
  readonly slotH: number;
  readonly icon: number;
  readonly left: number;
  readonly titleTop: number;
  readonly gridTop: number;
  readonly gridW: number;
};

export function overlayGeometry(width: number, height: number, insets: Insets, iconSize: number): OverlayGeometry {
  // Whole pixels, so three slots never add up to a hair more than the page and wrap.
  const slotW = Math.floor(Math.min((width - 48) / OVERLAY_COLUMNS, 130));
  const icon = Math.min(Math.round(iconSize * 1.15), slotW - 24);
  const titleTop = insets.top + Math.round(height * 0.1);
  return { slotW, slotH: icon + 44, icon, left: Math.round((width - slotW * OVERLAY_COLUMNS) / 2), titleTop, gridTop: titleTop + 76, gridW: slotW * OVERLAY_COLUMNS };
}

/** Rows of apps on the folder page `page`: the open folder ends below them. */
export function overlayRows(count: number, page: number): number {
  const onPage = Math.max(0, Math.min(PER_PAGE, count - page * PER_PAGE));
  return Math.max(1, Math.ceil(onPage / OVERLAY_COLUMNS));
}

/**
 * True when the point is on the open folder: its name, the rows that hold apps and a margin around them. A drag
 * that leaves this area leaves the folder.
 */
export function insideOverlay(g: OverlayGeometry, rows: number, x: number, y: number): boolean {
  const margin = 24;
  return x >= g.left - margin && x <= g.left + g.gridW + margin && y >= g.titleTop - margin && y <= g.gridTop + g.slotH * rows + margin;
}

/** A side of the open folder's pages: -1 the left edge, 1 the right edge, 0 neither. */
export type Edge = -1 | 0 | 1;

/** The width of a side edge of the open folder's pages: a drag that rests there turns the page (GridApp.tsx). */
const EDGE_PX = 28;

/** The side edge of the open folder's pages under the point, at the height of its rows. */
export function overlayEdge(g: OverlayGeometry, x: number, y: number): Edge {
  if (y < g.gridTop || y > g.gridTop + g.slotH * OVERLAY_ROWS) {
    return 0;
  }
  return x < g.left + EDGE_PX ? -1 : x > g.left + g.gridW - EDGE_PX ? 1 : 0;
}

/** The place in the folder's app list under the point, on folder page `page`. */
export function overlayIndex(g: OverlayGeometry, page: number, count: number, x: number, y: number): number {
  const col = Math.max(0, Math.min(OVERLAY_COLUMNS - 1, Math.floor((x - g.left) / g.slotW)));
  const row = Math.max(0, Math.min(OVERLAY_ROWS - 1, Math.floor((y - g.gridTop) / g.slotH)));
  return Math.max(0, Math.min(count - 1, page * PER_PAGE + row * OVERLAY_COLUMNS + col));
}

/** Padding above the icon of a slot of the open folder (`.overlay-slot`). */
const SLOT_PAD_TOP = 8;

/**
 * The slot at `index` of the open folder and its icon box, relative to the pages (`.overlay-pages`): the tiles and the
 * drop place of a reorder take these, so the drop place sits where the icon lands.
 */
export function overlaySlotAt(g: OverlayGeometry, index: number): { x: number; y: number; icon: { x: number; y: number } } {
  const pageIndex = Math.floor(index / PER_PAGE);
  const spot = index % PER_PAGE;
  const x = pageIndex * g.gridW + (spot % OVERLAY_COLUMNS) * g.slotW;
  const y = Math.floor(spot / OVERLAY_COLUMNS) * g.slotH;
  return { x, y, icon: { x: x + (g.slotW - g.icon) / 2, y: y + SLOT_PAD_TOP } };
}
