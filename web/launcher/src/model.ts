/**
 * The stored data of the bundled launcher panes: the app grids, the dock, the grid settings and the app list
 * settings. It is the data of the origin `LAUNCHER_ORIGIN` (`config.appData` in src/config.ts), one JSON value per
 * key. The grid panes and the app list share it. Agents change it through the sync server (docs/remote.md).
 *
 * | Key | Value |
 * |---|---|
 * | `grid` | `GridSettings` |
 * | `dock` | package names, left to right |
 * | `pane:<pane id>` | `GridPaneData`, one per grid pane |
 * | `drawer` | `DrawerSettings` |
 * | `known` | package names that are not new any more |
 * | `gestures` | `GlobalGestures` (actions.ts) |
 * | `dockGestures` | `ItemGestures` of dock apps, by package name (actions.ts) |
 *
 * Plain TypeScript without DOM types: React Native (src/seed.ts) and the tests use it too.
 */
import { DEFAULT_GLOBAL_GESTURES, parseDockGestures, parseGlobalGestures, parseItemGestures, type GlobalGestures, type ItemGestures } from './actions';
import type { Json } from './protocol';
import { parseWidget, type Widget } from './widget';

export type FolderTile = {
  readonly kind: 'folder';
  readonly name: string;
  readonly apps: ReadonlyArray<string>;
  /** What a folder larger than 1 × 1 does with apps that do not fit. */
  readonly overflow: FolderOverflow;
};
/** The apps that the person used last, newest first (`LauncherState.recents`), one app per cell. */
export type RecentsTile = { readonly kind: 'recents' };
/** A widget (widget.ts, README R38) of any size. It shows only: the tile takes the taps, long presses and drags. */
export type WidgetTile = { readonly kind: 'widget'; readonly widget: Widget };
export type Tile = { readonly kind: 'app'; readonly packageName: string } | FolderTile | RecentsTile | WidgetTile;
export type TileKind = Tile['kind'];

/** True for a tile that an app can drop on: an app makes a folder, a folder takes the app. */
export function takesApps(tile: Tile): boolean {
  return tile.kind === 'app' || tile.kind === 'folder';
}

export const FOLDER_OVERFLOWS = ['preview', 'horizontal', 'vertical'] as const;
/**
 * `preview`: the last spot shows a 2 × 2 grid of the next apps and opens the folder.
 * `horizontal` / `vertical`: the folder scrolls its apps sideways or up and down.
 */
export type FolderOverflow = (typeof FOLDER_OVERFLOWS)[number];

/** A tile on an app grid. A folder and the recent apps can span several cells; an app always spans one. */
export type GridItem = {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  readonly w: number;
  readonly h: number;
  readonly tile: Tile;
  /** Triggers bound to actions (actions.ts). Missing: the tile's own behaviour. */
  readonly gestures?: ItemGestures;
};

export type GridPaneData = { readonly items: ReadonlyArray<GridItem> };

export const ICON_SHAPES = ['circle', 'squircle', 'rounded', 'square'] as const;
export type IconShape = (typeof ICON_SHAPES)[number];

export const NOTIFICATION_DOTS = ['off', 'dot', 'count'] as const;
/** How icons show their notifications: nothing, a dot, or a dot with the count. */
export type NotificationDots = (typeof NOTIFICATION_DOTS)[number];

export const COLOR_SOURCES = ['fixed', 'wallpaper'] as const;
/** Where folders, panels and accents take their colours: Florb's own, or the wallpaper's palette (`Theme.palette`). */
export type ColorSource = (typeof COLOR_SOURCES)[number];

export type GridSettings = {
  readonly columns: number;
  readonly rows: number;
  /** Icon size in CSS pixels. */
  readonly iconSize: number;
  readonly showLabels: boolean;
  readonly iconShape: IconShape;
  readonly dockEnabled: boolean;
  /** No moving, resizing or removing. */
  readonly lockLayout: boolean;
  /** For every launcher pane of the bundled app: the grids and the app list. Missing: `dot`. */
  readonly notificationDots: NotificationDots;
  /** For every launcher pane of the bundled app. Missing: `fixed`. */
  readonly colors: ColorSource;
};

export type DrawerSettings = { readonly columns: number };

export const GRID_LIMITS = {
  columns: [3, 8],
  rows: [4, 10],
  iconSize: [36, 80],
  drawerColumns: [3, 7],
} as const;

export const DEFAULT_GRID: GridSettings = {
  columns: 5,
  rows: 7,
  iconSize: 54,
  showLabels: true,
  iconShape: 'rounded',
  dockEnabled: true,
  lockLayout: false,
  notificationDots: 'dot',
  colors: 'fixed',
};

export const DEFAULT_DRAWER: DrawerSettings = { columns: 5 };

export const KEYS = {
  grid: 'grid',
  dock: 'dock',
  drawer: 'drawer',
  known: 'known',
  gestures: 'gestures',
  dockGestures: 'dockGestures',
  pane: (paneId: string) => `pane:${paneId}`,
} as const;

export const PANE_KEY_PREFIX = 'pane:';

// --- Parsing ------------------------------------------------------------------------------------------------------

export class InvalidDataError extends Error {}

function fail(message: string): never {
  throw new InvalidDataError(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function int(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(`${what} is not a whole number`);
  }
  return value;
}

function inRange(value: unknown, [low, high]: readonly [number, number], what: string): number {
  const number = int(value, what);
  if (number < low || number > high) {
    fail(`${what} must be between ${low} and ${high}`);
  }
  return number;
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    fail(`${what} is not text`);
  }
  return value;
}

function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') {
    fail(`${what} is not true or false`);
  }
  return value;
}

