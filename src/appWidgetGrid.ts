/**
 * The cell grid of an Android widget pane (README R44, R59): its size, spacing and boxes. A box takes cells and holds
 * one widget, or a stack of widgets that the person swipes through. The layout keeps only provider names and places;
 * the widget ids belong to one phone (AppWidgets.kt). The same rules are in AppWidgetGrid.kt.
 */
import { firstFree, fits, type GridSize, type Rect } from '../web/launcher/src/grid';

/** Boxes in one pane. The same as `AppWidgetGrid.ITEMS_LIMIT` in AppWidgetGrid.kt. */
export const APP_WIDGETS_LIMIT = 20;

/** The limits of the grid fields. The same as `AppWidgetGrid.LIMITS` in AppWidgetGrid.kt. */
export const APP_WIDGET_GRID_LIMITS = {
  columns: [1, 12],
  rows: [1, 40],
  gap: [0, 32],
  margin: [0, 48],
  radius: [0, 48],
  /** Widgets in one stack. */
  stack: [1, 6],
  /** Characters of a box id. */
  id: [1, 40],
} as const;

/** One box of the grid: cells `col`, `row` (0 is the top left) and `w` × `h`. */
export type AppWidgetItem = Rect & {
  /** Stable, so the phone keeps the widget of a box when the box moves or the layout comes from elsewhere. */
  readonly id: string;
  /** Provider names (`package/class`). More than one: a stack, the first on top. */
  readonly widgets: ReadonlyArray<string>;
  /** Android's default widget padding for this box. Missing: the pane's `padding`. */
  readonly padding?: boolean;
  /** The corner radius that clips this box, in dp. Missing: the pane's `radius`. */
  readonly radius?: number;
};

/** A colour `#RRGGBBAA` in CSS order: `AA` is the opacity. */
export type PaneColor = `#${string}`;

/**
 * The background of the whole pane (README R73). `card`: the colour of the launcher's cards and menus (`--card`, a
 * light card on a light wallpaper). A colour: that colour, with its opacity.
 */
export type PaneBackground = 'card' | PaneColor;

export type AppWidgetGrid = {
  readonly columns: number;
  /** All rows. More rows than `screenRows`: the pane scrolls. */
  readonly rows: number;
  /** The rows on one screen height; the cell height comes from it. At most `rows`. */
  readonly screenRows: number;
  /** The space between two cells, in dp. */
  readonly gap: number;
  /** The space between the grid and the edges of the pane, in dp. */
  readonly margin: number;
  /** Android's default widget padding. False: each widget fills its box. */
  readonly padding: boolean;
  /** The corner radius that clips each box, in dp. 0: no clip. */
  readonly radius: number;
  /** Missing: no background, the wallpaper shows. */
  readonly background?: PaneBackground;
  readonly items: ReadonlyArray<AppWidgetItem>;
};

export const DEFAULT_APP_WIDGET_GRID: AppWidgetGrid = { columns: 4, rows: 6, screenRows: 6, gap: 8, margin: 8, padding: false, radius: 0, items: [] };

export function gridSize(grid: Pick<AppWidgetGrid, 'columns' | 'rows'>): GridSize {
  return { columns: grid.columns, rows: grid.rows };
}

/** `ComponentName.flattenToString()`: `package/class`, with Java name characters only. The same rule as `AppWidgetGrid.isProviderName`. */
export function isProviderName(value: string): boolean {
  const parts = value.split('/');
  const nameChar = (char: string) => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9') || char === '.' || char === '_' || char === '$';
  return value.length <= 300 && parts.length === 2 && parts.every(part => part.length > 0 && [...part].every(nameChar));
}

/** A short name for a provider where no label from the phone exists: the app's last name part and the class. */
export function providerLabel(provider: string): string {
  const [packageName = '', className = ''] = provider.split('/');
  const app = packageName.split('.').at(-1) ?? packageName;
  const simple = (className.split('.').at(-1) ?? className).split('$').at(-1) ?? className;
  // Most class names end with one of these words, which say nothing to the person.
  const suffix = ['AppWidgetProvider', 'WidgetProvider', 'Provider'].find(end => simple.endsWith(end) && simple.length > end.length);
  return `${app} · ${suffix === undefined ? simple : simple.slice(0, -suffix.length)}`;
}

