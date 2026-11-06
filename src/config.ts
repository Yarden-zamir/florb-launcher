/**
 * The whole launcher configuration: the page map, the host settings and the stored data of launcher pages. It is the
 * one source of truth; the native side reads the page map and the stored data from it (LauncherConfig.kt). It is
 * stored as JSON through `Florb.setConfig`, and the sync server keeps the same document (docs/remote.md).
 *
 * Every page is a website. The app grids and the app list are the bundled launcher web app (web/launcher), on
 * `LAUNCHER_ORIGIN`. A page with `launcher: true` gets the launcher bridge (web/launcher/src/protocol.ts).
 */
import { DATA_LIMITS, DRAWER_URL, GRID_URL, LAUNCHER_ORIGIN, isDataKey, type Json } from '../web/launcher/src/protocol';

/** A position on the page map. Home is 0, 0; x grows to the right, y grows up. */
export type MapCell = { readonly x: number; readonly y: number };

export type SitePageSpec = {
  readonly id: string;
  readonly at: MapCell;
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
  /**
   * The page acts as a launcher: its start page origin gets the launcher bridge (the app list, launching apps and
   * stored data). Always true for pages on `LAUNCHER_ORIGIN`.
   */
  readonly launcher: boolean;
};
export type PageSpec = SitePageSpec;

export type Settings = {
  readonly hiddenApps: ReadonlyArray<string>;
  /** Custom app names by package name. */
  readonly appLabels: Readonly<Record<string, string>>;
  /** Swipe down on a launcher page with no page above opens the notifications. */
  readonly swipeDownNotifications: boolean;
  /** The icon pack in use, or null for the apps' own icons. */
  readonly iconPack: IconPackId | null;
  /** Icons that the user picked for single apps, by package name. */
  readonly iconOverrides: Readonly<Record<string, IconOverride>>;
  /** The https address of each Florb pack. The phone downloads a pack from it when the pack is missing or changed. */
  readonly iconPackSources: Readonly<Record<FlorbPackId, string>>;
};

/** Stored data of launcher pages: by origin (`https://host`), then by key. Each origin is one shared store. */
export type AppData = Readonly<Record<string, Readonly<Record<string, Json>>>>;

export const CONFIG_VERSION = 2;

export type Config = {
  readonly version: typeof CONFIG_VERSION;
  readonly pages: ReadonlyArray<PageSpec>;
  readonly settings: Settings;
  readonly appData: AppData;
};

/** Origins with stored data. The limit only stops a broken writer from filling the storage. */
export const APP_DATA_ORIGINS_LIMIT = 20;

