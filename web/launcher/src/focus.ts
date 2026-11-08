/**
 * Focus modes (README R81): named modes, like Work or Night, that change only what shows. A mode never deletes: the
 * layout keeps every pane, tile and dock tile, and the mode says what shows in their place while it is on.
 *
 * The modes are in the launcher data key `focus` (`FocusData`), so they sync with the layout. Which mode is on is the
 * phone's own state (`FocusState` of protocol.ts): the phone keeps it and never sends it to the sync server.
 *
 * Who applies what:
 * - The phone (FocusModes.kt): the cells of the panes on the map (show, hide, another Home) and the page dots.
 * - The launcher pages (this file): the tiles of the grids, the dock, the colours and the hidden apps.
 * - React Native (src/focus.ts): the icon pack.
 *
 * Plain TypeScript without DOM types: React Native, the layout editor and the tests use it too.
 */
import { PAGE_DOTS_HOLD_MS, isIconPackId, type IconPackId, type MapCell, type PageDots } from '../../../src/config';
import { MAP_LIMIT, PANE_ID_LIMIT } from './actions';
import { COLOR_SOURCES, InvalidDataError, KEYS, PANE_KEY_PREFIX, parseDock, parseIconTile, type ColorSource, type DockEntry, type GridItem, type IconTile, type LauncherData } from './model';
import { isPackageName, type AppEntry, type FocusAccess, type FocusState, type Json } from './protocol';
import { FLORB_ACTIONS, type FlorbActionKind } from './florbActions';
import { parseContextRule, type ContextRule } from './rules/context';

export const FOCUS_LIMITS = {
  modes: 12,
  /** Characters of a mode id: a to z, 0 to 9 and '-'. */
  id: 40,
  name: 30,
  /** Tiles that one grid of a mode hides or swaps, and apps that a mode hides. */
  tiles: 200,
  apps: 300,
} as const;

/** How long "Show hidden apps" shows the apps that a mode hides. The same as `Focus.ALLOW_MINUTES` in Focus.kt. */
export const FOCUS_ALLOW_MINUTES = 5;
/** The range of `minutes` of a mode that someone picks by hand. The same as `Focus.MINUTES` in Focus.kt. */
export const FOCUS_MINUTES = [1, 1440] as const;

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-';

/** What a mode changes on one app grid, by item id. Item ids that are not on the grid change nothing. */
export type GridChanges = {
  /** These tiles do not show; their cells stay empty. */
  readonly hide: ReadonlyArray<string>;
  /** These tiles of one cell show another tile of one cell at their place, without their gestures and icon size. */
  readonly swap: Readonly<Record<string, IconTile>>;
};

export type FocusMode = {
  /** A to z, 0 to 9 and '-': it is in `florb://action/focus?mode=` addresses. */
  readonly id: string;
  readonly name: string;
  /**
   * Map cells by pane id: a cell puts the pane there (also an off-map pane, or another pane at 0, 0 for another Home),
   * null takes it off the map. A pane on a cell that the mode gives to another pane leaves the map. Missing: as in the
   * layout. When the result has no pane at 0, 0, the panes stay as in the layout (FocusModes.kt).
   */
  readonly panes: Readonly<Record<string, MapCell | null>>;
  /** Changes of the app grids, by grid pane id. */
  readonly grids: Readonly<Record<string, GridChanges>>;
  /** The dock in this mode. Missing: the layout's dock. */
  readonly dock?: ReadonlyArray<DockEntry>;
  /** The icon pack in this mode; null for the apps' own icons. Missing: the layout's. */
  readonly iconPack?: IconPackId | null;
  /** The colours of the launcher pages in this mode. Missing: `grid.colors` of the layout. */
  readonly colors?: ColorSource;
  /** The page dots in this mode. Missing: `settings.pageDots` of the layout. */
  readonly pageDots?: PageDots;
  /** Package names that the app list and search do not show, until "Show hidden apps" (`allowAppsUntil`). */
  readonly hideApps: ReadonlyArray<string>;
  /**
   * The phone turns the mode on while this rule matches (README R82). When the rules of several modes match, the
   * first of them in `modes` wins. Missing: only by hand.
   */
  readonly when?: ContextRule;
};