type Fail = (message: string) => never;

const HEX_DIGITS = '0123456789abcdefABCDEF';

/** `#RRGGBBAA`. The same rule as `PaneBackground.parse` in AppWidgetGrid.kt. */
export function isPaneColor(value: string): value is PaneColor {
  return value.length === 9 && value.startsWith('#') && [...value.slice(1)].every(char => HEX_DIGITS.includes(char));
}

/** The colour `#RRGGBB` and the opacity in percent (0 to 100) of a pane colour. */
export function colorParts(color: PaneColor): { readonly rgb: string; readonly opacity: number } {
  return { rgb: color.slice(0, 7), opacity: Math.round((parseInt(color.slice(7), 16) / 255) * 100) };
}

/** A pane colour of `rgb` (`#RRGGBB`) at `opacity` percent. Throws for a colour that is not `#RRGGBB`. */
export function paneColor(rgb: string, opacity: number): PaneColor {
  const color = `${rgb}${Math.round((Math.min(Math.max(opacity, 0), 100) / 100) * 255)
    .toString(16)
    .padStart(2, '0')}`;
  if (!isPaneColor(color)) {
    throw new Error(`${rgb} is not a colour #RRGGBB`);
  }
  return color;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intIn(value: unknown, [low, high]: readonly [number, number], what: string, fail: Fail): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
    fail(`${what} is not a whole number from ${low} to ${high}`);
  }
  return value;
}

const GRID_KEYS = ['columns', 'rows', 'screenRows', 'gap', 'margin', 'padding', 'radius', 'background', 'items'];
const ITEM_KEYS = ['id', 'col', 'row', 'w', 'h', 'widgets', 'padding', 'radius'];

function parseItem(value: unknown, grid: GridSize, what: string, fail: Fail): AppWidgetItem {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const extra = Object.keys(value).find(key => !ITEM_KEYS.includes(key));
  if (extra !== undefined) {
    fail(`${what} has no ${extra}`);
  }
  const { id } = value;
  if (typeof id !== 'string' || id.length < APP_WIDGET_GRID_LIMITS.id[0] || id.length > APP_WIDGET_GRID_LIMITS.id[1]) {
    fail(`${what}.id is not text of ${APP_WIDGET_GRID_LIMITS.id[0]} to ${APP_WIDGET_GRID_LIMITS.id[1]} characters`);
  }
  const col = intIn(value.col, [0, grid.columns - 1], `${what}.col`, fail);
  const row = intIn(value.row, [0, grid.rows - 1], `${what}.row`, fail);
  const w = intIn(value.w, [1, grid.columns - col], `${what}.w`, fail);
  const h = intIn(value.h, [1, grid.rows - row], `${what}.h`, fail);
  const widgets = value.widgets;
  if (!Array.isArray(widgets) || widgets.length < APP_WIDGET_GRID_LIMITS.stack[0] || widgets.length > APP_WIDGET_GRID_LIMITS.stack[1]) {
    fail(`${what}.widgets is not a list of ${APP_WIDGET_GRID_LIMITS.stack[0]} to ${APP_WIDGET_GRID_LIMITS.stack[1]} providers`);
  }
  widgets.forEach((provider: unknown, index) => {
    if (typeof provider !== 'string' || !isProviderName(provider)) {
      fail(`${what}.widgets[${index}] is not an Android component name (package/class)`);
    }
  });
  if (value.padding !== undefined && typeof value.padding !== 'boolean') {
    fail(`${what}.padding is not true or false`);
  }
  return {
    id,
    col,
    row,
    w,
    h,
    widgets: widgets as string[],
    ...(value.padding === undefined ? {} : { padding: value.padding }),
    ...(value.radius === undefined ? {} : { radius: intIn(value.radius, APP_WIDGET_GRID_LIMITS.radius, `${what}.radius`, fail) }),
  };
}