export const DEFAULT_SETTINGS: Settings = {
  hiddenApps: [],
  appLabels: {},
  swipeDownNotifications: true,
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

function parsePage(value: unknown, what: string): PageSpec {
  if (!isObject(value) || !isObject(value.at)) {
    fail(`${what} is not a page`);
  }
  if (value.kind !== 'site') {
    fail(`${what}.kind is unknown`);
  }
  const page: SitePageSpec = {
    id: str(value.id, `${what}.id`),
    at: { x: int(value.at.x, `${what}.at.x`), y: int(value.at.y, `${what}.at.y`) },
    kind: 'site',
    label: str(value.label, `${what}.label`),
    url: str(value.url, `${what}.url`),
    appHosts: strings(value.appHosts, `${what}.appHosts`),
    signInHosts: strings(value.signInHosts, `${what}.signInHosts`),
    desktopMode: bool(value.desktopMode, `${what}.desktopMode`),
    hiddenElements: strings(value.hiddenElements, `${what}.hiddenElements`),
    launcher: bool(value.launcher, `${what}.launcher`),
  };
  const host = httpsHost(page.url);
  if (host === null || !page.appHosts.some(pattern => hostMatches(host, pattern))) {
    fail(`${what}.url must be an https address on one of its app hosts`);
  }
  if (httpsOrigin(page.url) === LAUNCHER_ORIGIN && !page.launcher) {
    fail(`${what} is a bundled launcher page, so launcher must be true`);
  }
  return page;
}

function parseSettings(value: unknown): Settings {
  if (!isObject(value)) {
    fail('settings is not an object');
  }
  const labels = value.appLabels;
  if (!isObject(labels)) {
    fail('settings.appLabels is not an object');
  }
  return {
    hiddenApps: strings(value.hiddenApps, 'settings.hiddenApps'),
    appLabels: Object.fromEntries(
      Object.entries(labels).map(([key, label]) => [key, str(label, `settings.appLabels.${key}`)]),
    ),
    swipeDownNotifications: bool(value.swipeDownNotifications, 'settings.swipeDownNotifications'),
    ...parseIconSettings(value),
  };
}

/** The JSON text length of the data of one origin, the measure of `DATA_LIMITS`. */
export function appDataSize(data: Readonly<Record<string, Json>>): number {
  return JSON.stringify(data).length;
}

function parseAppData(value: unknown): AppData {
  if (!isObject(value)) {
    fail('appData is not an object');
  }
  const origins = Object.entries(value);
  if (origins.length > APP_DATA_ORIGINS_LIMIT) {
    fail(`appData has more than ${APP_DATA_ORIGINS_LIMIT} origins`);
  }
  const result: Record<string, Record<string, Json>> = {};
  for (const [origin, data] of origins) {
    const what = `appData["${origin.slice(0, 80)}"]`;
    if (httpsOrigin(origin) !== origin) {
      fail(`${what}: the key must be an origin like https://example.com`);
    }
    if (!isObject(data)) {
      fail(`${what} is not an object`);
    }
    const keys = Object.keys(data);
    if (keys.length > DATA_LIMITS.keys) {
      fail(`${what} has more than ${DATA_LIMITS.keys} keys`);
    }
    const bad = keys.find(key => !isDataKey(key));
    if (bad !== undefined) {
      fail(`${what} has a key that is empty or longer than ${DATA_LIMITS.key} characters`);
    }
    const checked = data as Record<string, Json>;
    if (appDataSize(checked) > DATA_LIMITS.stored) {
      fail(`${what} is larger than ${DATA_LIMITS.stored} characters`);
    }
    result[origin] = checked;
  }
  return result;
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
  const overrides = value.iconOverrides;
  if (!isObject(overrides)) {
    fail('settings.iconOverrides is not an object');
  }
  return {
    iconPackSources: parsePackSources(value.iconPackSources),
    iconPack: value.iconPack === null ? null : iconPackId(value.iconPack, 'settings.iconPack'),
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
  if (!isObject(value) || value.version !== CONFIG_VERSION || !Array.isArray(value.pages)) {
    fail(`The configuration is not a Florb Launcher configuration (version ${CONFIG_VERSION})`);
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
  return { version: CONFIG_VERSION, pages, settings: parseSettings(value.settings), appData: parseAppData(value.appData) };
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

/**
 * The origin of an https address: `https://host`, with `:port` when the address names a port other than 443.
 * Null when the address is not https. Same rule as `SitePage.httpsOrigin`.
 */
export function httpsOrigin(url: string): string | null {
  const host = httpsHost(url);
  if (host === null) {
    return null;
  }
  let authority = url.trim().slice('https://'.length);
  for (const end of ['/', '?', '#', '\\']) {
    const at = authority.indexOf(end);
    if (at !== -1) {
      authority = authority.slice(0, at);
    }
  }
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  const colon = hostPort.indexOf(':');
  const port = colon === -1 ? '' : hostPort.slice(colon + 1);
  if (port !== '' && ![...port].every(char => char >= '0' && char <= '9')) {
    return null;
  }
  return port === '' || port === '443' ? `https://${host}` : `https://${host}:${port}`;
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
    launcher: false,
  };
}

export type LauncherPageKind = 'grid' | 'drawer';

/** A page of the bundled launcher web app: an app grid or the app list. */
export function launcherPage(kind: LauncherPageKind, at: MapCell, id: string): SitePageSpec {
  return {
    id,
    at,
    kind: 'site',
    label: kind === 'grid' ? 'Apps' : 'App list',
    url: kind === 'grid' ? GRID_URL : DRAWER_URL,
    appHosts: [LAUNCHER_ORIGIN.slice('https://'.length)],
    signInHosts: [],
    desktopMode: false,
    hiddenElements: [],
    launcher: true,
  };
}

/** Which bundled launcher page this is, or null for any other website. */
export function launcherPageKind(page: SitePageSpec): LauncherPageKind | null {
  const address = page.url.split('#')[0].split('?')[0];
  return address === GRID_URL ? 'grid' : address === DRAWER_URL ? 'drawer' : null;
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
