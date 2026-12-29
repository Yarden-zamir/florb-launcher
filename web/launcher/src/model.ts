/**
 * The stored data of the bundled launcher panes: the app grids, the dock, the grid settings and the app list
 * settings. It is the data of the origin `LAUNCHER_ORIGIN` (`config.appData` in src/config.ts), one JSON value per
 * key. The grid panes and the app list share it. Agents change it through the sync server (docs/remote.md).
 *
 * | Key | Value |
 * |---|---|
 * | `grid` | `GridSettings` |
 * | `dock` | `DockEntry` list, left to right |
 * | `pane:<pane id>` | `GridPaneData`, one per grid pane |
 * | `drawer` | `DrawerSettings` |
 * | `known` | package names that are not new any more |
 * | `gestures` | `GlobalGestures` (actions.ts) |
 * | `reflow` | `ReflowBase`: the layout before the last change of columns or rows (reflow.ts) |
 * | `tags` | `Tags` of apps (rules/tags.ts, README R71) |
 * | `canvas:<pane id>` | `CanvasData`, one per canvas pane (README R75) |
 * | `focus` | `FocusData`: the focus modes (focus.ts, README R81) |
 *
 * Folder styles (README R85): `grid.folderStyle` for every folder, `grid.dynamicStyle` over it for dynamic folders, and
 * `style` of one folder over both (folderStyle.ts `resolveFolderStyle`).
 *
 * The same tile can be on a grid any number of times: on the grid, in folders and in the dock (README R43). Each copy
 * has its own id, so a move, a remove, Undo, gestures and the icon size act on one copy.
 * Plain TypeScript without DOM types: React Native (src/seed.ts) and the tests use it too.
 */
import { DEFAULT_GLOBAL_GESTURES, parseGlobalGestures, parseItemGestures, type GlobalGestures, type ItemGestures } from './actions';
import { ADDRESS_LIMIT, DETAIL_ACTIONS, GLANCE_CITY_LIMIT, isHttpsAddress, isPackageName, parseDetailRef, type ContactAction, type DetailRef, type Json, type Request } from './protocol';
import type { FocusData } from './focus';
import { keep } from './keep';
import { parseAppRule, type AppRule } from './rules/rule';
import { parseTags, type Tags } from './rules/tags';
import { parseWidget, type Widget } from './widget';
import { isPaneColor, type PaneColor } from '../../../src/color';

/**
 * A tile of one cell in a folder or the dock (README R43). `gestures` and `iconScale` act in the dock; in a folder
 * they stay with the tile and act again when it leaves the folder.
 */
export type DockEntry = {
  readonly id: string;
  readonly tile: IconTile;
  readonly gestures?: ItemGestures;
  /** Apps only: the icon size relative to the grid icon size (`ICON_SCALE`). Missing: 1. */
  readonly iconScale?: number;
};
/** A tile in a folder: the same shape as a dock entry, so a tile moves between the grid, folders and the dock. */
export type FolderEntry = DockEntry;

/** What a folder and a dynamic folder share: every folder setting works on both (README R85). */
export type FolderLook = {
  readonly name: string;
  /** What a folder larger than 1 × 1 does with tiles that do not fit. */
  readonly overflow: FolderOverflow;
  /**
   * "Show as its first app" (README R28): the box shows the folder's first app, a tap opens that app, and a swipe up
   * opens the folder. For a dynamic folder, the first app of its rule now. A folder without an app shows as a folder.
   */
  readonly cover?: true;
  /** This folder's own style, over the defaults of `GridSettings` (README R85). */
  readonly style?: FolderStyle;
};

export type FolderTile = FolderLook & {
  readonly kind: 'folder';
  readonly tiles: ReadonlyArray<FolderEntry>;
};
/**
 * A folder whose apps come from a rule (README R70, docs/rules.md): the phone computes them, the layout holds only the
 * rule. It looks like a folder, with a small rule mark (FolderTile.tsx), and has every folder setting (`FolderLook`).
 */
export type DynamicFolderTile = FolderLook & { readonly kind: 'dynamic'; readonly rule: AppRule };
/** A widget (widget.ts, README R38) of any size. It shows only: the tile takes the taps, long presses and drags. */
export type WidgetTile = { readonly kind: 'widget'; readonly widget: Widget };
/**
 * A pane of the layout, shown on the grid at the tile's place (README R68). Any kind of pane: the phone puts the pane's
 * own view behind the page there. The pane takes taps and scrolls; a long press belongs to the tile. With `showName`,
 * the pane's name shows under it.
 */
