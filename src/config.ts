/**
 * The whole launcher configuration: the panes on the page map, the host settings and the stored data of launcher
 * panes. It is the one source of truth; the native side reads the panes and the stored data from it (LauncherConfig.kt). It is
 * stored as JSON through `Florb.setConfig`, and the sync server keeps the same document (docs/remote.md).
 *
 * A pane fills one cell of the page map: a website, a widget, an Android widget pane, or a page of the bundled launcher
 * web app (web/launcher) on `LAUNCHER_ORIGIN`. A pane with `launcher: true` gets the launcher bridge
 * (web/launcher/src/protocol.ts).
 *
 * A newer layout can reach an older phone. Fields that this version does not know stay in the layout (`unknownFields`), so
 * the phone's next write does not remove them. A known field with a value that this version cannot read refuses the whole
 * layout, and the stored one stays.
 */
import { CANVAS_URL, DATA_LIMITS, DRAWER_URL, GRID_URL, LAUNCHER_ORIGIN, SEARCH_URL, isDataKey, type Json } from '../web/launcher/src/protocol';
import { WIDGET_DOMAIN, parseWidget, type Widget } from '../web/launcher/src/widget';
import { DEFAULT_APP_WIDGET_GRID, parseAppWidgetGrid, type AppWidgetGrid } from './appWidgetGrid';
import { isObject, unknownFields } from './util';

/** A position on the page map. Home is 0, 0; x grows to the right, y grows up. */
export type MapCell = { readonly x: number; readonly y: number };

type PaneBase = {
  readonly id: string;
  /**
   * The pane's cell on the page map, or null for an off-map pane (README R56): it shows only through actions (a mini
   * pane, R57), never through a swipe, the page dots or `showPane`.
   */
  readonly at: MapCell | null;
  readonly label: string;
};

/** A pane with a cell on the page map. */
export type OnMapPane = PaneSpec & { readonly at: MapCell };

export function isOnMap(pane: PaneSpec): pane is OnMapPane {
  return pane.at !== null;
}

/** True for the pane at 0, 0. */
export function isHomePane(pane: PaneSpec): boolean {
  return pane.at !== null && pane.at.x === 0 && pane.at.y === 0;
}

/** The panes on the page map, in layout order. */
export function mapPanes(config: Pick<Config, 'panes'>): OnMapPane[] {
  return config.panes.filter(isOnMap);
}

/** A pane that shows a widget: HTML from the layout, with no bridge and no network outside `widget.hosts` (README R38). */
export type WidgetPaneSpec = PaneBase & { readonly widget: Widget; readonly appWidgets?: undefined };

/**
 * An Android widget pane (README R44, R59): real Android app widgets on a native cell grid, no web page. `appWidgets`
 * holds the grid and, per box, only the provider names (src/appWidgetGrid.ts). Widget ids belong to one phone, so the
 * phone keeps them (AppWidgets.kt). A provider with no widget on this phone shows "Tap to add … again".
 */
export type AndroidWidgetPaneSpec = PaneBase & { readonly widget?: undefined; readonly appWidgets: AppWidgetGrid };

/** A pane that shows a website, or a bundled launcher page. */
export type SitePaneSpec = PaneBase & {
  readonly widget?: undefined;
  readonly appWidgets?: undefined;
  /** Start page: https, on one of `appHosts`. */
  readonly url: string;
  /** Host names or `*.domain` patterns whose pages load in the pane. */
  readonly appHosts: ReadonlyArray<string>;
  /** Host names or `*.domain` patterns of sign-in pages, which load in the pane with an address bar. */
  readonly signInHosts: ReadonlyArray<string>;
  readonly desktopMode: boolean;
  /** CSS selectors of parts of the site to hide, picked in the pane (Settings > pane > Hide parts). */
  readonly hiddenElements: ReadonlyArray<string>;
  /**
   * The pane acts as a launcher: the origin of its start page gets the launcher bridge (the app list, launching apps and
   * stored data). Always true for panes on `LAUNCHER_ORIGIN`.
   */
  readonly launcher: boolean;
  /**
   * The person's own CSS for this pane (README R35): Florb adds it as a style sheet at document start, in every page and
   * frame of the start page's origin. Missing: none.
   */
  readonly css?: string;
  /**
   * The person's own script for this pane (README R35): it runs at document start in every page and frame of the start
   * page's origin, with that site's rights. A website pane's script gets no launcher bridge. Missing: none.
   */
  readonly script?: string;
};