/** Reads `appWidgets` of a pane. Boxes stay inside the grid, never overlap, and have different ids. */
export function parseAppWidgetGrid(value: unknown, what: string, fail: Fail): AppWidgetGrid {
  if (!isObject(value)) {
    fail(`${what} is not an object: run bin/florb-remote.mjs convert-widget-grid for a layout of Florb 2.9 or earlier`);
  }
  const extra = Object.keys(value).find(key => !GRID_KEYS.includes(key));
  if (extra !== undefined) {
    fail(`${what} has no ${extra}`);
  }
  const columns = intIn(value.columns, APP_WIDGET_GRID_LIMITS.columns, `${what}.columns`, fail);
  const rows = intIn(value.rows, APP_WIDGET_GRID_LIMITS.rows, `${what}.rows`, fail);
  const screenRows = intIn(value.screenRows, [1, rows], `${what}.screenRows`, fail);
  const gap = intIn(value.gap, APP_WIDGET_GRID_LIMITS.gap, `${what}.gap`, fail);
  const margin = intIn(value.margin, APP_WIDGET_GRID_LIMITS.margin, `${what}.margin`, fail);
  const radius = intIn(value.radius, APP_WIDGET_GRID_LIMITS.radius, `${what}.radius`, fail);
  if (typeof value.padding !== 'boolean') {
    fail(`${what}.padding is not true or false`);
  }
  if (!Array.isArray(value.items) || value.items.length > APP_WIDGETS_LIMIT) {
    fail(`${what}.items is not a list of at most ${APP_WIDGETS_LIMIT} boxes`);
  }
  const background = value.background;
  if (background !== undefined && (typeof background !== 'string' || (background !== 'card' && !isPaneColor(background)))) {
    fail(`${what}.background is not "card" or a colour #RRGGBBAA`);
  }
  const size = { columns, rows };
  const items: AppWidgetItem[] = [];
  value.items.forEach((raw: unknown, index) => {
    const item = parseItem(raw, size, `${what}.items[${index}]`, fail);
    if (items.some(other => other.id === item.id)) {
      fail(`${what}.items[${index}].id is not unique`);
    }
    if (!fits(items, item, size)) {
      fail(`${what}.items[${index}] covers another box`);
    }
    items.push(item);
  });
  return { columns, rows, screenRows, gap, margin, padding: value.padding, radius, ...(background === undefined ? {} : { background: background as PaneBackground }), items };
}

/** The grid with the box `id` at `rect`, or null when that place leaves the grid or covers another box. */
export function placeItem(grid: AppWidgetGrid, id: string, rect: Rect): AppWidgetGrid | null {
  if (!grid.items.some(item => item.id === id) || !fits(grid.items, rect, gridSize(grid), id)) {
    return null;
  }
  return { ...grid, items: grid.items.map(item => (item.id === id ? { ...item, col: rect.col, row: rect.row, w: rect.w, h: rect.h } : item)) };
}

/**
 * The grid with new columns and rows. A box that still fits keeps its place; the others go to the first free place of
 * their size, in their order. Null when a box finds no place: the person makes room first.
 */
export function resizeGrid(grid: AppWidgetGrid, columns: number, rows: number): AppWidgetGrid | null {
  const size = { columns, rows };
  const kept = grid.items.filter(item => fits([], item, size));
  const placed: AppWidgetItem[] = [];
  for (const item of grid.items) {
    if (kept.includes(item)) {
      placed.push(item);
      continue;
    }
    const at = firstFree([...kept, ...placed], item.w, item.h, size);
    if (at === null) {
      return null;
    }
    placed.push({ ...item, ...at });
  }
  // Keep the order of the layout, so the result does not depend on which boxes moved.
  const byId = new Map(placed.map(item => [item.id, item]));
  return { ...grid, columns, rows, screenRows: Math.min(grid.screenRows, rows), items: grid.items.map(item => byId.get(item.id) ?? item) };
}

