/**
 * The rules of a canvas pane (README R75): place, size, turn and layer its tiles. The page and the layout editor use
 * the same functions, so an edit there is the same edit as on the phone. Plain TypeScript without DOM types.
 */
import { CANVAS_LIMITS, CANVAS_SNAP, newId, type CanvasData, type CanvasItem, type CanvasTile, type TextTile } from './model';

export const DEFAULT_TEXT: TextTile = { kind: 'text', text: 'Text', size: 24, bold: true, align: 'start' };
/** Turns snap to this many degrees. */
export const TURN_SNAP = 15;
/** The size of one folder cell on a canvas: a folder of 2 × this has the slots of a 2 × 2 folder (README R40). */
export const CANVAS_CELL = 88;

export const LAYER_MOVES = ['front', 'forward', 'backward', 'back'] as const;
export type LayerMove = (typeof LAYER_MOVES)[number];

function clamp(value: number, [low, high]: readonly [number, number]): number {
  return Math.min(high, Math.max(low, value));
}

/** A position or a size on the 8-pixel grid when `snap` is on, else a whole pixel. */
export function snapped(value: number, snap: boolean): number {
  return snap ? Math.round(value / CANVAS_SNAP) * CANVAS_SNAP : Math.round(value);
}

export function rotationOf(item: Pick<CanvasItem, 'rotation'>): number {
  return item.rotation ?? 0;
}

/** True for a tile that can turn: a portal cannot, because the pane's own view behind the page cannot. */
export function canTurn(tile: CanvasTile): boolean {
  return tile.kind !== 'portal';
}

export function moved(item: CanvasItem, x: number, y: number, snap: boolean): CanvasItem {
  return { ...item, x: clamp(snapped(x, snap), CANVAS_LIMITS.position), y: clamp(snapped(y, snap), CANVAS_LIMITS.position) };
}

export function resized(item: CanvasItem, w: number, h: number, snap: boolean): CanvasItem {
  return { ...item, w: clamp(snapped(w, snap), CANVAS_LIMITS.size), h: clamp(snapped(h, snap), CANVAS_LIMITS.size) };
}

/** The item turned to `degrees`, from -180 to 180 (180 stays 180), in steps of 15° with `snap`. A portal stays upright. */
export function turned(item: CanvasItem, degrees: number, snap: boolean): CanvasItem {
  const rest: CanvasItem = { id: item.id, x: item.x, y: item.y, w: item.w, h: item.h, tile: item.tile };
  if (!canTurn(item.tile)) {
    return rest;
  }
  const step = snap ? TURN_SNAP : 1;
  let angle = Math.round(degrees / step) * step;
  angle = ((((angle + 180) % 360) + 360) % 360) - 180;
  if (angle === -180) {
    angle = 180;
  }
  return angle === 0 ? rest : { ...rest, rotation: angle };
}

/** The items with `id` moved in the order of layers: on top (`front`), one up, one down, or at the bottom (`back`). */
export function layered(items: ReadonlyArray<CanvasItem>, id: string, move: LayerMove): CanvasItem[] {
  const from = items.findIndex(item => item.id === id);
  if (from === -1) {
    return [...items];
  }
  const rest = items.filter(item => item.id !== id);
  const to = { front: rest.length, forward: Math.min(rest.length, from + 1), backward: Math.max(0, from - 1), back: 0 }[move];
  return [...rest.slice(0, to), items[from], ...rest.slice(to)];
}

export function replaced(items: ReadonlyArray<CanvasItem>, next: CanvasItem): CanvasItem[] {
  return items.map(item => (item.id === next.id ? next : item));
}

export function removed(items: ReadonlyArray<CanvasItem>, id: string): CanvasItem[] {
  return items.filter(item => item.id !== id);
}

/** The size of a new tile of this kind on a page `pageWidth` wide. */
export function defaultSize(tile: CanvasTile, pageWidth: number): { readonly w: number; readonly h: number } {
  switch (tile.kind) {
    case 'app':
    case 'shortcut':
    case 'contact':
    case 'link':
      return { w: 80, h: 96 };
    case 'text':
      return { w: 200, h: 48 };
    case 'folder':
    case 'dynamic':
      return { w: 2 * CANVAS_CELL, h: 2 * CANVAS_CELL };
    case 'widget':
      return { w: 240, h: 160 };
    case 'portal':
      return { w: Math.min(320, pageWidth - 32), h: 240 };
    case 'glance':
      return { w: Math.max(CANVAS_LIMITS.size[0], pageWidth - 32), h: 112 };
  }
}

/** The canvas with a new tile centred on `at` (on top of the others), or null when the canvas is full. */
export function added(canvas: CanvasData, tile: CanvasTile, at: { readonly x: number; readonly y: number }, pageWidth: number): CanvasData | null {
  if (canvas.items.length >= CANVAS_LIMITS.items) {
    return null;
  }
  const size = defaultSize(tile, pageWidth);
  const left = Math.min(Math.max(0, at.x - size.w / 2), Math.max(0, pageWidth - size.w));
  const item = moved({ id: newId(tile.kind), x: 0, y: 0, ...size, tile }, left, Math.max(0, at.y - size.h / 2), canvas.snap);
  return { ...canvas, items: [...canvas.items, item] };
}

/** The cells of a folder on a canvas, for its slots (README R40): one per `CANVAS_CELL`, at least one. */
export function folderCells(item: Pick<CanvasItem, 'w' | 'h'>): { readonly w: number; readonly h: number; readonly cellW: number; readonly cellH: number } {
  const w = Math.max(1, Math.round(item.w / CANVAS_CELL));
  const h = Math.max(1, Math.round(item.h / CANVAS_CELL));
  return { w, h, cellW: item.w / w, cellH: item.h / h };
}

/** The icon of a tile of one cell in its box: as large as fits, with the name under it when it fits. */
export function canvasIcon(item: Pick<CanvasItem, 'w' | 'h'>, labels: boolean): { readonly size: number; readonly label: boolean } {
  const label = labels && item.h - item.w >= 8 && item.h >= 48;
  return { size: Math.max(16, Math.min(item.w, label ? item.h - 22 : item.h) - 8), label };
}