export type PaneSpec = SitePaneSpec | WidgetPaneSpec | AndroidWidgetPaneSpec;

export function isWidgetPane(pane: PaneSpec): pane is WidgetPaneSpec {
  return pane.widget !== undefined;
}

export function isAndroidWidgetPane(pane: PaneSpec): pane is AndroidWidgetPaneSpec {
  return pane.appWidgets !== undefined;
}

/** True for a website or a bundled launcher page: a pane with a start page. */
export function isSitePane(pane: PaneSpec): pane is SitePaneSpec {
  return !isWidgetPane(pane) && !isAndroidWidgetPane(pane);
}

/** True for a pane that gets the launcher bridge. */
export function isLauncherPane(pane: PaneSpec): boolean {
  return isSitePane(pane) && pane.launcher;
}

/** Characters of `PaneSpec.css` and of `PaneSpec.script`. The same as `Pane.CODE_LIMIT` in Pane.kt. */
export const PANE_CODE_LIMIT = 50_000;

/** The pane with new CSS and script. Empty text removes the key, so a stored pane never holds an empty one. */
export function withCode(pane: SitePaneSpec, css: string, script: string): SitePaneSpec {
  const next: { -readonly [K in keyof SitePaneSpec]: SitePaneSpec[K] } = { ...pane, css, script };
  if (css === '') {
    delete next.css;
  }
  if (script === '') {
    delete next.script;
  }
  return next;
}

export type Settings = {
  readonly hiddenApps: ReadonlyArray<string>;
  /** Custom app names by package name. */
  readonly appLabels: Readonly<Record<string, string>>;
  /** The icon pack in use, or null for the apps' own icons. */
  readonly iconPack: IconPackId | null;
  /** Icons that the user picked for single apps, by package name. */
  readonly iconOverrides: Readonly<Record<string, IconOverride>>;
  /** The https address of each Florb pack. The phone downloads a pack from it when the pack is missing or changed. */
  readonly iconPackSources: Readonly<Record<FlorbPackId, string>>;
  /** The page map dots over every pane (LauncherPager's PageDotsView). Missing: `DEFAULT_PAGE_DOTS`. */
  readonly pageDots: PageDots;
  /**
   * The https address of a signed bundle of the launcher pages (README R39, src/launcherBundle.ts). Missing: the pages in
   * the APK.
   */
  readonly launcherBundle?: string;
};

export type PageDots = {
  readonly shown: boolean;
  /** How long a finger holds the dots before they grow into the quick map. */
  readonly holdMs: number;
};

export const PAGE_DOTS_HOLD_MS = [200, 1500] as const;
export const DEFAULT_PAGE_DOTS: PageDots = { shown: true, holdMs: 400 };

/**
 * The height that the collapsed page dots cover above the navigation bar, in CSS pixels, the same for every map. A copy
 * of `PageDotsView.overlayHeight`: the current row (6 px dots), half of each neighbour row past a 5 px gap, and 3 px
 * above and below. Change both together.
 */
export const PAGE_DOTS_HEIGHT = 6 + 2 * (5 + 3) + 2 * 3;

/** `PAGE_DOTS_HEIGHT` when the phone draws the dots (README R30), else 0: the phone's `insets.dots`. */
export function pageDotsHeight(panes: ReadonlyArray<Pick<PaneSpec, 'at'>>, dots: PageDots): number {
  return dots.shown && panes.filter(pane => pane.at !== null).length > 1 ? PAGE_DOTS_HEIGHT : 0;
}

/** Stored data of launcher panes: by origin (`https://host`), then by key. Each origin is one shared store. */
export type AppData = Readonly<Record<string, Readonly<Record<string, Json>>>>;

export const CONFIG_VERSION = 2;

export type Config = {
  readonly version: typeof CONFIG_VERSION;
  readonly panes: ReadonlyArray<PaneSpec>;
  readonly settings: Settings;
  readonly appData: AppData;
};

/** Origins with stored data. The limit only stops a broken writer from filling the storage. */
const APP_DATA_ORIGINS_LIMIT = 20;

