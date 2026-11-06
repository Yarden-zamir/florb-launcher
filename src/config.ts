/**
 * The whole launcher configuration: the page map, the app grids and the settings. It is the one source of truth;
 * the native side reads the page map from it (LauncherConfig.kt). It is stored as JSON through `Florb.setConfig`.
 */

/** A position on the page map. Home is 0, 0; x grows to the right, y grows up. */
export type MapCell = { readonly x: number; readonly y: number };

export type Tile =
  | { readonly kind: 'app'; readonly packageName: string }
  | {
      readonly kind: 'folder';
      readonly name: string;
      readonly apps: ReadonlyArray<string>;
      /** What a folder larger than 1 × 1 does with apps that do not fit. Default `preview`. */
      readonly overflow?: FolderOverflow;
    };

export const FOLDER_OVERFLOWS = ['preview', 'horizontal', 'vertical'] as const;
/**
 * `preview`: the last spot shows a 2 × 2 grid of the next apps and opens the folder.
 * `horizontal` / `vertical`: the folder scrolls its apps sideways or up and down.
 */
export type FolderOverflow = (typeof FOLDER_OVERFLOWS)[number];

/** A tile on an app grid. A folder can span several cells; an app always spans one. */
export type GridItem = {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  readonly w: number;
  readonly h: number;
  readonly tile: Tile;
};

type PageBase = { readonly id: string; readonly at: MapCell };

export type GridPageSpec = PageBase & {
  readonly kind: 'grid';
  readonly items: ReadonlyArray<GridItem>;
};
export type DrawerPageSpec = PageBase & { readonly kind: 'drawer' };
export type SitePageSpec = PageBase & {
  readonly kind: 'site';
  readonly label: string;
  /** Start page: https, on one of `appHosts`. */
  readonly url: string;
  /** Host names or `*.domain` patterns whose pages load in the page. */
  readonly appHosts: ReadonlyArray<string>;
  /** Host names or `*.domain` patterns of sign-in pages, which load in the page with an address bar. */
  readonly signInHosts: ReadonlyArray<string>;
  readonly desktopMode: boolean;
  /** CSS selectors of parts of the site to hide, picked in the page (Settings > website > Hide parts). */
  readonly hiddenElements: ReadonlyArray<string>;
};
export type PageSpec = GridPageSpec | DrawerPageSpec | SitePageSpec;

export const ICON_SHAPES = ['circle', 'squircle', 'rounded', 'square'] as const;
export type IconShape = (typeof ICON_SHAPES)[number];

export type Settings = {
  readonly columns: number;
  readonly rows: number;
  /** Icon size in dp. */
  readonly iconSize: number;
  readonly showLabels: boolean;
  readonly iconShape: IconShape;
  readonly dockEnabled: boolean;
  /** Package names in the dock, left to right. */
  readonly dock: ReadonlyArray<string>;
  readonly drawerColumns: number;
  readonly hiddenApps: ReadonlyArray<string>;
  /** Custom app names by package name. */
  readonly appLabels: Readonly<Record<string, string>>;
  readonly swipeDownNotifications: boolean;
  readonly doubleTapToLock: boolean;
  /** No moving, resizing or removing on the app grids. */
  readonly lockLayout: boolean;
  readonly pageIndicator: boolean;
  /** The icon pack in use, or null for the apps' own icons. */
  readonly iconPack: IconPackId | null;
  /** Icons that the user picked for single apps, by package name. */
  readonly iconOverrides: Readonly<Record<string, IconOverride>>;
  /** The https address of each Florb pack. The phone downloads a pack from it when the pack is missing or changed. */
  readonly iconPackSources: Readonly<Record<FlorbPackId, string>>;
};

export type Config = {
  readonly version: 1;
  readonly pages: ReadonlyArray<PageSpec>;
  readonly settings: Settings;
};

export const LIMITS = {
  columns: [3, 8],
  rows: [4, 10],
  iconSize: [36, 80],
  drawerColumns: [3, 7],
} as const;

export const DEFAULT_SETTINGS: Settings = {
  columns: 5,
  rows: 7,
  iconSize: 54,
  showLabels: true,
  iconShape: 'rounded',
  dockEnabled: true,
  dock: [],
  drawerColumns: 5,
  hiddenApps: [],
  appLabels: {},
  swipeDownNotifications: true,
  doubleTapToLock: false,
  lockLayout: false,
  pageIndicator: true,
  iconPack: null,
  iconOverrides: {},
  iconPackSources: {},
};