/** The three choices of the pane background in the settings: none, the card colour, or a colour of the person's choice. */
export type BackgroundChoice = 'none' | 'card' | 'color';

export function backgroundChoice(background: PaneBackground | undefined): BackgroundChoice {
  return background === undefined ? 'none' : background === 'card' ? 'card' : 'color';
}

/** The first colour of the colour choice: black at 50 %. */
export const DEFAULT_PANE_COLOR: PaneColor = '#00000080';

/** `grid` with `background`, or without the key for none: a stored grid never holds an undefined field. */
export function withBackground(grid: AppWidgetGrid, background: PaneBackground | undefined): AppWidgetGrid {
  if (background !== undefined) {
    return { ...grid, background };
  }
  const rest: { -readonly [K in keyof AppWidgetGrid]: AppWidgetGrid[K] } = { ...grid };
  delete rest.background;
  return rest;
}

/** `grid` with the background of `choice`. A colour stays when the person picks the colour choice again. */
export function withBackgroundChoice(grid: AppWidgetGrid, choice: BackgroundChoice): AppWidgetGrid {
  const kept = grid.background !== undefined && grid.background !== 'card' ? grid.background : DEFAULT_PANE_COLOR;
  return withBackground(grid, choice === 'none' ? undefined : choice === 'card' ? 'card' : kept);
}

export function removeAppWidgetItem(grid: AppWidgetGrid, id: string): AppWidgetGrid {
  return { ...grid, items: grid.items.filter(item => item.id !== id) };
}

/** A side or a corner of a resize frame: the edges that it moves. */
export type Edges = { readonly left: boolean; readonly top: boolean; readonly right: boolean; readonly bottom: boolean };

/**
 * `rect` with the edges of `edges` moved by `cols` and `rows` cells. The other edges stay; the size stays within
 * `limits` (any size when missing) and the box stays inside the grid. The same rule as `AppWidgetGrid.resize` in
 * AppWidgetGrid.kt.
 */
export function resizeRect(rect: Rect, edges: Edges, cols: number, rows: number, size: GridSize, limits?: WidgetLimits): Rect {
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
  const axis = (start: number, length: number, low: boolean, high: boolean, delta: number, cells: number, min: number, max: number): [number, number] => {
    if (high) {
      const end = clamp(start + length + delta, start + min, Math.min(start + max, cells));
      return [start, end - start];
    }
    if (low) {
      const end = start + length;
      const begin = clamp(start + delta, Math.max(end - max, 0), end - min);
      return [begin, end - begin];
    }
    return [start, clamp(length, min, max)];
  };
  const { minW, maxW, minH, maxH } = limits ?? { minW: 1, maxW: size.columns, minH: 1, maxH: size.rows };
  const [col, w] = axis(rect.col, rect.w, edges.left, edges.right, cols, size.columns, minW, maxW);
  const [row, h] = axis(rect.row, rect.h, edges.top, edges.bottom, rows, size.rows, minH, maxH);
  return { col, row, w, h };
}

/** Cell sizes for a viewport, in its unit. The same as `AppWidgetGrid.Metrics.of` in AppWidgetGrid.kt. */
export function cellMetrics(width: number, height: number, grid: Pick<AppWidgetGrid, 'columns' | 'screenRows' | 'gap' | 'margin'>, scale: number) {
  const gap = grid.gap * scale;
  const margin = grid.margin * scale;
  const cellW = Math.max(1, (width - 2 * margin - (grid.columns - 1) * gap) / grid.columns);
  const cellH = Math.max(1, (height - 2 * margin - (grid.screenRows - 1) * gap) / grid.screenRows);
  return {
    cellW,
    cellH,
    stepX: cellW + gap,
    stepY: cellH + gap,
    box: (rect: Rect) => ({ x: margin + rect.col * (cellW + gap), y: margin + rect.row * (cellH + gap), width: rect.w * cellW + (rect.w - 1) * gap, height: rect.h * cellH + (rect.h - 1) * gap }),
    height: (rows: number) => 2 * margin + rows * cellH + (rows - 1) * gap,
  };
}