export type PortalTile = { readonly kind: 'portal'; readonly paneId: string; readonly showName?: true };
/**
 * At a Glance (README R74): the date, the next calendar event, the weather and the status lines of panes, like the
 * Pixel launcher's. A tile of any size. `lines`: the rows kept for status lines (0 to 3), so the tile never changes
 * when lines come. `city`: the weather's place; missing: the phone's coarse location. `weatherApp`: the app that a tap
 * on the weather opens; missing: a web search for the weather.
 */
export type GlanceTile = {
  readonly kind: 'glance';
  readonly lines: number;
  readonly units: TemperatureUnit;
  readonly city?: string;
  readonly weatherApp?: string;
};
export const TEMPERATURE_UNITS = ['celsius', 'fahrenheit'] as const;
export type TemperatureUnit = (typeof TEMPERATURE_UNITS)[number];
export const GLANCE_LINES = [0, 3] as const;
export type AppTile = { readonly kind: 'app'; readonly packageName: string };
/** An app shortcut (README R47). A tap starts it, like the `shortcut` action. */
export type ShortcutTile = { readonly kind: 'shortcut'; readonly packageName: string; readonly shortcutId: string; readonly label: string };
/**
 * A contact (README R47): its lookup key and its name. The phone reads its photo when it shows it; the layout never
 * holds the photo. With `detail` (README R55), a tap does that action on one detail (call a number, navigate to an
 * address); the layout holds the detail's kind, label and place, never the number or the address.
 */
export type ContactTile = {
  readonly kind: 'contact';
  readonly lookupKey: string;
  readonly label: string;
  readonly detail?: DetailRef & { readonly action: ContactAction };
};
/** An https address (README R47). A tap opens it outside the launcher. */
/** `icon`: an https image (the site's icon, README R61); missing: a link sign. */
export type LinkTile = { readonly kind: 'link'; readonly url: string; readonly label: string; readonly icon?: string };
/** A tile of one cell with an icon and a name. */
/**
 * A tile of a kind that this version does not know: a newer Florb or the layout editor wrote it. `stored` is the tile as
 * it came, and `toJson` writes that again, so the tile stays in the layout. It shows as an empty icon; it can move and
 * go, also when it is larger than one cell, but it never goes into a folder or the dock.
 */
export type UnknownTile = { readonly kind: 'unknown'; readonly label: string; readonly stored: { readonly [key: string]: Json } };
/** The tiles of one cell. */
export type IconTile = AppTile | ShortcutTile | ContactTile | LinkTile | UnknownTile;
export type Tile = IconTile | FolderTile | DynamicFolderTile | WidgetTile | PortalTile | GlanceTile;
export type TileKind = Tile['kind'];

const ICON_TILE_KINDS: ReadonlyArray<TileKind> = ['app', 'shortcut', 'contact', 'link', 'unknown'];

/** True for a tile of one cell: it never resizes, and it goes into folders and the dock. */
export function isIconTile(tile: Tile | TextTile): tile is IconTile {
  return (ICON_TILE_KINDS as ReadonlyArray<string>).includes(tile.kind);
}

/**
 * True for a tile that a tile of one cell can drop on: another makes a folder, a folder takes it, a dynamic folder pins
 * an app (README R70).
 */
export function takesTiles(tile: Tile): boolean {
  return (isIconTile(tile) && tile.kind !== 'unknown') || tile.kind === 'folder' || tile.kind === 'dynamic';
}

/** A folder or a dynamic folder: both show the folder box, the folder slots and a name. */
export type AnyFolderTile = FolderTile | DynamicFolderTile;
export function isFolder(tile: Tile | TextTile): tile is AnyFolderTile {
  return tile.kind === 'folder' || tile.kind === 'dynamic';
}

/** The longest folder name. */
export const NAME_LIMIT = 40;

/** The limits of the fields of shortcut, contact and link tiles. The phone checks the same (`BridgeMessages`). */
export const TILE_LIMITS = { label: 200, shortcutId: 500, lookupKey: 1000, url: ADDRESS_LIMIT, paneId: 100 } as const;