export const DEFAULT_SETTINGS: Settings = {
  hiddenApps: [],
  appLabels: {},
  iconPack: null,
  iconOverrides: {},
  iconPackSources: {},
  pageDots: DEFAULT_PAGE_DOTS,
};

export class InvalidConfigError extends Error {}

function fail(message: string): never {
  throw new InvalidConfigError(message);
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

/** `css` or `script` of a pane: '' when missing. */
function code(value: unknown, what: string): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value !== 'string' || value.length > PANE_CODE_LIMIT) {
    fail(`${what} is not text of at most ${PANE_CODE_LIMIT} characters`);
  }
  return value;
}

/** `at` of a pane: a cell, or null for an off-map pane. A missing `at` is a broken write, not an off-map pane. */
function parseAt(value: unknown, what: string): MapCell | null {
  if (value === null) {
    return null;
  }
  if (!isObject(value)) {
    fail(`${what} is not a map cell {x, y} or null`);
  }
  return { x: int(value.x, `${what}.x`), y: int(value.y, `${what}.y`) };
}

const SITE_FIELDS = ['url', 'appHosts', 'signInHosts', 'desktopMode', 'hiddenElements', 'launcher', 'css', 'script'];
const PANE_FIELDS = ['id', 'at', 'label', 'widget', 'appWidgets', ...SITE_FIELDS];

function parsePane(value: unknown, what: string): PaneSpec {
  if (!isObject(value) || !Object.hasOwn(value, 'at')) {
    fail(`${what} is not a pane`);
  }
  const base = { id: str(value.id, `${what}.id`), at: parseAt(value.at, `${what}.at`), label: str(value.label, `${what}.label`) };
  const extra = unknownFields(value, PANE_FIELDS);
  /** A pane has one kind: a widget pane has no field of the other kinds. */
  const only = (kind: string, name: string) => {
    const other = ['widget', 'appWidgets', ...SITE_FIELDS].find(field => field !== kind && value[field] !== undefined);
    if (other !== undefined) {
      fail(`${what} is ${name}, so it has no ${other}`);
    }
  };
  if (value.widget !== undefined) {
    only('widget', 'a widget pane');
    const { html, hosts } = parseWidget(value.widget, `${what}.widget`, fail);
    return { ...base, widget: { html, hosts, ...unknownFields(value.widget, ['html', 'hosts']) }, ...extra };
  }
  if (value.appWidgets !== undefined) {
    only('appWidgets', 'an Android widget pane');
    return { ...base, appWidgets: parseAppWidgetGrid(value.appWidgets, `${what}.appWidgets`, fail), ...extra };
  }
  const pane: SitePaneSpec = withCode(
    {
      ...base,
      url: str(value.url, `${what}.url`),
      appHosts: strings(value.appHosts, `${what}.appHosts`),
      signInHosts: strings(value.signInHosts, `${what}.signInHosts`),
      desktopMode: bool(value.desktopMode, `${what}.desktopMode`),
      hiddenElements: strings(value.hiddenElements, `${what}.hiddenElements`),
      launcher: bool(value.launcher, `${what}.launcher`),
    },
    code(value.css, `${what}.css`),
    code(value.script, `${what}.script`),
  );
  const host = httpsHost(pane.url);
  if (host === null || !pane.appHosts.some(pattern => hostMatches(host, pattern))) {
    fail(`${what}.url must be an https address on one of its app hosts`);
  }
  if (host.endsWith(`.${WIDGET_DOMAIN}`)) {
    fail(`${what}.url is a widget address: a widget pane has a widget and no url`);
  }
  if (httpsOrigin(pane.url) === LAUNCHER_ORIGIN && !pane.launcher) {
    fail(`${what} is a bundled launcher pane, so launcher must be true`);
  }
  return { ...pane, ...extra };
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
    ...parseIconSettings(value),
    pageDots: value.pageDots === undefined ? DEFAULT_PAGE_DOTS : parsePageDots(value.pageDots),
    ...(value.launcherBundle === undefined ? {} : { launcherBundle: httpsAddress(value.launcherBundle, 'settings.launcherBundle') }),
    ...unknownFields(value, [...Object.keys(DEFAULT_SETTINGS), 'launcherBundle']),
  };
}