/**
 * "When <rule> then <Florb action>" (README R83). The phone runs `then` when `when` starts to match, at most once in
 * `AUTOMATION_LIMITS.everyMinutes` per automation and `AUTOMATION_LIMITS.perHour` in all (FocusContext.kt).
 */
export type Automation = {
  /** A to z, 0 to 9 and '-', like a mode id: the diagnostic log names it. */
  readonly id: string;
  readonly name: string;
  readonly when: ContextRule;
  /** A `florb://action/<kind>` address of README R60, of a kind of `AUTOMATION_ACTIONS`. The phone checks it again. */
  readonly then: string;
};

export const AUTOMATION_LIMITS = { automations: 20, everyMinutes: 10, perHour: 10, address: 2200 } as const;

/**
 * The Florb actions that an automation may run: all of README R60 but the add sheet and the layout editor, which open
 * a screen to type in or a browser, and with opening an app. Focus actions and Lock run at once; the others wait until
 * the launcher shows.
 */
export const AUTOMATION_ACTIONS: ReadonlyArray<FlorbActionKind> = [
  ...FLORB_ACTIONS.filter(action => action.kind !== 'add' && action.kind !== 'editor'),
  { kind: 'app', label: 'Open an app', needs: 'app' },
];

/** The kind of a Florb action address, or null when it is not `florb://action/<kind>`. */
export function actionKindOf(address: string): string | null {
  const prefix = 'florb://action/';
  if (!address.startsWith(prefix)) {
    return null;
  }
  const rest = address.slice(prefix.length);
  const end = rest.indexOf('?');
  return end === -1 ? rest : rest.slice(0, end);
}

/** The modes in the order of the mode chips, and the automations. */
export type FocusData = { readonly modes: ReadonlyArray<FocusMode>; readonly automations: ReadonlyArray<Automation> };

export const NO_FOCUS: FocusData = { modes: [], automations: [] };
export const FOCUS_OFF: FocusState = { mode: null, allowAppsUntil: null, byHand: false, missing: [] };

/** The Allow entries of the grid menu for the access that the rules need (`FocusState.missing`). */
export const FOCUS_ACCESS_ALLOW: Readonly<Record<FocusAccess, string>> = {
  wifi: 'Allow precise Location for Wi-Fi rules',
  bluetooth: 'Allow Nearby devices for Bluetooth rules',
};

/**
 * The line under the mode chips of the grid menu: why an Allow entry is there, else what the mode locks, else what
 * picked the mode. Null for none.
 */
export function focusNote(state: FocusState, mode: FocusMode | null, locks: boolean): string | null {
  const why: Record<FocusAccess, string> = {
    wifi: 'Android shows the Wi-Fi name only with precise Location access.',
    bluetooth: 'Android shows the names of Bluetooth devices only with Nearby devices access.',
  };
  if (state.missing.length > 0) {
    return `Some rules cannot see their conditions. ${state.missing.map(access => why[access]).join(' ')} The name stays on this phone.`;
  }
  if (locks && mode !== null) {
    return `${mode.name} changes these tiles. Turn it off to move them.`;
  }
  return null;
}

/** True when a mode of `focus` has a rule: the grid menu then offers "Auto". */
export function hasRules(focus: FocusData): boolean {
  return focus.modes.some(mode => mode.when !== undefined);
}

// --- Parsing --------------------------------------------------------------------------------------------------------

function fail(message: string): never {
  throw new InvalidDataError(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isModeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= FOCUS_LIMITS.id && [...value].every(char => ID_CHARS.includes(char));
}

function text(value: unknown, limit: number, what: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > limit) {
    fail(`${what} is not text of 1 to ${limit} characters`);
  }
  return value;
}