function strings(value: unknown, what: string): string[] {
  if (!Array.isArray(value)) {
    fail(`${what} is not a list`);
  }
  return value.map((item, index) => str(item, `${what}[${index}]`));
}

function oneOf<T extends string>(value: unknown, options: ReadonlyArray<T>, what: string): T {
  const text = str(value, what);
  if (!(options as ReadonlyArray<string>).includes(text)) {
    fail(`${what} is unknown`);
  }
  return text as T;
}

function parseTile(value: unknown, what: string): Tile {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  if (value.kind === 'app') {
    return { kind: 'app', packageName: str(value.packageName, `${what}.packageName`) };
  }
  if (value.kind === 'folder') {
    return {
      kind: 'folder',
      name: str(value.name, `${what}.name`),
      apps: strings(value.apps, `${what}.apps`),
      overflow: oneOf(value.overflow, FOLDER_OVERFLOWS, `${what}.overflow`),
    };
  }
  if (value.kind === 'recents') {
    return { kind: 'recents' };
  }
  if (value.kind === 'widget') {
    return { kind: 'widget', widget: parseWidget(value.widget, `${what}.widget`, fail) };
  }
  fail(`${what}.kind is unknown`);
}

export function parseItem(value: unknown, what: string): GridItem {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const tile = parseTile(value.tile, `${what}.tile`);
  const item: GridItem = {
    id: str(value.id, `${what}.id`),
    col: int(value.col, `${what}.col`),
    row: int(value.row, `${what}.row`),
    w: int(value.w, `${what}.w`),
    h: int(value.h, `${what}.h`),
    tile,
    ...(value.gestures === undefined ? {} : { gestures: parseItemGestures(value.gestures, `${what}.gestures`) }),
  };
  if (item.w < 1 || item.h < 1 || item.col < 0 || item.row < 0) {
    fail(`${what} has a negative position or an empty size`);
  }
  if (tile.kind === 'app' && (item.w !== 1 || item.h !== 1)) {
    fail(`${what} is an app larger than one cell`);
  }
  return item;
}

export function parseGridPane(value: unknown, what = 'pane'): GridPaneData {
  if (!isObject(value) || !Array.isArray(value.items)) {
    fail(`${what}.items is not a list`);
  }
  const items = value.items.map((item, index) => parseItem(item, `${what}.items[${index}]`));
  if (new Set(items.map(item => item.id)).size !== items.length) {
    fail(`${what} has two items with the same id`);
  }
  return { items };
}

export function parseGridSettings(value: unknown, what = 'grid'): GridSettings {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return {
    columns: inRange(value.columns, GRID_LIMITS.columns, `${what}.columns`),
    rows: inRange(value.rows, GRID_LIMITS.rows, `${what}.rows`),
    iconSize: inRange(value.iconSize, GRID_LIMITS.iconSize, `${what}.iconSize`),
    showLabels: bool(value.showLabels, `${what}.showLabels`),
    iconShape: oneOf(value.iconShape, ICON_SHAPES, `${what}.iconShape`),
    dockEnabled: bool(value.dockEnabled, `${what}.dockEnabled`),
    lockLayout: bool(value.lockLayout, `${what}.lockLayout`),
    colors: value.colors === undefined ? DEFAULT_GRID.colors : oneOf(value.colors, COLOR_SOURCES, `${what}.colors`),
    notificationDots: value.notificationDots === undefined ? DEFAULT_GRID.notificationDots : oneOf(value.notificationDots, NOTIFICATION_DOTS, `${what}.notificationDots`),
  };
}

export function parseDrawerSettings(value: unknown, what = 'drawer'): DrawerSettings {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return { columns: inRange(value.columns, GRID_LIMITS.drawerColumns, `${what}.columns`) };
}

export function parsePackageList(value: unknown, what: string): string[] {
  return strings(value, what);
}

/** All launcher data, read from the stored keys. A missing key gets its default; a broken key throws. */
export type LauncherData = {
  readonly grid: GridSettings;
  readonly dock: ReadonlyArray<string>;
  readonly drawer: DrawerSettings;
  /** `null` until the app list ran once: then every installed app counts as known. */
  readonly known: ReadonlyArray<string> | null;
  /** Grid panes by pane id. A pane without stored data is empty. */
  readonly panes: Readonly<Record<string, GridPaneData>>;
  readonly gestures: GlobalGestures;
  readonly dockGestures: Readonly<Record<string, ItemGestures>>;
};

export function parseLauncherData(data: Readonly<Record<string, Json>>): LauncherData {
  const panes: Record<string, GridPaneData> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith(PANE_KEY_PREFIX)) {
      panes[key.slice(PANE_KEY_PREFIX.length)] = parseGridPane(value, key);
    }
  }
  return {
    grid: data[KEYS.grid] === undefined ? DEFAULT_GRID : parseGridSettings(data[KEYS.grid]),
    dock: data[KEYS.dock] === undefined ? [] : parsePackageList(data[KEYS.dock], KEYS.dock),
    drawer: data[KEYS.drawer] === undefined ? DEFAULT_DRAWER : parseDrawerSettings(data[KEYS.drawer]),
    known: data[KEYS.known] === undefined ? null : parsePackageList(data[KEYS.known], KEYS.known),
    panes,
    gestures: data[KEYS.gestures] === undefined ? DEFAULT_GLOBAL_GESTURES : parseGlobalGestures(data[KEYS.gestures]),
    dockGestures: data[KEYS.dockGestures] === undefined ? {} : parseDockGestures(data[KEYS.dockGestures]),
  };
}

/** Plain JSON for storage. The types are JSON already; this only tells TypeScript. */
export function toJson(
  value: GridSettings | DrawerSettings | GridPaneData | ReadonlyArray<string> | GlobalGestures | Readonly<Record<string, ItemGestures>>,
): Json {
  return value as unknown as Json;
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