function httpsAddress(value: unknown, what: string): string {
  const address = str(value, what);
  if (httpsHost(address) === null) {
    fail(`${what} must be an https address`);
  }
  return address;
}

function parsePageDots(value: unknown): PageDots {
  if (!isObject(value)) {
    fail('settings.pageDots is not an object');
  }
  const holdMs = int(value.holdMs, 'settings.pageDots.holdMs');
  if (holdMs < PAGE_DOTS_HOLD_MS[0] || holdMs > PAGE_DOTS_HOLD_MS[1]) {
    fail(`settings.pageDots.holdMs must be between ${PAGE_DOTS_HOLD_MS[0]} and ${PAGE_DOTS_HOLD_MS[1]}`);
  }
  return { shown: bool(value.shown, 'settings.pageDots.shown'), holdMs, ...unknownFields(value, ['shown', 'holdMs']) };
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
    if (JSON.stringify(checked).length > DATA_LIMITS.stored) {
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
  const extra = unknownFields(value, ['kind', 'pack', 'icon']);
  if (value.kind === 'original') {
    return { kind: 'original', ...extra };
  }
  if (value.kind === 'pack') {
    return { kind: 'pack', pack: iconPackId(value.pack, `${what}.pack`), icon: str(value.icon, `${what}.icon`), ...extra };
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
    sources[id as FlorbPackId] = httpsAddress(url, what);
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
  if (!isObject(value) || value.version !== CONFIG_VERSION || !Array.isArray(value.panes)) {
    fail(`The configuration is not a Florb Launcher configuration (version ${CONFIG_VERSION})`);
  }
  const panes = value.panes.map((pane, index) => parsePane(pane, `panes[${index}]`));
  const onMap = panes.filter(isOnMap);
  if (new Set(onMap.map(pane => cellKey(pane.at))).size !== onMap.length) {
    fail('Two panes share a map position');
  }
  if (new Set(panes.map(pane => pane.id)).size !== panes.length) {
    fail('Two panes share an id');
  }
  if (!onMap.some(isHomePane)) {
    fail('The configuration has no Home pane at 0, 0');
  }
  return {
    version: CONFIG_VERSION,
    panes,
    settings: parseSettings(value.settings),
    appData: parseAppData(value.appData),
    ...unknownFields(value, ['version', 'panes', 'settings', 'appData']),
  };
}

/** `host:port` of an https address, or null. Plain string parsing: React Native's `URL` is a loose polyfill. */
function httpsAuthority(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) {
    return null;
  }
  const authority = ['/', '?', '#', '\\'].reduce((rest, end) => rest.split(end)[0], trimmed.slice('https://'.length));
  return authority.slice(authority.lastIndexOf('@') + 1);
}

/** Lower-case host of an https address, or null. */
export function httpsHost(url: string): string | null {
  return httpsAuthority(url)?.split(':')[0].toLowerCase() || null;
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
  const port = (httpsAuthority(url) ?? '').split(':').slice(1).join(':');
  if (![...port].every(char => char >= '0' && char <= '9')) {
    return null;
  }
  return port === '' || port === '443' ? `https://${host}` : `https://${host}:${port}`;
}

/** `pattern` is a host name, or `*.domain` for every subdomain of that domain. Same rule as SitePage.kt. */
export function hostMatches(host: string, pattern: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern;
}

/** Sign-in pages that many sites use. They open in the pane with an address bar. */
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

/** The hosts that load in a new website pane for `host`: the host, its `www.` form and its whole domain. */
export function defaultAppHosts(host: string): string[] {
  const domain = siteDomain(host);
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  // Sites often send the start page to a subdomain: www.google.com, consent.google.com, m.example.com.
  return [...new Set([host, bare, domain, `*.${domain}`])];
}

/** A website pane without a name and an address, for the pane editor to fill in. */
export function blankSitePane(at: MapCell | null, id: string): SitePaneSpec {
  return { id, at, label: '', url: 'https://', appHosts: [], signInHosts: [...COMMON_SIGN_IN_HOSTS], desktopMode: false, hiddenElements: [], launcher: false };
}

/** A new website pane for `url`. Its whole domain loads in the pane. Null when `url` is not https. */
export function newSitePane(url: string, at: MapCell | null, id: string): SitePaneSpec | null {
  const host = httpsHost(url);
  if (host === null) {
    return null;
  }
  return { ...blankSitePane(at, id), label: asLabel(siteDomain(host).split('.')[0]), url: url.trim(), appHosts: defaultAppHosts(host) };
}

type LauncherPaneKind = 'grid' | 'drawer' | 'search' | 'canvas';

const LAUNCHER_PANES: Readonly<Record<LauncherPaneKind, { readonly label: string; readonly url: string }>> = {
  grid: { label: 'Apps', url: GRID_URL },
  drawer: { label: 'App list', url: DRAWER_URL },
  search: { label: 'Search', url: SEARCH_URL },
  canvas: { label: 'Canvas', url: CANVAS_URL },
};

/** A pane of the bundled launcher web app: an app grid, the app list, search or a canvas (README R75). */
export function launcherPane(kind: LauncherPaneKind, at: MapCell | null, id: string): SitePaneSpec {
  return { ...blankSitePane(at, id), ...LAUNCHER_PANES[kind], appHosts: [LAUNCHER_ORIGIN.slice('https://'.length)], signInHosts: [], launcher: true };
}

/** Which bundled launcher pane this is, or null for any other website. */
export function launcherPaneKind(pane: PaneSpec): LauncherPaneKind | null {
  if (!isSitePane(pane)) {
    return null;
  }
  const address = pane.url.split('#')[0].split('?')[0];
  const kinds = Object.keys(LAUNCHER_PANES) as LauncherPaneKind[];
  return kinds.find(kind => LAUNCHER_PANES[kind].url === address) ?? null;
}

const cellKey = (cell: MapCell) => `${cell.x},${cell.y}`;

/** The four cells that a swipe leads to. */
export function neighbours({ x, y }: MapCell): MapCell[] {
  return [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }];
}