function ids(value: unknown, limit: number, what: string, check: (id: string) => boolean = () => true): string[] {
  if (!Array.isArray(value) || value.length > limit) {
    fail(`${what} is not a list of at most ${limit}`);
  }
  const list = value.map((id, index) => {
    if (typeof id !== 'string' || id.length === 0 || id.length > 255 || !check(id)) {
      fail(`${what}[${index}] is not valid`);
    }
    return id;
  });
  if (new Set(list).size !== list.length) {
    fail(`${what} has an entry twice`);
  }
  return list;
}

function coordinate(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > MAP_LIMIT) {
    fail(`${what} is not a whole number between -${MAP_LIMIT} and ${MAP_LIMIT}`);
  }
  return value;
}

function parsePanes(value: unknown, what: string): Record<string, MapCell | null> {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const panes: Record<string, MapCell | null> = {};
  const cells = new Set<string>();
  for (const [paneId, at] of Object.entries(value)) {
    const where = `${what}.${paneId.slice(0, 40)}`;
    if (paneId.length === 0 || paneId.length > PANE_ID_LIMIT) {
      fail(`${where}: a pane id has 1 to ${PANE_ID_LIMIT} characters`);
    }
    if (at === null) {
      panes[paneId] = null;
      continue;
    }
    if (!isObject(at)) {
      fail(`${where} is not a map cell {x, y} or null`);
    }
    const cell = { x: coordinate(at.x, `${where}.x`), y: coordinate(at.y, `${where}.y`) };
    const key = `${cell.x},${cell.y}`;
    if (cells.has(key)) {
      fail(`${what} puts two panes at ${key}`);
    }
    cells.add(key);
    panes[paneId] = cell;
  }
  return panes;
}

function parseGrid(value: unknown, what: string): GridChanges {
  if (!isObject(value) || !isObject(value.swap)) {
    fail(`${what} is not {hide, swap}`);
  }
  const hide = ids(value.hide, FOCUS_LIMITS.tiles, `${what}.hide`);
  const swapped = Object.entries(value.swap);
  if (swapped.length > FOCUS_LIMITS.tiles) {
    fail(`${what}.swap has more than ${FOCUS_LIMITS.tiles} tiles`);
  }
  const swap = Object.fromEntries(swapped.map(([itemId, tile]) => [itemId, parseIconTile(tile, `${what}.swap.${itemId.slice(0, 40)}`)]));
  if (hide.some(itemId => Object.hasOwn(swap, itemId))) {
    fail(`${what} hides and swaps the same tile`);
  }
  return { hide, swap };
}

function parsePageDots(value: unknown, what: string): PageDots {
  if (!isObject(value) || typeof value.shown !== 'boolean') {
    fail(`${what} is not {shown, holdMs}`);
  }
  const holdMs = value.holdMs;
  if (typeof holdMs !== 'number' || !Number.isInteger(holdMs) || holdMs < PAGE_DOTS_HOLD_MS[0] || holdMs > PAGE_DOTS_HOLD_MS[1]) {
    fail(`${what}.holdMs is not a whole number from ${PAGE_DOTS_HOLD_MS[0]} to ${PAGE_DOTS_HOLD_MS[1]}`);
  }
  return { shown: value.shown, holdMs };
}

const MODE_KEYS = ['id', 'name', 'panes', 'grids', 'dock', 'iconPack', 'colors', 'pageDots', 'hideApps', 'when'];