export const FOLDER_OVERFLOWS = ['preview', 'horizontal', 'vertical'] as const;
/**
 * `preview`: the last spot shows a preview of the next apps (2 × 2 or 3 × 3, `FolderStyle.preview`) and opens the folder.
 * `horizontal` / `vertical`: the folder scrolls its apps sideways or up and down.
 */
export type FolderOverflow = (typeof FOLDER_OVERFLOWS)[number];

export const FOLDER_PREVIEWS = [2, 3] as const;
/** Apps on each side of a folder preview: 2 × 2 or 3 × 3. */
export type FolderPreview = (typeof FOLDER_PREVIEWS)[number];
export const FOLDER_COLUMNS = [3, 4] as const;
/** Columns of the open folder. */
export type FolderColumns = (typeof FOLDER_COLUMNS)[number];
/** The blur behind the open folder, in CSS pixels. */
export const FOLDER_BLUR = [0, 24] as const;
export const FOLDER_BLUR_STEP = 4;

/**
 * The look of folders (README R85): outside, the box on the grid; inside, the open folder. Each field is optional. A
 * missing field takes the next default: the folder's own style, then `grid.dynamicStyle` for a dynamic folder, then
 * `grid.folderStyle`, then Florb's look (folderStyle.ts).
 */
export type FolderStyle = {
  /** The colour of the box. Florb's look: the theme's folder colour. */
  readonly box?: PaneColor;
  /** The corner of the box. Florb's look: the corner of the icons (`iconShape`). */
  readonly corner?: IconShape;
  /** The thin rim of the box. Florb's look: true. */
  readonly border?: boolean;
  /** No name under the box. Florb's look: false. With "App names under icons" off, no folder shows a name. */
  readonly hideName?: boolean;
  /** Apps on each side of the preview of a 1 × 1 box and of the last spot that opens the folder. Florb's look: 2. */
  readonly preview?: FolderPreview;
  /** The colour behind the open folder. Florb's look: the theme's dim. */
  readonly panel?: PaneColor;
  /** The blur of the grid behind the open folder, in CSS pixels. Florb's look: 0. */
  readonly blur?: number;
  /** Columns of the open folder. Florb's look: 3. */
  readonly columns?: FolderColumns;
};

/** A tile on an app grid. A folder, a dynamic folder, a widget and a portal can span several cells; an app always spans one. */
export type GridItem = {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  readonly w: number;
  readonly h: number;
  readonly tile: Tile;
  /** Triggers bound to actions (actions.ts). Missing: the tile's own behaviour. */
  readonly gestures?: ItemGestures;
  /** Apps only: the icon size relative to the grid icon size (`ICON_SCALE`). Missing: 1. */
  readonly iconScale?: number;
};

export type GridPaneData = { readonly items: ReadonlyArray<GridItem> };

export const TEXT_ALIGNS = ['start', 'center', 'end'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];
/** A text label on a canvas (README R75): plain text in the label colour. Only a canvas holds it. */
export type TextTile = { readonly kind: 'text'; readonly text: string; readonly size: number; readonly bold: boolean; readonly align: TextAlign };
/** What a canvas holds: any tile of a grid, or a text label. */
export type CanvasTile = Tile | TextTile;

/**
 * A tile on a canvas (README R75): its box in CSS pixels from the pane's top left, and its turn in degrees. The order of
 * `CanvasData.items` is the order of the layers: the last one is on top.
 */
export type CanvasItem = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Degrees clockwise. Missing: 0. A portal never turns: the pane's own view behind the page cannot. */
  readonly rotation?: number;
  readonly tile: CanvasTile;
};

export type CanvasData = {
  /** Moves and sizes snap to `CANVAS_SNAP` pixels, and turns to 15°. */
  readonly snap: boolean;
  readonly items: ReadonlyArray<CanvasItem>;
};

export const CANVAS_SNAP = 8;
export const CANVAS_LIMITS = {
  items: 200,
  size: [24, 4000],
  position: [-4000, 8000],
  rotation: [-180, 180],
  textSize: [10, 120],
  text: 500,
} as const;
export const EMPTY_CANVAS: CanvasData = { snap: true, items: [] };

/**
 * The layout before the last change of columns or rows, and its size. Every new size is computed from it, so a return
 * to that size gives this layout back exactly (reflow.ts).
 */
