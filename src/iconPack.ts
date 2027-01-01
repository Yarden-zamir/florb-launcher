/**
 * Florb icon packs, the app list that a pack maker needs, and the order in which an app gets its icon.
 * The format is documented in README.md ("Icon packs"). The native side (IconPacks.kt) renders every icon to a PNG
 * file; this file only checks packs and picks a file.
 */
import type { LauncherApp } from './apps';
import { httpsHost, type FlorbPackId, type IconOverride, type IconPackId, type Settings } from './config';
import type { LiveIcon } from '../web/launcher/src/protocol';
import { isPaneColor } from './color';
import { downloadText } from './download';
import { isObject } from './util';
import { textHash } from '../web/launcher/src/widget';

// --- App list -----------------------------------------------------------------------------------------------------

type AppList = {
  readonly florbAppList: 1;
  readonly apps: ReadonlyArray<{ readonly label: string; readonly packageName: string }>;
};

/** The installed apps, sorted by package name, as the input for a custom icon pack. */
export function appList(apps: ReadonlyArray<LauncherApp>): AppList {
  return {
    florbAppList: 1,
    apps: apps
      .map(app => ({ label: app.label, packageName: app.packageName }))
      .sort((a, b) => (a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0)),
  };
}

// --- Pack format --------------------------------------------------------------------------------------------------

type IconFallback = {
  /** Drawn behind the app's own icon. */
  readonly background: string | null;
  /** The app's own icon shows only where this image is opaque. */
  readonly mask: string | null;
  /** Drawn on top of the app's own icon. */
  readonly overlay: string | null;
  /** Size of the app's own icon, as a part of the full icon. */
  readonly scale: number;
  /**
   * A colour (`#rrggbb`). When set, an app with a monochrome icon layer (Android 13 and later) shows that layer in this
   * colour instead of its full icon. Null: always the full icon.
   */
  readonly monochrome: string | null;
  /** Draws an app's icon again in the style of the pack (IconStyle.kt). Null: no, or a style that only a newer Florb knows. */
  readonly generate: GeneratedStyle | null;
};

/** The colour words of IconAnalysis.kt (`Hue`). */
const HUES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white', 'black'] as const;

type GeneratedStyle = {
  readonly style: 'neo';
  /** The colours (`#rrggbb`) of the tile and of the drawing on it, for each colour word. */
  readonly palette: Readonly<Record<(typeof HUES)[number], readonly [tile: string, drawing: string]>>;
};

export type FlorbIconPack = {
  readonly florbIconPack: 1;
  /** Lower-case letters, digits and dashes. Importing a pack with the same id replaces the stored one. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** Icon image by package name. */
  readonly icons: Readonly<Record<string, string>>;
  /** More icons by any name, offered in "Change icon". */
  readonly extras: Readonly<Record<string, string>>;
  /** How apps without an icon in the pack look. Null keeps their own icon. */
  readonly fallback: IconFallback | null;
  /**
   * Live icons by package name (README R36): SVG text with `{day}`, `{weekday}`, `{month}`, `{hour}`, `{minute}`,
   * `{hourAngle}` and `{minuteAngle}`. On the phone a live icon shows instead of the app's entry in `icons`.
   */
  readonly live: Readonly<Record<string, string>>;
  /** Icons for more apps than a phone has, next to the pack at its address (`withCatalog`). Null without one. */
  readonly catalog: { readonly path: string; readonly shards: number } | null;
};

export const PACK_LIMITS = {
  /** Characters of pack JSON. Large packs belong at an https address with https icon images. */
  json: 10_000_000,
  icons: 3000,
  /** Files of a catalogue. */
  shards: 1000,
  /** Characters of one icon image address. */
  image: 1_000_000,
  scale: [0.3, 1],
  /** Live icons, and the characters of one SVG template. */
  live: 50,
  template: 100_000,
} as const;

const IMAGE_PREFIXES = [
  'data:image/png;base64,',
  'data:image/webp;base64,',
  'data:image/jpeg;base64,',
  'data:image/svg+xml;base64,',
  'data:image/svg+xml;utf8,',
  'data:image/svg+xml,',
] as const;

export class InvalidIconPackError extends Error {}

function fail(message: string): never {
  throw new InvalidIconPackError(message);
}

function text(value: unknown, what: string, max = 200): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    fail(`${what} is not text of 1 to ${max} characters`);
  }
  return value;
}

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-';
const PACKAGE_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.';