function parseMode(value: unknown, what: string): FocusMode {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const extra = Object.keys(value).find(key => !MODE_KEYS.includes(key));
  if (extra !== undefined) {
    fail(`${what} has the unknown key ${extra.slice(0, 40)}`);
  }
  if (!isModeId(value.id)) {
    fail(`${what}.id is not 1 to ${FOCUS_LIMITS.id} characters of a to z, 0 to 9 and -`);
  }
  if (!isObject(value.grids)) {
    fail(`${what}.grids is not an object`);
  }
  const iconPack = value.iconPack;
  if (iconPack !== undefined && iconPack !== null && (typeof iconPack !== 'string' || !isIconPackId(iconPack))) {
    fail(`${what}.iconPack is not an icon pack id or null`);
  }
  if (value.colors !== undefined && !(COLOR_SOURCES as ReadonlyArray<unknown>).includes(value.colors)) {
    fail(`${what}.colors is not one of ${COLOR_SOURCES.join(', ')}`);
  }
  return {
    id: value.id,
    name: text(value.name, FOCUS_LIMITS.name, `${what}.name`),
    panes: parsePanes(value.panes, `${what}.panes`),
    grids: Object.fromEntries(Object.entries(value.grids).map(([paneId, grid]) => [paneId, parseGrid(grid, `${what}.grids.${paneId.slice(0, 40)}`)])),
    ...(value.dock === undefined ? {} : { dock: parseDock(value.dock, `${what}.dock`) }),
    ...(iconPack === undefined ? {} : { iconPack: iconPack as IconPackId | null }),
    ...(value.colors === undefined ? {} : { colors: value.colors as ColorSource }),
    ...(value.pageDots === undefined ? {} : { pageDots: parsePageDots(value.pageDots, `${what}.pageDots`) }),
    hideApps: ids(value.hideApps, FOCUS_LIMITS.apps, `${what}.hideApps`, isPackageName),
    ...(value.when === undefined ? {} : { when: parseContextRule(value.when, `${what}.when`, fail) }),
  };
}

function parseAutomation(value: unknown, what: string): Automation {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  if (!isModeId(value.id)) {
    fail(`${what}.id is not 1 to ${FOCUS_LIMITS.id} characters of a to z, 0 to 9 and -`);
  }
  const then = value.then;
  const kind = typeof then === 'string' && then.length <= AUTOMATION_LIMITS.address ? actionKindOf(then) : null;
  if (typeof then !== 'string' || kind === null || !AUTOMATION_ACTIONS.some(action => action.kind === kind)) {
    fail(`${what}.then is not a florb://action/ address of ${AUTOMATION_ACTIONS.map(action => action.kind).join(', ')}`);
  }
  return { id: value.id, name: text(value.name, FOCUS_LIMITS.name, `${what}.name`), when: parseContextRule(value.when, `${what}.when`, fail), then };
}

export function parseFocus(value: unknown, what: string = KEYS.focus): FocusData {
  if (!isObject(value) || !Array.isArray(value.modes) || value.modes.length > FOCUS_LIMITS.modes) {
    fail(`${what}.modes is not a list of at most ${FOCUS_LIMITS.modes} modes`);
  }
  const modes = value.modes.map((mode, index) => parseMode(mode, `${what}.modes[${index}]`));
  if (new Set(modes.map(mode => mode.id)).size !== modes.length) {
    fail(`${what} has two modes with the same id`);
  }
  const list = value.automations ?? [];
  if (!Array.isArray(list) || list.length > AUTOMATION_LIMITS.automations) {
    fail(`${what}.automations is not a list of at most ${AUTOMATION_LIMITS.automations} automations`);
  }
  const automations = list.map((automation, index) => parseAutomation(automation, `${what}.automations[${index}]`));
  if (new Set(automations.map(automation => automation.id)).size !== automations.length) {
    fail(`${what} has two automations with the same id`);
  }
  return { modes, automations };
}

/** The modes of the stored launcher data. Missing key: no modes. A broken key throws `InvalidDataError`. */
export function focusOf(data: Readonly<Record<string, Json>>): FocusData {
  const value = data[KEYS.focus];
  return value === undefined ? NO_FOCUS : parseFocus(value);
}