/**
 * Panes that a swipe can reach from Home, along rows and columns. A pane outside this set shows only through
 * `Florb.showPage`, and no swipe leaves it.
 */
export function reachablePanes(config: Config): Set<string> {
  const byCell = new Map(mapPanes(config).map(pane => [cellKey(pane.at), pane]));
  const seen = new Set<string>();
  const queue: MapCell[] = [{ x: 0, y: 0 }];
  // The queue grows while the loop runs.
  for (const cell of queue) {
    const pane = byCell.get(cellKey(cell));
    if (pane !== undefined && !seen.has(pane.id)) {
      seen.add(pane.id);
      queue.push(...neighbours(cell));
    }
  }
  return seen;
}

export function paneAt(config: Config, at: MapCell): OnMapPane | undefined {
  return mapPanes(config).find(pane => pane.at.x === at.x && pane.at.y === at.y);
}

/**
 * Moves a pane to a cell, or off the map with `to` null (README R56, R84). A pane in that cell takes the old place (off
 * the map when the moved pane was off the map), so Home (0, 0) always has a pane. Returns null when nothing moves or the
 * move would leave 0, 0 empty. The settings screen and the layout editor both move panes with it.
 */
export function movePane(config: Config, paneId: string, to: MapCell | null): Config | null {
  const pane = config.panes.find(candidate => candidate.id === paneId);
  const same = (a: MapCell | null, b: MapCell | null) => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y);
  if (pane === undefined || same(pane.at, to)) {
    return null;
  }
  const other = to === null ? undefined : paneAt(config, to);
  if (other === undefined && isHomePane(pane)) {
    return null;
  }
  return {
    ...config,
    panes: config.panes.map(candidate =>
      candidate.id === paneId ? { ...candidate, at: to } : candidate.id === other?.id ? { ...candidate, at: pane.at } : candidate,
    ),
  };
}

/** A new widget pane with `widget`. */
export function newWidgetPane(widget: Widget, at: MapCell | null, id: string): WidgetPaneSpec {
  return { id, at, label: 'Widget', widget };
}

/** A new Android widget pane with no widgets. The person adds them on the phone. */
export function newAndroidWidgetPane(at: MapCell | null, id: string): AndroidWidgetPaneSpec {
  return { id, at, label: 'Android widgets', appWidgets: DEFAULT_APP_WIDGET_GRID };
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** A stored value as a label: "circle" shows as "Circle". */
export function asLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
