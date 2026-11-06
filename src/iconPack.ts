/**
 * Florb icon packs, the app list that a pack maker needs, and the order in which an app gets its icon.
 * The format is documented in README.md ("Icon packs"). The native side (IconPacks.kt) renders every icon to a PNG
 * file; this file only checks packs and picks a file.
 */
import type { LauncherApp } from './apps';
import { httpsHost, type FlorbPackId, type IconOverride, type IconPackId, type Settings } from './config';

// --- App list -----------------------------------------------------------------------------------------------------

export type AppList = {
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

export type IconFallback = {
  /** Drawn behind the app's own icon. */
  readonly background: string | null;
  /** The app's own icon shows only where this image is opaque. */
  readonly mask: string | null;
  /** Drawn on top of the app's own icon. */
  readonly overlay: string | null;
  /** Size of the app's own icon, as a part of the full icon. */
  readonly scale: number;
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
};

export const PACK_LIMITS = {
  /** Characters of pack JSON. Large packs belong at an https address with https icon images. */
  json: 10_000_000,
  icons: 3000,
  /** Characters of one icon image address. */
  image: 1_000_000,
  scale: [0.3, 1],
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, what: string, max = 200): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    fail(`${what} is not text of 1 to ${max} characters`);
  }
  return value;
}

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-';
const PACKAGE_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.';

function packId(value: unknown): string {
  const id = text(value, 'id', 40);
  if (![...id].every(char => ID_CHARS.includes(char)) || id.startsWith('-')) {
    fail('id must use only lower-case letters, digits and dashes');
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
  const fallback = {
    background: optionalImage(value.background, 'fallback.background'),
    mask: optionalImage(value.mask, 'fallback.mask'),
    overlay: optionalImage(value.overlay, 'fallback.overlay'),
    scale,
  };
  if (fallback.background === null && fallback.mask === null && fallback.overlay === null) {
    fail('fallback needs a background, a mask or an overlay');
  }
  return fallback;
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
  };
}

// --- Download from an address ---------------------------------------------------------------------------------

const DOWNLOAD_TIMEOUT_MS = 20_000;

/**
 * Downloads a pack from its address in `settings.iconPackSources` and checks it. A layout from the sync server can
 * name the address, so the download trusts nothing:
 * - https only, also after redirects; no cookies go with it;
 * - a time limit, and the size limit of `PACK_LIMITS.json` before the body is read when the server names its size;
 * - every rule of `parseIconPack`, and the pack id must be the id that the layout names.
 */
export async function downloadPack(
  id: FlorbPackId,
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly json: string; readonly pack: FlorbIconPack }> {
  if (httpsHost(url) === null) {
    fail(`${url} is not an https address`);
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { credentials: 'omit', signal: abort.signal, headers: { accept: 'application/json' } });
    if (response.url !== '' && httpsHost(response.url) === null) {
      fail('The address sent the download to a page that is not https');
    }
    if (!response.ok) {
      fail(`The address answered ${response.status}`);
    }
    const size = Number(response.headers.get('content-length') ?? '0');
    if (size > PACK_LIMITS.json * 4) {
      fail(`The pack is larger than ${PACK_LIMITS.json} characters`);
    }
    const json = await response.text();
    const pack = parseIconPack(json);
    if (`florb:${pack.id}` !== id) {
      fail(`The address holds the pack "florb:${pack.id}", not "${id}"`);
    }
    return { json, pack };
  } finally {
    clearTimeout(timer);
  }
}

// --- Which icon an app gets ---------------------------------------------------------------------------------------

/** The rendered icon files of the active pack (`Florb.loadIconPack`), by package name. */
export type LoadedPack = {
  readonly id: IconPackId;
  /** Apps that the pack has an icon for. */
  readonly icons: Readonly<Record<string, string>>;
  /** Apps without an icon in the pack, drawn with the pack's fallback. */
  readonly fallback: Readonly<Record<string, string>>;
};

export type IconSource = 'original' | 'override' | 'pack' | 'fallback';

/**
 * The icon file for an app, first match wins:
 * 1. The user picked "Original icon": the app's own icon.
 * 2. The user picked an icon from a pack, and it rendered.
 * 3. The active pack has an icon for the app.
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
): { readonly uri: string; readonly source: IconSource } {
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
  if (packUri !== undefined) {
    return { uri: packUri, source: 'pack' };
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