export function toFocusJson(focus: FocusData): Json {
  return focus as unknown as Json;
}

// --- Applying a mode ------------------------------------------------------------------------------------------------

/** The mode that is on, or null. A mode id that the layout does not have any more counts as none. */
export function activeMode(focus: FocusData, state: FocusState): FocusMode | null {
  return state.mode === null ? null : (focus.modes.find(mode => mode.id === state.mode) ?? null);
}

function shownItems(items: ReadonlyArray<GridItem>, changes: GridChanges | undefined): ReadonlyArray<GridItem> {
  if (changes === undefined || (changes.hide.length === 0 && Object.keys(changes.swap).length === 0)) {
    return items;
  }
  const hidden = new Set(changes.hide);
  return items.flatMap(item => {
    if (hidden.has(item.id)) {
      return [];
    }
    const swap = changes.swap[item.id];
    // Only a tile of one cell swaps: an icon tile always fits its cell.
    if (swap === undefined || item.w !== 1 || item.h !== 1) {
      return [item];
    }
    return [{ id: item.id, col: item.col, row: item.row, w: 1, h: 1, tile: swap }];
  });
}

/** The launcher data as the pages show it in `mode`: the tiles of the grids and the dock. Null: the data as it is. */
export function withMode(data: LauncherData, mode: FocusMode | null): LauncherData {
  if (mode === null) {
    return data;
  }
  const panes = Object.fromEntries(Object.entries(data.panes).map(([paneId, pane]) => [paneId, { items: shownItems(pane.items, mode.grids[paneId]) }]));
  return { ...data, panes, dock: mode.dock ?? data.dock };
}

/** The colours of the launcher pages in `mode`. */
export function modeColors(data: LauncherData, mode: FocusMode | null): ColorSource {
  return mode?.colors ?? data.grid.colors;
}

/**
 * The stored keys that `mode` shows in another way: a grid with hidden or swapped tiles, and the dock. A page that
 * wrote them from what it shows would store the mode's tiles in the layout, so the page does not change them while
 * the mode is on (store.ts `setData`).
 */
export function changedKeys(mode: FocusMode | null): ReadonlySet<string> {
  if (mode === null) {
    return new Set();
  }
  const grids = Object.entries(mode.grids)
    .filter(([, changes]) => changes.hide.length > 0 || Object.keys(changes.swap).length > 0)
    .map(([paneId]) => `${PANE_KEY_PREFIX}${paneId}`);
  return new Set([...grids, ...(mode.dock === undefined ? [] : [KEYS.dock])]);
}

/** The apps that the app list and search leave out now: the mode's, unless the person shows them for a while. */
export function hiddenByMode(mode: FocusMode | null, state: FocusState, now: number): ReadonlySet<string> {
  if (mode === null || (state.allowAppsUntil !== null && now < state.allowAppsUntil)) {
    return new Set();
  }
  return new Set(mode.hideApps);
}

/** The apps without those of `hidden`. The same list when nothing is hidden. */
export function withoutHidden(apps: ReadonlyArray<AppEntry>, hidden: ReadonlySet<string>): ReadonlyArray<AppEntry> {
  return hidden.size === 0 ? apps : apps.filter(app => !hidden.has(app.packageName));
}

/** A new mode with no changes, and an id from its name that `taken` does not have. */
export function newMode(name: string, taken: ReadonlyArray<string>): FocusMode {
  const base =
    [...name.toLowerCase()]
      .map(char => (ID_CHARS.includes(char) ? char : '-'))
      .join('')
      .split('-')
      .filter(part => part !== '')
      .join('-')
      .slice(0, FOCUS_LIMITS.id - 3) || 'mode';
  let id = base;
  for (let n = 2; taken.includes(id); n++) {
    id = `${base}-${n}`;
  }
  return { id, name: name.trim().slice(0, FOCUS_LIMITS.name) || 'Mode', panes: {}, grids: {}, hideApps: [] };
}