export type ReflowBase = {
  readonly columns: number;
  readonly rows: number;
  /** The items of each grid pane, by pane id. */
  readonly panes: Readonly<Record<string, ReadonlyArray<GridItem>>>;
  readonly dock: ReadonlyArray<DockEntry>;
};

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
  /** App slots of a folder per cell that it spans, on each axis (`folderSlots`). Missing: 1.5. */
  readonly folderDensity: number;
  /** Milliseconds that a drag rests on a folder before the folder opens under it (README R58). Missing: 600. */
  readonly folderOpenDelay: number;
  /**
   * Widgets and portals share cells with other tiles (README R77): a drop on them lands on top, and the order of the
   * items is the order of the layers. Missing: false.
   */
  readonly allowOverlap: boolean;
  /** The style of every folder (README R85). Missing: empty, Florb's look. */
  readonly folderStyle: FolderStyle;
  /** The style of dynamic folders, over `folderStyle` (README R85). Missing: empty. */
  readonly dynamicStyle: FolderStyle;
};

export type DrawerSettings = { readonly columns: number };

export const GRID_LIMITS = {
  columns: [3, 8],
  rows: [4, 10],
  iconSize: [36, 80],
  drawerColumns: [3, 7],
  folderDensity: [1, 2],
  folderOpenDelay: [300, 1500],
} as const;

export const FOLDER_DENSITY_STEP = 0.25;
export const FOLDER_OPEN_DELAY_STEP = 100;
/** The smallest and the largest icon scale of one app (`GridItem.iconScale`, `DockEntry.iconScale`). */
export const ICON_SCALE = [0.75, 1.75] as const;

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
  folderDensity: 1.5,
  folderOpenDelay: 600,
  allowOverlap: false,
  folderStyle: {},
  dynamicStyle: {},
};

export const DEFAULT_DRAWER: DrawerSettings = { columns: 5 };

export const KEYS = {
  grid: 'grid',
  dock: 'dock',
  drawer: 'drawer',
  known: 'known',
  gestures: 'gestures',
  reflow: 'reflow',
  tags: 'tags',
  focus: 'focus',
  pane: (paneId: string) => `pane:${paneId}`,
  canvas: (paneId: string) => `canvas:${paneId}`,
} as const;

export const PANE_KEY_PREFIX = 'pane:';
export const CANVAS_KEY_PREFIX = 'canvas:';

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

function finite(value: unknown, [low, high]: readonly [number, number], what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    fail(`${what} must be a number between ${low} and ${high}`);
  }
  return value;
}

function parseFolderDensity(value: unknown, what: string): number {
  const density = finite(value, GRID_LIMITS.folderDensity, what);
  if (!Number.isInteger(density / FOLDER_DENSITY_STEP)) {
    fail(`${what} must be a step of ${FOLDER_DENSITY_STEP}`);
  }
  return density;
}

export function parseIconScale(value: unknown, what: string): number {
  return finite(value, ICON_SCALE, what);
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    fail(`${what} is not text`);
  }
  return value;
}