function packId(value: unknown, what = 'id'): string {
  const id = text(value, what, 40);
  if (![...id].every(char => ID_CHARS.includes(char)) || id.startsWith('-')) {
    fail(`${what} must use only lower-case letters, digits and dashes`);
  }
  return id;
}

function image(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length > PACK_LIMITS.image) {
    fail(`${what} is not an image address of at most ${PACK_LIMITS.image} characters`);
  }
  if (value.startsWith('https://') ? httpsHost(value) === null : !IMAGE_PREFIXES.some(prefix => value.startsWith(prefix))) {
    fail(`${what} must be an https address or a PNG, WebP, JPEG or SVG data: address`);
  }
  return value;
}

function images(value: unknown, what: string, isKey: (key: string) => boolean): Record<string, string> {
  if (value === undefined) {
    return {};
  }
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!isKey(key)) {
        fail(`${what} has an invalid key "${key.slice(0, 80)}"`);
      }
      return [key, image(item, `${what}.${key}`)];
    }),
  );
}

function isPackageName(key: string): boolean {
  return key.includes('.') && key.length <= 255 && [...key].every(char => PACKAGE_CHARS.includes(char));
}

function optionalImage(value: unknown, what: string): string | null {
  return value === undefined || value === null ? null : image(value, what);
}

/** Live icon templates: SVG text, by package name. */
function parseLive(value: unknown): Record<string, string> {
  if (value === undefined) {
    return {};
  }
  if (!isObject(value)) {
    fail('live is not an object');
  }
  const entries = Object.entries(value);
  if (entries.length > PACK_LIMITS.live) {
    fail(`live has more than ${PACK_LIMITS.live} icons`);
  }
  for (const [key, template] of entries) {
    if (!isPackageName(key)) {
      fail(`live: "${key.slice(0, 60)}" is not a package name`);
    }
    if (typeof template !== 'string' || !template.trimStart().startsWith('<svg') || template.length > PACK_LIMITS.template) {
      fail(`live.${key} is not SVG text of at most ${PACK_LIMITS.template} characters`);
    }
  }
  return value as Record<string, string>;
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && isPaneColor(`${value}ff`);
}

function parseGenerate(value: unknown): GeneratedStyle | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isObject(value) || typeof value.style !== 'string') {
    fail('fallback.generate needs a style');
  }
  if (value.style !== 'neo') {
    return null;
  }
  const { palette } = value;
  const wrong = HUES.find(hue => {
    const pair = isObject(palette) ? palette[hue] : undefined;
    return !Array.isArray(pair) || pair.length !== 2 || !pair.every(isColor);
  });
  if (wrong !== undefined) {
    fail(`fallback.generate.palette.${wrong} must be two colours like ["#ffffff", "#1a1a1a"]`);
  }
  return { style: 'neo', palette: palette as GeneratedStyle['palette'] };
}

function parseFallback(value: unknown): IconFallback | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isObject(value)) {
    fail('fallback is not an object');
  }
  const scale = value.scale ?? 1;
  const [low, high] = PACK_LIMITS.scale;
  if (typeof scale !== 'number' || scale < low || scale > high) {
    fail(`fallback.scale must be a number between ${low} and ${high}`);
  }
  const monochrome = value.monochrome ?? null;
  if (monochrome !== null && !isColor(monochrome)) {
    fail('fallback.monochrome must be a colour like #1a1a1a');
  }
  const fallback = {
    background: optionalImage(value.background, 'fallback.background'),
    mask: optionalImage(value.mask, 'fallback.mask'),
    overlay: optionalImage(value.overlay, 'fallback.overlay'),
    scale,
    monochrome,
    generate: parseGenerate(value.generate),
  };
  if (fallback.background === null && fallback.mask === null && fallback.overlay === null) {
    fail('fallback needs a background, a mask or an overlay');
  }
  return fallback;
}

function parseCatalog(value: unknown): FlorbIconPack['catalog'] {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isObject(value) || typeof value.shards !== 'number' || !Number.isInteger(value.shards) || value.shards < 1 || value.shards > PACK_LIMITS.shards) {
    fail(`catalog.shards is not a whole number from 1 to ${PACK_LIMITS.shards}`);
  }
  return { path: packId(value.path, 'catalog.path'), shards: value.shards };
}