export class InvalidConfigError extends Error {}

function fail(message: string): never {
  throw new InvalidConfigError(message);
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

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    fail(`${what} is not text`);
  }
  return value;
}

function strings(value: unknown, what: string): string[] {
  if (!Array.isArray(value)) {
    fail(`${what} is not a list`);
  }
  return value.map((item, index) => str(item, `${what}[${index}]`));
}

function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') {
    fail(`${what} is not true or false`);
  }
  return value;
}

function inRange(
  value: number,
  [low, high]: readonly [number, number],
  what: string,
): number {
  if (value < low || value > high) {
    fail(`${what} must be between ${low} and ${high}`);
  }
  return value;
}

function parseTile(value: unknown, what: string): Tile {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  if (value.kind === 'app') {
    return { kind: 'app', packageName: str(value.packageName, `${what}.packageName`) };
  }
  if (value.kind === 'folder') {
    const overflow = value.overflow === undefined ? undefined : str(value.overflow, `${what}.overflow`);
    if (overflow !== undefined && !(FOLDER_OVERFLOWS as ReadonlyArray<string>).includes(overflow)) {
      fail(`${what}.overflow is unknown`);
    }
    return {
      kind: 'folder',
      name: str(value.name, `${what}.name`),
      apps: strings(value.apps, `${what}.apps`),
      ...(overflow === undefined ? {} : { overflow: overflow as FolderOverflow }),
    };
  }
  fail(`${what}.kind is unknown`);
}

function parseItem(value: unknown, what: string): GridItem {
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
  };
  if (item.w < 1 || item.h < 1 || item.col < 0 || item.row < 0) {
    fail(`${what} has a negative position or an empty size`);
  }
  if (tile.kind === 'app' && (item.w !== 1 || item.h !== 1)) {
    fail(`${what} is an app larger than one cell`);
  }
  return item;
}

function parsePage(value: unknown, what: string): PageSpec {
  if (!isObject(value) || !isObject(value.at)) {
    fail(`${what} is not a page`);
  }
  const base = {
    id: str(value.id, `${what}.id`),
    at: { x: int(value.at.x, `${what}.at.x`), y: int(value.at.y, `${what}.at.y`) },
  };
  switch (value.kind) {
    case 'grid': {
      if (!Array.isArray(value.items)) {
        fail(`${what}.items is not a list`);
      }
      return {
        ...base,
        kind: 'grid',
        items: value.items.map((item, index) => parseItem(item, `${what}.items[${index}]`)),
      };
    }
    case 'drawer':
      return { ...base, kind: 'drawer' };
    case 'site': {
      const page: SitePageSpec = {
        ...base,
        kind: 'site',
        label: str(value.label, `${what}.label`),
        url: str(value.url, `${what}.url`),
        appHosts: strings(value.appHosts, `${what}.appHosts`),
        signInHosts: strings(value.signInHosts, `${what}.signInHosts`),
        desktopMode: bool(value.desktopMode, `${what}.desktopMode`),
        // Added in 1.3; a layout from before has none.
        hiddenElements: value.hiddenElements === undefined ? [] : strings(value.hiddenElements, `${what}.hiddenElements`),
      };
      const host = httpsHost(page.url);
      if (host === null || !page.appHosts.some(pattern => hostMatches(host, pattern))) {
        fail(`${what}.url must be an https address on one of its app hosts`);
      }
      return page;
    }
    default:
      fail(`${what}.kind is unknown`);
  }
}