/** Text of 1 to `limit` characters. */
function boundedText(value: unknown, limit: number, what: string): string {
  const result = str(value, what);
  if (result.length === 0 || result.length > limit) {
    fail(`${what} is not text of 1 to ${limit} characters`);
  }
  return result;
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

/** The gestures and the icon scale of a grid item or an entry. An icon scale only on an app. */
function parseExtras(value: Record<string, unknown>, tile: Tile, what: string): Pick<GridItem, 'gestures' | 'iconScale'> {
  if (tile.kind !== 'app' && tile.kind !== 'unknown' && value.iconScale !== undefined) {
    fail(`${what} has an icon scale but is not an app`);
  }
  return {
    ...(value.gestures === undefined ? {} : { gestures: parseItemGestures(value.gestures, `${what}.gestures`) }),
    ...(value.iconScale === undefined ? {} : { iconScale: parseIconScale(value.iconScale, `${what}.iconScale`) }),
  };
}

function parseEntry(value: unknown, what: string): DockEntry {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const tile = parseTile(value.tile, `${what}.tile`);
  if (!isIconTile(tile)) {
    fail(`${what}.tile is a ${tile.kind}: only a tile of one cell goes into a folder or the dock`);
  }
  return keep(value, { id: str(value.id, `${what}.id`), tile, ...parseExtras(value, tile, what) });
}

/** A tile of one cell (`IconTile`): what a focus mode shows in place of another (focus.ts). */
export function parseIconTile(value: unknown, what: string): IconTile {
  const tile = parseTile(value, what);
  if (!isIconTile(tile)) {
    fail(`${what} is a ${tile.kind}, not a tile of one cell`);
  }
  return tile;
}

function parseEntries(value: unknown, what: string): DockEntry[] {
  if (!Array.isArray(value)) {
    fail(`${what} is not a list`);
  }
  return value.map((entry, index) => parseEntry(entry, `${what}[${index}]`));
}

function parseTileDetail(value: unknown, what: string): DetailRef & { readonly action: ContactAction } {
  let ref: DetailRef;
  try {
    ref = parseDetailRef(value, what);
  } catch (problem) {
    if (problem instanceof TypeError) {
      fail(problem.message);
    }
    throw problem;
  }
  const action = (value as Record<string, unknown>).action;
  const allowed: ReadonlyArray<string> = DETAIL_ACTIONS[ref.kind];
  if (typeof action !== 'string' || !allowed.includes(action)) {
    fail(`${what}.action is not one of ${allowed.join(', ')}`);
  }
  return keep(value as Record<string, unknown>, { ...ref, action: action as ContactAction });
}

/** The request of a tap on a contact tile: the card, or the tile's action on its detail. */
export function contactRequest(tile: ContactTile): Request {
  if (tile.detail === undefined) {
    return { type: 'openContact', key: tile.lookupKey };
  }
  const { action, ...detail } = tile.detail;
  return { type: 'openContact', key: tile.lookupKey, detail, action };
}

function color(value: unknown, what: string): PaneColor {
  const text = str(value, what);
  if (!isPaneColor(text)) {
    fail(`${what} is not a colour #RRGGBBAA`);
  }
  return text;
}

/** A folder style (README R85). */
export function parseFolderStyle(value: unknown, what: string): FolderStyle {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const number = <T extends number>(field: unknown, options: ReadonlyArray<T>, where: string): T => {
    if (!(options as ReadonlyArray<unknown>).includes(field)) {
      fail(`${where} is not one of ${options.join(', ')}`);
    }
    return field as T;
  };
  return keep(value, {
    ...(value.box === undefined ? {} : { box: color(value.box, `${what}.box`) }),
    ...(value.corner === undefined ? {} : { corner: oneOf(value.corner, ICON_SHAPES, `${what}.corner`) }),
    ...(value.border === undefined ? {} : { border: bool(value.border, `${what}.border`) }),
    ...(value.hideName === undefined ? {} : { hideName: bool(value.hideName, `${what}.hideName`) }),
    ...(value.preview === undefined ? {} : { preview: number(value.preview, FOLDER_PREVIEWS, `${what}.preview`) }),
    ...(value.panel === undefined ? {} : { panel: color(value.panel, `${what}.panel`) }),
    ...(value.blur === undefined ? {} : { blur: inRange(value.blur, FOLDER_BLUR, `${what}.blur`) }),
    ...(value.columns === undefined ? {} : { columns: number(value.columns, FOLDER_COLUMNS, `${what}.columns`) }),
  });
}

/** The settings that a folder and a dynamic folder share, without the name, whose rules differ (`FolderLook`). */
function parseFolderLook(value: Record<string, unknown>, what: string): Omit<FolderLook, 'name'> {
  if (value.cover !== undefined && value.cover !== true) {
    fail(`${what}.cover is not true`);
  }
  return {
    overflow: oneOf(value.overflow, FOLDER_OVERFLOWS, `${what}.overflow`),
    ...(value.cover === true ? { cover: true as const } : {}),
    ...(value.style === undefined ? {} : { style: parseFolderStyle(value.style, `${what}.style`) }),
  };
}

function parseTile(value: unknown, what: string): Tile {
  if (!isObject(value) || typeof value.kind !== 'string') {
    fail(`${what} is no tile: it is not an object with a kind`);
  }
  const tile = parseKnownTile(value, what);
  return tile === null ? { kind: 'unknown', label: 'Needs a newer Florb', stored: value as UnknownTile['stored'] } : keep(value, tile);
}

/** The tile, or null for a kind that this version does not know. */
function parseKnownTile(value: Readonly<Record<string, unknown>>, what: string): Tile | null {
  if (value.kind === 'app') {
    return { kind: 'app', packageName: str(value.packageName, `${what}.packageName`) };
  }
  if (value.kind === 'folder') {
    return {
      kind: 'folder',
      name: str(value.name, `${what}.name`),
      tiles: parseEntries(value.tiles, `${what}.tiles`),
      ...parseFolderLook(value, what),
    };
  }
  if (value.kind === 'shortcut') {
    return {
      kind: 'shortcut',
      packageName: boundedText(value.packageName, 255, `${what}.packageName`),
      shortcutId: boundedText(value.shortcutId, TILE_LIMITS.shortcutId, `${what}.shortcutId`),
      label: boundedText(value.label, TILE_LIMITS.label, `${what}.label`),
    };
  }
  if (value.kind === 'contact') {
    const tile = { kind: 'contact', lookupKey: boundedText(value.lookupKey, TILE_LIMITS.lookupKey, `${what}.lookupKey`), label: boundedText(value.label, TILE_LIMITS.label, `${what}.label`) } as const;
    return value.detail === undefined ? tile : { ...tile, detail: parseTileDetail(value.detail, `${what}.detail`) };
  }
  if (value.kind === 'link') {
    if (!isHttpsAddress(value.url)) {
      fail(`${what}.url is not an https address of at most ${TILE_LIMITS.url} characters`);
    }
    if (value.icon !== undefined && !isHttpsAddress(value.icon)) {
      fail(`${what}.icon is not an https address of at most ${TILE_LIMITS.url} characters`);
    }
    return { kind: 'link', url: value.url, label: boundedText(value.label, TILE_LIMITS.label, `${what}.label`), ...(value.icon === undefined ? {} : { icon: value.icon }) };
  }
  if (value.kind === 'dynamic') {
    return {
      kind: 'dynamic',
      name: boundedText(value.name, NAME_LIMIT, `${what}.name`),
      rule: parseAppRule(value.rule, `${what}.rule`, fail),
      ...parseFolderLook(value, what),
    };
  }
  if (value.kind === 'widget') {
    return { kind: 'widget', widget: parseWidget(value.widget, `${what}.widget`, fail) };
  }
  if (value.kind === 'portal') {
    const tile = { kind: 'portal', paneId: boundedText(value.paneId, TILE_LIMITS.paneId, `${what}.paneId`) } as const;
    if (value.showName !== undefined && value.showName !== true) {
      fail(`${what}.showName is not true`);
    }
    return value.showName === true ? { ...tile, showName: true } : tile;
  }
  if (value.kind === 'glance') {
    return parseGlance(value, what);
  }
  return null;
}

function parseGlance(value: Record<string, unknown>, what: string): GlanceTile {
  const tile: GlanceTile = { kind: 'glance', lines: inRange(value.lines, GLANCE_LINES, `${what}.lines`), units: oneOf(value.units, TEMPERATURE_UNITS, `${what}.units`) };
  const city = value.city === undefined ? undefined : boundedText(value.city, GLANCE_CITY_LIMIT, `${what}.city`);
  if (value.weatherApp !== undefined && !isPackageName(value.weatherApp)) {
    fail(`${what}.weatherApp is not a package name`);
  }
  return { ...tile, ...(city === undefined ? {} : { city }), ...(value.weatherApp === undefined ? {} : { weatherApp: value.weatherApp as string }) };
}

export function parseItem(value: unknown, what: string): GridItem {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const tile = parseTile(value.tile, `${what}.tile`);
  const item: GridItem = keep(value, {
    id: str(value.id, `${what}.id`),
    col: int(value.col, `${what}.col`),
    row: int(value.row, `${what}.row`),
    w: int(value.w, `${what}.w`),
    h: int(value.h, `${what}.h`),
    tile,
    ...parseExtras(value, tile, what),
  });
  if (item.w < 1 || item.h < 1 || item.col < 0 || item.row < 0) {
    fail(`${what} has a negative position or an empty size`);
  }
  if (isIconTile(tile) && tile.kind !== 'unknown' && (item.w !== 1 || item.h !== 1)) {
    fail(`${what} is a tile of one cell (${tile.kind}) but larger`);
  }
  return item;
}

/** Every id of a grid: its items and the tiles in its folders. */
export function idsOf(items: ReadonlyArray<GridItem>): string[] {
  return items.flatMap(item => [item.id, ...(item.tile.kind === 'folder' ? item.tile.tiles.map(entry => entry.id) : [])]);
}

function parseItems(value: unknown, what: string): GridItem[] {
  if (!Array.isArray(value)) {
    fail(`${what} is not a list`);
  }
  const items = value.map((item, index) => parseItem(item, `${what}[${index}]`));
  const ids = idsOf(items);
  if (new Set(ids).size !== ids.length) {
    fail(`${what} has two items or folder tiles with the same id`);
  }
  return items;
}

function parseCanvasItem(value: unknown, what: string): CanvasItem {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const tile: CanvasTile =
    isObject(value.tile) && value.tile.kind === 'text'
      ? keep(value.tile, {
          kind: 'text',
          text: boundedText(value.tile.text, CANVAS_LIMITS.text, `${what}.tile.text`),
          size: inRange(value.tile.size, CANVAS_LIMITS.textSize, `${what}.tile.size`),
          bold: bool(value.tile.bold, `${what}.tile.bold`),
          align: oneOf(value.tile.align, TEXT_ALIGNS, `${what}.tile.align`),
        } satisfies TextTile)
      : parseTile(value.tile, `${what}.tile`);
  const rotation = value.rotation === undefined ? 0 : inRange(value.rotation, CANVAS_LIMITS.rotation, `${what}.rotation`);
  if (rotation !== 0 && tile.kind === 'portal') {
    fail(`${what} is a portal that turns: a portal cannot turn`);
  }
  return keep(value, {
    id: str(value.id, `${what}.id`),
    x: inRange(value.x, CANVAS_LIMITS.position, `${what}.x`),
    y: inRange(value.y, CANVAS_LIMITS.position, `${what}.y`),
    w: inRange(value.w, CANVAS_LIMITS.size, `${what}.w`),
    h: inRange(value.h, CANVAS_LIMITS.size, `${what}.h`),
    ...(rotation === 0 ? {} : { rotation }),
    tile,
  });
}

export function parseCanvas(value: unknown, what = 'canvas'): CanvasData {
  if (!isObject(value) || !Array.isArray(value.items)) {
    fail(`${what}.items is not a list`);
  }
  if (value.items.length > CANVAS_LIMITS.items) {
    fail(`${what} has more than ${CANVAS_LIMITS.items} items`);
  }
  const items = value.items.map((item, index) => parseCanvasItem(item, `${what}.items[${index}]`));
  const ids = items.flatMap(item => [item.id, ...(item.tile.kind === 'folder' ? item.tile.tiles.map(entry => entry.id) : [])]);
  if (new Set(ids).size !== ids.length) {
    fail(`${what} has two items or folder tiles with the same id`);
  }
  return keep(value, { snap: bool(value.snap, `${what}.snap`), items });
}

export function parseDock(value: unknown, what = 'dock'): DockEntry[] {
  const entries = parseEntries(value, what);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) {
    fail(`${what} has two tiles with the same id`);
  }
  return entries;
}