/** Parses and checks a Florb icon pack. Throws `InvalidIconPackError` with the first problem. */
export function parseIconPack(json: string): FlorbIconPack {
  if (json.length > PACK_LIMITS.json) {
    fail(`The pack is larger than ${PACK_LIMITS.json} characters. Use https icon images.`);
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    fail('The pack is not valid JSON');
  }
  if (!isObject(value) || value.florbIconPack !== 1) {
    fail('This is not a Florb icon pack ("florbIconPack": 1)');
  }
  const icons = images(value.icons, 'icons', isPackageName);
  const extras = images(value.extras, 'extras', key => key.trim() !== '' && key.length <= 100);
  const shared = Object.keys(extras).find(key => key in icons);
  if (shared !== undefined) {
    fail(`"${shared}" is in both icons and extras`);
  }
  if (Object.keys(icons).length + Object.keys(extras).length > PACK_LIMITS.icons) {
    fail(`The pack has more than ${PACK_LIMITS.icons} icons`);
  }
  return {
    florbIconPack: 1,
    id: packId(value.id),
    name: text(value.name, 'name', 60),
    version: text(value.version, 'version', 30),
    icons,
    extras,
    fallback: parseFallback(value.fallback),
    live: parseLive(value.live),
    catalog: parseCatalog(value.catalog),
  };
}

// --- Packs that the phone draws -----------------------------------------------------------------------------------

/**
 * The packs that the phone draws for every app, without a download (`DrawnPack` in IconStyle.kt). A stored pack cannot
 * have a colon in its id, so these never meet one. An older phone does not have them: its apps keep their own icons.
 */
export const DRAWN_PACKS: ReadonlyArray<{ readonly id: FlorbPackId; readonly name: string }> = [
  { id: 'florb:drawn:neo-pop', name: 'Neo pop' },
  { id: 'florb:drawn:sticker', name: 'Sticker' },
  { id: 'florb:drawn:neon-line', name: 'Neon line' },
];

export function isDrawnPack(id: string): boolean {
  return DRAWN_PACKS.some(pack => pack.id === id);
}

// --- Download from an address ---------------------------------------------------------------------------------

/**
 * Downloads a pack from its address in `settings.iconPackSources` and checks it (`downloadText`). A layout from the sync
 * server can name the address, so the pack must pass every rule of `parseIconPack`, and its id must be the id that the
 * layout names.
 */
export async function downloadPack(
  id: FlorbPackId,
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly json: string; readonly pack: FlorbIconPack }> {
  const json = await downloadText(url, PACK_LIMITS.json, 'application/json', fetchImpl);
  const pack = parseIconPack(json);
  if (`florb:${pack.id}` !== id) {
    fail(`The address holds the pack "florb:${pack.id}", not "${id}"`);
  }
  return { json, pack };
}

/** The file of a catalogue that holds an app. packs/neo-minimal/catalog.mjs has the same hash. */
export function catalogShard(packageName: string, shards: number): number {
  let hash = 0;
  for (const char of packageName) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 65_536;
  }
  return hash % shards;
}

/**
 * The downloaded pack with the icons of its catalogue for the apps in `packageNames` that the pack itself does not draw.
 * It asks the address of the pack for whole shards, so the site never learns which app a phone has. The version names the
 * added apps too, so the phone stores the pack again after an install. Throws when a shard does not load: the stored pack
 * then stays as it is.
 */