function parseSettings(value: unknown): Settings {
  if (!isObject(value)) {
    fail('settings is not an object');
  }
  const labels = value.appLabels;
  if (!isObject(labels)) {
    fail('settings.appLabels is not an object');
  }
  const shape = str(value.iconShape, 'settings.iconShape');
  if (!(ICON_SHAPES as ReadonlyArray<string>).includes(shape)) {
    fail('settings.iconShape is unknown');
  }
  return {
    columns: inRange(int(value.columns, 'settings.columns'), LIMITS.columns, 'settings.columns'),
    rows: inRange(int(value.rows, 'settings.rows'), LIMITS.rows, 'settings.rows'),
    iconSize: inRange(int(value.iconSize, 'settings.iconSize'), LIMITS.iconSize, 'settings.iconSize'),
    showLabels: bool(value.showLabels, 'settings.showLabels'),
    iconShape: shape as IconShape,
    dockEnabled: bool(value.dockEnabled, 'settings.dockEnabled'),
    dock: strings(value.dock, 'settings.dock'),
    drawerColumns: inRange(
      int(value.drawerColumns, 'settings.drawerColumns'),
      LIMITS.drawerColumns,
      'settings.drawerColumns',
    ),
    hiddenApps: strings(value.hiddenApps, 'settings.hiddenApps'),
    appLabels: Object.fromEntries(
      Object.entries(labels).map(([key, label]) => [key, str(label, `settings.appLabels.${key}`)]),
    ),
    swipeDownNotifications: bool(value.swipeDownNotifications, 'settings.swipeDownNotifications'),
    doubleTapToLock: bool(value.doubleTapToLock, 'settings.doubleTapToLock'),
    lockLayout: bool(value.lockLayout, 'settings.lockLayout'),
    pageIndicator: bool(value.pageIndicator, 'settings.pageIndicator'),
    ...parseIconSettings(value),
  };
}

// --- Icons --------------------------------------------------------------------------------------------------------

/** A Florb icon pack stored by Florb (src/iconPack.ts), or an installed Android icon pack app. */
export type FlorbPackId = `florb:${string}`;
export type IconPackId = FlorbPackId | `android:${string}`;

export type IconOverride =
  | { readonly kind: 'original' }
  /** `icon` is a name from `Florb.listPackIcons(pack)`. */
  | { readonly kind: 'pack'; readonly pack: IconPackId; readonly icon: string };

export function isIconPackId(value: string): value is IconPackId {
  const [kind, ...rest] = value.split(':');
  return (kind === 'florb' || kind === 'android') && rest.join(':') !== '';
}

function iconPackId(value: unknown, what: string): IconPackId {
  const id = str(value, what);
  if (!isIconPackId(id)) {
    fail(`${what} is not an icon pack id`);
  }
  return id;
}

function parseIconOverride(value: unknown, what: string): IconOverride {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  if (value.kind === 'original') {
    return { kind: 'original' };
  }
  if (value.kind === 'pack') {
    return { kind: 'pack', pack: iconPackId(value.pack, `${what}.pack`), icon: str(value.icon, `${what}.icon`) };
  }
  fail(`${what}.kind is unknown`);
}

function parsePackSources(value: unknown): Record<FlorbPackId, string> {
  if (!isObject(value)) {
    fail('settings.iconPackSources is not an object');
  }
  const sources: Record<FlorbPackId, string> = {};
  for (const [id, url] of Object.entries(value)) {
    const what = `settings.iconPackSources.${id}`;
    if (!id.startsWith('florb:') || !isIconPackId(id)) {
      fail(`${what}: only Florb packs have an address`);
    }
    const address = str(url, what);
    if (httpsHost(address) === null) {
      fail(`${what} must be an https address`);
    }
    sources[id as FlorbPackId] = address;
  }
  return sources;
}

function parseIconSettings(value: Record<string, unknown>): Pick<Settings, 'iconPack' | 'iconOverrides' | 'iconPackSources'> {
  // Added with icon packs; a layout from before has neither.
  const overrides = value.iconOverrides ?? {};
  if (!isObject(overrides)) {
    fail('settings.iconOverrides is not an object');
  }
  return {
    // Added in 1.7; a layout from before has none.
    iconPackSources: parsePackSources(value.iconPackSources ?? {}),
    iconPack: value.iconPack === undefined || value.iconPack === null ? null : iconPackId(value.iconPack, 'settings.iconPack'),
    iconOverrides: Object.fromEntries(
      Object.entries(overrides).map(([key, item]) => [key, parseIconOverride(item, `settings.iconOverrides.${key}`)]),
    ),
  };
}

/** Parses and checks a configuration. Throws `InvalidConfigError` with the first problem. */
export function parseConfig(json: string): Config {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    fail('The configuration is not valid JSON');
  }
  return validateConfig(value);
}