export function parseGridPane(value: unknown, what = 'pane'): GridPaneData {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return keep(value, { items: parseItems(value.items, `${what}.items`) });
}

export function parseReflowBase(value: unknown, what = 'reflow'): ReflowBase {
  if (!isObject(value) || !isObject(value.panes)) {
    fail(`${what}.panes is not an object`);
  }
  return keep(value, {
    columns: inRange(value.columns, GRID_LIMITS.columns, `${what}.columns`),
    rows: inRange(value.rows, GRID_LIMITS.rows, `${what}.rows`),
    panes: Object.fromEntries(Object.entries(value.panes).map(([paneId, items]) => [paneId, parseItems(items, `${what}.panes.${paneId}`)])),
    dock: parseDock(value.dock, `${what}.dock`),
  });
}

export function parseGridSettings(value: unknown, what = 'grid'): GridSettings {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return keep(value, {
    columns: inRange(value.columns, GRID_LIMITS.columns, `${what}.columns`),
    rows: inRange(value.rows, GRID_LIMITS.rows, `${what}.rows`),
    iconSize: inRange(value.iconSize, GRID_LIMITS.iconSize, `${what}.iconSize`),
    showLabels: bool(value.showLabels, `${what}.showLabels`),
    iconShape: oneOf(value.iconShape, ICON_SHAPES, `${what}.iconShape`),
    dockEnabled: bool(value.dockEnabled, `${what}.dockEnabled`),
    lockLayout: bool(value.lockLayout, `${what}.lockLayout`),
    colors: value.colors === undefined ? DEFAULT_GRID.colors : oneOf(value.colors, COLOR_SOURCES, `${what}.colors`),
    notificationDots: value.notificationDots === undefined ? DEFAULT_GRID.notificationDots : oneOf(value.notificationDots, NOTIFICATION_DOTS, `${what}.notificationDots`),
    folderDensity: value.folderDensity === undefined ? DEFAULT_GRID.folderDensity : parseFolderDensity(value.folderDensity, `${what}.folderDensity`),
    folderOpenDelay: value.folderOpenDelay === undefined ? DEFAULT_GRID.folderOpenDelay : inRange(value.folderOpenDelay, GRID_LIMITS.folderOpenDelay, `${what}.folderOpenDelay`),
    allowOverlap: value.allowOverlap === undefined ? DEFAULT_GRID.allowOverlap : bool(value.allowOverlap, `${what}.allowOverlap`),
    folderStyle: value.folderStyle === undefined ? DEFAULT_GRID.folderStyle : parseFolderStyle(value.folderStyle, `${what}.folderStyle`),
    dynamicStyle: value.dynamicStyle === undefined ? DEFAULT_GRID.dynamicStyle : parseFolderStyle(value.dynamicStyle, `${what}.dynamicStyle`),
  });
}