// --- Widget sizes (README R73): the same rules as AppWidgetGrid.kt, from the phone's report -----------------------

/** How a widget resizes (`AppWidgetProviderInfo.resizeMode`). */
export type ResizeMode = 'none' | 'horizontal' | 'vertical' | 'both';

/** The size rules of a provider, in dp, as the phone reads them (`AppWidgetGrid.Rules`). A max of 0: no limit. */
export type WidgetRules = {
  readonly minWidth: number;
  readonly minHeight: number;
  readonly minResizeWidth: number;
  readonly minResizeHeight: number;
  readonly maxResizeWidth: number;
  readonly maxResizeHeight: number;
  /** Target cells of the provider; 0: none. */
  readonly targetCellWidth: number;
  readonly targetCellHeight: number;
  readonly resize: ResizeMode;
  /** Android's default padding of the widget, in dp on each axis (both sides). */
  readonly paddingWidth: number;
  readonly paddingHeight: number;
};

/** The smallest and largest spans that a box may take, in cells (`AppWidgetGrid.Limits`). */
export type WidgetLimits = { readonly minW: number; readonly maxW: number; readonly minH: number; readonly maxH: number };

/** Cell sizes in dp. */
type DpCells = { readonly cellW: number; readonly cellH: number; readonly gap: number };

const EPSILON = 0.001;
/** Android's widget size guideline for a cell count (`70 × n − 30` dp). */
const guide = (cells: number) => (cells > 0 ? 70 * cells - 30 : 0);

/** The fewest cells of `cell` with `gap` between them that hold `size` (at least 1). */
export function cellsFor(size: number, cell: number, gap: number): number {
  return Math.max(1, Math.ceil((size + gap) / (cell + gap) - EPSILON));
}

/** The most cells of `cell` with `gap` between them that fit in `size` (at least 1). */
export function maxCellsFor(size: number, cell: number, gap: number): number {
  return Math.max(1, Math.floor((size + gap) / (cell + gap) + EPSILON));
}

/** The cell sizes in dp of `grid` in a pane of `width` × `height` dp (the grid's part of the pane). */
export function dpCells(width: number, height: number, grid: AppWidgetGrid): DpCells {
  const m = cellMetrics(width, height, grid, 1);
  return { cellW: m.cellW, cellH: m.cellH, gap: grid.gap };
}

function padOf(rules: WidgetRules, padded: boolean): [number, number] {
  return padded ? [rules.paddingWidth, rules.paddingHeight] : [0, 0];
}

/** `AppWidgetGrid.limits`: a widget that does not resize on an axis keeps its current span there. */
export function widgetLimits(rules: WidgetRules, cells: DpCells, grid: GridSize, current: { readonly w: number; readonly h: number }, padded: boolean): WidgetLimits {
  const [padW, padH] = padOf(rules, padded);
  const axis = (resizes: boolean, now: number, minResize: number, min: number, maxResize: number, cell: number, pad: number, count: number): [number, number] => {
    if (!resizes) {
      const kept = Math.min(Math.max(now, 1), count);
      return [kept, kept];
    }
    const low = Math.min(cellsFor((minResize > 0 ? minResize : min) + pad, cell, cells.gap), count);
    const high = maxResize > 0 ? Math.min(Math.max(maxCellsFor(maxResize + pad, cell, cells.gap), low), count) : count;
    return [low, high];
  };
  const horizontal = rules.resize === 'horizontal' || rules.resize === 'both';
  const vertical = rules.resize === 'vertical' || rules.resize === 'both';
  const [minW, maxW] = axis(horizontal, current.w, rules.minResizeWidth, rules.minWidth, rules.maxResizeWidth, cells.cellW, padW, grid.columns);
  const [minH, maxH] = axis(vertical, current.h, rules.minResizeHeight, rules.minHeight, rules.maxResizeHeight, cells.cellH, padH, grid.rows);
  return { minW, maxW, minH, maxH };
}