export async function withCatalog(
  download: Awaited<ReturnType<typeof downloadPack>>,
  url: string,
  packageNames: Iterable<string>,
  fetchImpl: typeof fetch = fetch,
): Promise<Awaited<ReturnType<typeof downloadPack>>> {
  const { catalog, icons, extras } = download.pack;
  if (catalog === null) {
    return download;
  }
  const wanted = [...new Set(packageNames)].filter(name => isPackageName(name) && !(name in icons)).sort();
  const files = [...new Set(wanted.map(name => catalogShard(name, catalog.shards)))];
  const base = url.split(/[?#]/)[0]?.split('/').slice(0, -1).join('/') ?? '';
  const shards = await Promise.all(
    files.map(async file => {
      const json = await downloadText(`${base}/${catalog.path}/${file}.json`, PACK_LIMITS.json, 'application/json', fetchImpl);
      return images(JSON.parse(json), `catalog ${file}`, isPackageName);
    }),
  );
  const found: Record<string, string> = Object.assign({}, ...shards);
  const room = PACK_LIMITS.icons - Object.keys(icons).length - Object.keys(extras).length;
  const added = wanted.filter(name => found[name] !== undefined).slice(0, room);
  if (added.length === 0) {
    return download;
  }
  const json = JSON.stringify({
    ...(JSON.parse(download.json) as object),
    version: `${download.pack.version}+${textHash(added.join(' '))}`.slice(0, 30),
    icons: { ...icons, ...Object.fromEntries(added.map(name => [name, found[name]])) },
  });
  return { json, pack: parseIconPack(json) };
}

/** The live icons of `IconPacks.load` (README R36). Throws on a shape that the launcher pages cannot draw. */
export function parseLiveIcons(value: unknown): Record<string, LiveIcon> {
  if (value === undefined) {
    return {};
  }
  if (!isObject(value)) {
    throw new Error('live is not an object');
  }
  const isText = (item: unknown) => typeof item === 'string';
  const isNumber = (item: unknown) => typeof item === 'number';
  const isHand = (hand: unknown) => hand === null || (isObject(hand) && isText(hand.image) && isNumber(hand.from) && isNumber(hand.to));
  const isLive = (live: unknown) =>
    isObject(live) &&
    ((live.kind === 'svg' && isText(live.template)) ||
      (live.kind === 'calendar' && Array.isArray(live.days) && live.days.length === 31 && live.days.every(isText)) ||
      (live.kind === 'clock' && isText(live.face) && isHand(live.hour) && isHand(live.minute) && isNumber(live.defaultHour) && isNumber(live.defaultMinute)));
  const wrong = Object.keys(value).find(packageName => !isLive(value[packageName]));
  if (wrong !== undefined) {
    throw new Error(`The live icon of ${wrong} has a wrong shape`);
  }
  return value as Record<string, LiveIcon>;
}

// --- Which icon an app gets ---------------------------------------------------------------------------------------

/** The rendered icon files of the active pack (`Florb.loadIconPack`), by package name. */
export type LoadedPack = {
  readonly id: IconPackId;
  /** Apps that the pack has an icon for. */
  readonly icons: Readonly<Record<string, string>>;
  /** Apps without an icon in the pack, drawn with the pack's fallback. */
  readonly fallback: Readonly<Record<string, string>>;
  /** Live icons of the pack (README R36), with `file://` addresses, by package name. */
  readonly live: Readonly<Record<string, LiveIcon>>;
};

type IconSource = 'original' | 'override' | 'pack' | 'fallback';

/**
 * The icon file for an app, first match wins:
 * 1. The user picked "Original icon": the app's own icon.
 * 2. The user picked an icon from a pack, and it rendered.
 * 3. The active pack has an icon for the app; with a live icon too (`live`, README R36).
 * 4. The active pack has a fallback.
 * 5. The app's own icon.
 * `picked` holds the rendered file of each pack override ('' when it did not render).
 */
export function resolveIcon(
  packageName: string,
  own: string,
  settings: Pick<Settings, 'iconPack' | 'iconOverrides'>,
  pack: LoadedPack | null,
  picked: Readonly<Record<string, string>>,
): { readonly uri: string; readonly source: IconSource; readonly live?: LiveIcon } {
  const override: IconOverride | undefined = settings.iconOverrides[packageName];
  if (override?.kind === 'original') {
    return { uri: own, source: 'original' };
  }
  const pickedUri = override?.kind === 'pack' ? picked[packageName] : undefined;
  if (pickedUri !== undefined && pickedUri !== '') {
    return { uri: pickedUri, source: 'override' };
  }
  // A pack that loaded for an earlier setting does not count.
  const active = pack !== null && pack.id === settings.iconPack ? pack : null;
  const packUri = active?.icons[packageName];
  const live = active?.live[packageName];
  if (packUri !== undefined || live !== undefined) {
    // A live icon without a static one: the app's own icon shows where the live icon cannot draw.
    return { uri: packUri ?? own, source: 'pack', ...(live === undefined ? {} : { live }) };
  }
  const fallbackUri = active?.fallback[packageName];
  if (fallbackUri !== undefined) {
    return { uri: fallbackUri, source: 'fallback' };
  }
  return { uri: own, source: 'original' };
}

// --- Picker -----------------------------------------------------------------------------------------------------

/** Names that look like the app first: the pack's icon for the package, then names with a word of the label. */
export function rankIconNames(names: ReadonlyArray<string>, app: Pick<LauncherApp, 'label' | 'packageName'>, query: string): string[] {
  const needle = query.trim().toLowerCase();
  const words = app.label.toLowerCase().split(' ').filter(word => word.length > 2);
  const score = (name: string) => {
    const lower = name.toLowerCase();
    if (name === app.packageName) {
      return 0;
    }
    return words.some(word => lower.includes(word)) ? 1 : 2;
  };
  return names
    .filter(name => needle === '' || name.toLowerCase().includes(needle))
    .map(name => ({ name, rank: score(name) }))
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.name);
}