export function validateConfig(value: unknown): Config {
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.pages)) {
    fail('The configuration is not a Florb Launcher configuration (version 1)');
  }
  const pages = value.pages.map((page, index) => parsePage(page, `pages[${index}]`));
  const positions = new Set(pages.map(page => `${page.at.x},${page.at.y}`));
  if (positions.size !== pages.length) {
    fail('Two pages share a map position');
  }
  if (new Set(pages.map(page => page.id)).size !== pages.length) {
    fail('Two pages share an id');
  }
  const home = pages.find(page => page.at.x === 0 && page.at.y === 0);
  if (home === undefined) {
    fail('The configuration has no Home page at 0, 0');
  }
  return { version: 1, pages, settings: parseSettings(value.settings) };
}

/** Lower-case host of an https address, or null. Plain string parsing: React Native's `URL` is a loose polyfill. */
export function httpsHost(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) {
    return null;
  }
  let authority = trimmed.slice('https://'.length);
  for (const end of ['/', '?', '#', '\\']) {
    const at = authority.indexOf(end);
    if (at !== -1) {
      authority = authority.slice(0, at);
    }
  }
  const host = authority.slice(authority.lastIndexOf('@') + 1).split(':')[0];
  return host === '' ? null : host.toLowerCase();
}

/** `pattern` is a host name, or `*.domain` for every subdomain of that domain. Same rule as SitePage.kt. */
export function hostMatches(host: string, pattern: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern;
}

/** Sign-in pages that many sites use. They open in the site page with an address bar. */
export const COMMON_SIGN_IN_HOSTS: ReadonlyArray<string> = [
  'github.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com',
  '*.cloudflareaccess.com',
  '*.auth0.com',
  '*.okta.com',
];

/** Second-level labels that sit under a country code, like co.il or com.au. */
const SHARED_SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'or', 'ne', 'go']);

/**
 * The domain that a site owns: the last two labels, or three under a shared second level (example.co.il).
 * Known limit: a plain rule, not the public suffix list. Revisit if a site on a rare suffix gets a too-wide wildcard.
 */
export function siteDomain(host: string): string {
  const labels = host.split('.');
  if (labels.length <= 2) {
    return host;
  }
  const second = labels[labels.length - 2];
  const take = SHARED_SECOND_LEVEL.has(second) && labels[labels.length - 1].length === 2 ? 3 : 2;
  return labels.slice(-take).join('.');
}

/** The hosts that load in a new site page for `host`: the host, its `www.` form and its whole domain. */
export function defaultAppHosts(host: string): string[] {
  const domain = siteDomain(host);
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  // Sites often send the start page to a subdomain: www.google.com, consent.google.com, m.example.com.
  return [...new Set([host, bare, domain, `*.${domain}`])];
}

/** A new site page for `url`. Its whole domain loads in the page. Null when `url` is not https. */
export function newSitePage(url: string, at: MapCell, id: string): SitePageSpec | null {
  const host = httpsHost(url);
  if (host === null) {
    return null;
  }
  const name = siteDomain(host).split('.')[0];
  return {
    id,
    at,
    kind: 'site',
    label: name.charAt(0).toUpperCase() + name.slice(1),
    url: url.trim(),
    appHosts: defaultAppHosts(host),
    signInHosts: [...COMMON_SIGN_IN_HOSTS],
    desktopMode: false,
    hiddenElements: [],
  };
}

/**
 * Pages that a swipe can reach from Home, along rows and columns. A page outside this set shows only through
 * `Florb.showPage`, and no swipe leaves it.
 */
export function reachablePages(config: Config): Set<string> {
  const byCell = new Map(config.pages.map(page => [`${page.at.x},${page.at.y}`, page]));
  const seen = new Set<string>();
  const queue: MapCell[] = [{ x: 0, y: 0 }];
  while (queue.length > 0) {
    const cell = queue.shift() as MapCell;
    const page = byCell.get(`${cell.x},${cell.y}`);
    if (page === undefined || seen.has(page.id)) {
      continue;
    }
    seen.add(page.id);
    queue.push({ x: cell.x + 1, y: cell.y }, { x: cell.x - 1, y: cell.y }, { x: cell.x, y: cell.y + 1 }, { x: cell.x, y: cell.y - 1 });
  }
  return seen;
}

export function pageAt(config: Config, at: MapCell): PageSpec | undefined {
  return config.pages.find(page => page.at.x === at.x && page.at.y === at.y);
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