/** `AppWidgetGrid.defaultSpan`: the span of a new widget, within its limits. */
export function defaultWidgetSpan(rules: WidgetRules, cells: DpCells, grid: GridSize, padded: boolean): { readonly w: number; readonly h: number } {
  const [padW, padH] = padOf(rules, padded);
  const w = cellsFor(Math.max(rules.minWidth, guide(rules.targetCellWidth)) + padW, cells.cellW, cells.gap);
  const h = cellsFor(Math.max(rules.minHeight, guide(rules.targetCellHeight)) + padH, cells.cellH, cells.gap);
  const limits = widgetLimits(rules, cells, grid, { w, h }, padded);
  return { w: Math.min(Math.max(w, limits.minW), limits.maxW), h: Math.min(Math.max(h, limits.minH), limits.maxH) };
}

/**
 * `AppWidgets.limits`: the spans that every known widget of the stack allows; the current span always stays allowed.
 * Null for a box that does not resize. Without a known widget: any size.
 */
export function boxLimits(item: AppWidgetItem, grid: AppWidgetGrid, cells: DpCells, rulesOf: (provider: string) => WidgetRules | undefined): WidgetLimits | null {
  const all = item.widgets.flatMap(provider => {
    const rules = rulesOf(provider);
    return rules === undefined ? [] : [widgetLimits(rules, cells, grid, item, item.padding ?? grid.padding)];
  });
  if (all.length === 0) {
    return { minW: 1, maxW: grid.columns, minH: 1, maxH: grid.rows };
  }
  const range = (low: number, high: number, now: number): [number, number] => (low <= high ? [low, high] : [now, now]);
  const [minW, maxW] = range(Math.max(...all.map(it => it.minW)), Math.min(...all.map(it => it.maxW)), item.w);
  const [minH, maxH] = range(Math.max(...all.map(it => it.minH)), Math.min(...all.map(it => it.maxH)), item.h);
  const limits = { minW: Math.min(minW, item.w), maxW: Math.max(maxW, item.w), minH: Math.min(minH, item.h), maxH: Math.max(maxH, item.h) };
  return limits.minW < limits.maxW || limits.minH < limits.maxH ? limits : null;
}

/** `AppWidgetGrid.nearestFree`: the free place of `w` × `h` whose top left is nearest to `col`, `row`. */
function nearestFree(grid: AppWidgetGrid, col: number, row: number, w: number, h: number): Rect | null {
  let best: Rect | null = null;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  for (let top = 0; top <= grid.rows - h; top++) {
    for (let left = 0; left <= grid.columns - w; left++) {
      const distance = Math.abs(left - col) + Math.abs(top - row);
      const rect = { col: left, row: top, w, h };
      if (distance < bestDistance && fits(grid.items, rect, gridSize(grid))) {
        best = rect;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/**
 * `AppWidgetGrid.placeNew`: the default size at `col`, `row` (moved left and up to stay inside the grid), else the
 * smallest size there, else the nearest free place of either size. Null: no room.
 */
export function placeNewBox(grid: AppWidgetGrid, col: number, row: number, size: { readonly w: number; readonly h: number }, limits: WidgetLimits): Rect | null {
  for (const [w, h] of [
    [size.w, size.h],
    [limits.minW, limits.minH],
  ] as const) {
    const rect = { col: Math.max(Math.min(col, grid.columns - w), 0), row: Math.max(Math.min(row, grid.rows - h), 0), w, h };
    if (fits(grid.items, rect, gridSize(grid))) {
      return rect;
    }
  }
  return nearestFree(grid, col, row, size.w, size.h) ?? nearestFree(grid, col, row, limits.minW, limits.minH);
}

/** `AppWidgetGrid.newId`: a box id that the grid does not use. */
export function newBoxId(grid: AppWidgetGrid): string {
  for (let n = grid.items.length + 1; ; n++) {
    if (!grid.items.some(item => item.id === `w${n}`)) {
      return `w${n}`;
    }
  }
}
