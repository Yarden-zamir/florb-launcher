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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intIn(value: unknown, [low, high]: readonly [number, number], what: string, fail: Fail): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
    fail(`${what} is not a whole number from ${low} to ${high}`);
  }
  return value;
}

const GRID_KEYS = ['columns', 'rows', 'screenRows', 'gap', 'margin', 'padding', 'radius', 'items'];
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
  return { columns, rows, screenRows, gap, margin, padding: value.padding, radius, items };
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

export function removeAppWidgetItem(grid: AppWidgetGrid, id: string): AppWidgetGrid {
  return { ...grid, items: grid.items.filter(item => item.id !== id) };
}

/** A side or a corner of a resize frame: the edges that it moves. */
export type Edges = { readonly left: boolean; readonly top: boolean; readonly right: boolean; readonly bottom: boolean };

/**
 * `rect` with the edges of `edges` moved by `cols` and `rows` cells. The other edges stay; the box keeps at least one
 * cell and stays inside the grid. The same rule as `AppWidgetGrid.resize` in AppWidgetGrid.kt, without widget limits.
 */
export function resizeRect(rect: Rect, edges: Edges, cols: number, rows: number, size: GridSize): Rect {
  const axis = (start: number, length: number, low: boolean, high: boolean, delta: number, cells: number): [number, number] => {
    if (high) {
      return [start, Math.min(Math.max(length + delta, 1), cells - start)];
    }
    if (low) {
      const end = start + length;
      const begin = Math.min(Math.max(start + delta, 0), end - 1);
      return [begin, end - begin];
    }
    return [start, length];
  };
  const [col, w] = axis(rect.col, rect.w, edges.left, edges.right, cols, size.columns);
  const [row, h] = axis(rect.row, rect.h, edges.top, edges.bottom, rows, size.rows);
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