export function parseDrawerSettings(value: unknown, what = 'drawer'): DrawerSettings {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return keep(value, { columns: inRange(value.columns, GRID_LIMITS.drawerColumns, `${what}.columns`) });
}

export function parsePackageList(value: unknown, what: string): string[] {
  return strings(value, what);
}

/** All launcher data, read from the stored keys. A missing key gets its default; a broken key throws. */
export type LauncherData = {
  readonly grid: GridSettings;
  readonly dock: ReadonlyArray<DockEntry>;
  readonly drawer: DrawerSettings;
  /** `null` until the app list ran once: then every installed app counts as known. */
  readonly known: ReadonlyArray<string> | null;
  /** Grid panes by pane id. A pane without stored data is empty. */
  readonly panes: Readonly<Record<string, GridPaneData>>;
  /** Canvas panes by pane id (README R75). A canvas without stored data is `EMPTY_CANVAS`. */
  readonly canvases: Readonly<Record<string, CanvasData>>;
  readonly gestures: GlobalGestures;
  /** Null when no change of columns or rows is kept. */
  readonly reflow: ReflowBase | null;
  readonly tags: Tags;
};

export function parseLauncherData(data: Readonly<Record<string, Json>>): LauncherData {
  const panes: Record<string, GridPaneData> = {};
  const canvases: Record<string, CanvasData> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith(PANE_KEY_PREFIX)) {
      panes[key.slice(PANE_KEY_PREFIX.length)] = parseGridPane(value, key);
    } else if (key.startsWith(CANVAS_KEY_PREFIX)) {
      canvases[key.slice(CANVAS_KEY_PREFIX.length)] = parseCanvas(value, key);
    }
  }
  return {
    grid: data[KEYS.grid] === undefined ? DEFAULT_GRID : parseGridSettings(data[KEYS.grid]),
    dock: data[KEYS.dock] === undefined ? [] : parseDock(data[KEYS.dock]),
    drawer: data[KEYS.drawer] === undefined ? DEFAULT_DRAWER : parseDrawerSettings(data[KEYS.drawer]),
    known: data[KEYS.known] === undefined ? null : parsePackageList(data[KEYS.known], KEYS.known),
    panes,
    canvases,
    gestures: data[KEYS.gestures] === undefined ? DEFAULT_GLOBAL_GESTURES : parseGlobalGestures(data[KEYS.gestures]),
    reflow: data[KEYS.reflow] === undefined ? null : parseReflowBase(data[KEYS.reflow]),
    tags: data[KEYS.tags] === undefined ? {} : parseTags(data[KEYS.tags], KEYS.tags, fail),
  };
}

/** `value` with each `UnknownTile` as the tile that it came from. */
function withStoredTiles(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withStoredTiles);
  }
  if (!isObject(value)) {
    return value;
  }
  return value.kind === 'unknown' && isObject(value.stored) ? value.stored : Object.fromEntries(Object.entries(value).map(([key, part]) => [key, withStoredTiles(part)]));
}

/** Plain JSON for storage. */
export function toJson(value: GridSettings | DrawerSettings | GridPaneData | CanvasData | ReflowBase | ReadonlyArray<string> | ReadonlyArray<DockEntry> | GlobalGestures | Tags | FocusData): Json {
  return withStoredTiles(value) as Json;
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
