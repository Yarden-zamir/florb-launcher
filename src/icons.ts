import { useSyncExternalStore } from 'react';
import Florb from '../specs/NativeFlorb';
import type { LauncherApp } from './apps';
import { isIconPackId, type FlorbPackId, type IconPackId, type Settings } from './config';
import { downloadPack, parseLiveIcons, resolveIcon, withCatalog, type LoadedPack } from './iconPack';
import type { LiveIcon } from '../web/launcher/src/protocol';
import { subscribeShownConfig } from './focus';
import { createStore, subscribeApps, type AppsState } from './store';

/**
 * The rendered icons of the active pack and of the icons picked for single apps. They load again when the pack,
 * the picked icons or the installed apps change.
 */

type IconSettings = Pick<Settings, 'iconPack' | 'iconOverrides'>;

export type IconsState = {
  readonly pack: LoadedPack | null;
  /** Rendered file of each pack override by package name; '' when it did not render. */
  readonly picked: Readonly<Record<string, string>>;
  readonly loading: boolean;
  /** Why the active pack did not load, or null. */
  readonly error: string | null;
  /** Why a pack from `settings.iconPackSources` did not download, or null. */
  readonly sourceError: string | null;
  /** The icon settings (`iconKey`) and the app list that `pack` and `picked` belong to. */
  readonly forKey: string | null;
  readonly forApps: AppsState | null;
};

const iconsStore = createStore<IconsState>({ pack: null, picked: {}, loading: false, error: null, sourceError: null, forKey: null, forApps: null });

function iconKey(settings: IconSettings): string {
  return JSON.stringify([settings.iconPack, settings.iconOverrides]);
}

/** True when the icons are rendered for exactly these settings and apps, so a change of pack never flashes. */
export function iconsReadyFor(icons: IconsState, settings: IconSettings, apps: AppsState): boolean {
  return !icons.loading && icons.forKey === iconKey(settings) && icons.forApps === apps;
}
let requestedKey = '';
let requestedApps: AppsState | null = null;
/** Counts the requests. Only the newest one may change the store: loads can finish out of order. */
let requests = 0;

function files(value: unknown, what: string): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${what} is not an object`);
  }
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

function parseLoadedPack(id: IconPackId, json: string): LoadedPack {
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null) {
    throw new Error('The rendered pack is not an object');
  }
  const { icons, fallback, live } = value as Record<string, unknown>;
  return { id, icons: files(icons, 'icons'), fallback: files(fallback, 'fallback'), live: parseLiveIcons(live) };
}

async function load(settings: IconSettings, key: string, apps: AppsState, request: number): Promise<void> {
  let pack: LoadedPack | null = null;
  let error: string | null = null;
  if (settings.iconPack !== null) {
    try {
      pack = parseLoadedPack(settings.iconPack, await Florb.loadIconPack(settings.iconPack));
    } catch (problem) {
      error = problem instanceof Error ? problem.message : String(problem);
    }
  }
  const picked: Record<string, string> = {};
  for (const [packageName, override] of Object.entries(settings.iconOverrides)) {
    if (override.kind === 'pack') {
      picked[packageName] = await Florb.renderPackIcon(override.pack, override.icon).catch(() => '');
    }
  }
  if (request === requests) {
    iconsStore.set({ ...iconsStore.get(), pack, picked, loading: false, error, forKey: key, forApps: apps });
  }
}

/** Loads the icons for these settings once per change of settings or installed apps. */
function requestIcons(settings: IconSettings, apps: AppsState): void {
  const key = iconKey(settings);
  if (key === requestedKey && apps === requestedApps) {
    return;
  }
  requestedKey = key;
  requestedApps = apps;
  requests += 1;
  const request = requests;
  if (settings.iconPack === null && Object.keys(settings.iconOverrides).length === 0) {
    // Nothing to render. Set after this render, like a native answer.
    Promise.resolve().then(
      () => request === requests && iconsStore.set({ ...iconsStore.get(), pack: null, picked: {}, loading: false, error: null, forKey: key, forApps: apps }),
    );
    return;
  }
  Promise.resolve().then(() => request === requests && iconsStore.set({ ...iconsStore.get(), loading: true }));
  load(settings, key, apps, request).catch(() => undefined);
}

let requestedSources = '';

/**
 * Downloads each pack of `settings.iconPackSources` that is missing or has another version than the stored one, with the
 * icons of its catalogue for the installed apps. Runs once per JavaScript runtime and again when the addresses or the
 * installed apps change, never on every sync.
 */
async function syncSources(sources: Readonly<Record<FlorbPackId, string>>, packageNames: ReadonlyArray<string>, key: string): Promise<void> {
  const stored = new Map((await listIconPacks()).map(pack => [pack.id, pack.version]));
  const problems: string[] = [];
  let changed = false;
  for (const [id, url] of Object.entries(sources) as Array<[FlorbPackId, string]>) {
    try {
      const { json, pack } = await withCatalog(await downloadPack(id, url), url, packageNames);
      if (key !== requestedSources) {
        return;
      }
      if (stored.get(id) !== pack.version) {
        await Florb.saveIconPack(json);
        changed = true;
      }
    } catch (problem) {
      problems.push(`${id}: ${problem instanceof Error ? problem.message : String(problem)}`);
    }
  }
  if (key !== requestedSources) {
    return;
  }
  iconsStore.set({ ...iconsStore.get(), sourceError: problems.length === 0 ? null : problems.join('; ') });
  if (changed) {
    reloadIcons();
  }
}

function requestSources(sources: Readonly<Record<FlorbPackId, string>>, apps: AppsState): void {
  if (apps.kind === 'loading') {
    return;
  }
  const packageNames = apps.kind === 'ready' ? apps.apps.map(app => app.packageName).sort() : [];
  const key = JSON.stringify([sources, packageNames]);
  if (key === requestedSources) {
    return;
  }
  requestedSources = key;
  syncSources(sources, packageNames, key).catch(problem => iconsStore.set({ ...iconsStore.get(), sourceError: String(problem) }));
}

export function useIcons(): IconsState {
  watchIcons();
  return useSyncExternalStore(iconsStore.subscribe, iconsStore.get);
}

/** The icon file that an app shows now, and its live icon (src/iconPack.ts `resolveIcon`). */
export function iconOf(app: LauncherApp, settings: IconSettings, icons: IconsState): { readonly uri: string; readonly live?: LiveIcon } {
  return resolveIcon(app.packageName, app.icon, settings, icons.pack, icons.picked);
}

/** Calls `listener` now and after each change of the rendered icons. */
export function subscribeIcons(listener: (state: IconsState) => void): () => void {
  listener(iconsStore.get());
  return iconsStore.subscribe(() => listener(iconsStore.get()));
}

let watching = false;
/** Requests the icons for the latest settings and apps. Set by `watchIcons`. */
let refreshIcons: () => void = () => undefined;

/**
 * Loads the icons and downloads the packs from their addresses whenever the configuration or the installed apps
 * change, also while no settings screen is open. Runs once per JavaScript runtime.
 */
export function watchIcons(): void {
  if (watching) {
    return;
  }
  watching = true;
  let settings: Settings | null = null;
  let apps: AppsState = { kind: 'loading' };
  refreshIcons = () => {
    if (settings !== null) {
      requestIcons(settings, apps);
      requestSources(settings.iconPackSources, apps);
    }
  };
  // The icon pack of the focus mode that is on (README R81), so a mode change renders its icons first.
  subscribeShownConfig(state => {
    settings = state.kind === 'ready' ? state.config.settings : null;
    refreshIcons();
  });
  subscribeApps(state => {
    apps = state;
    refreshIcons();
  });
}

// --- Packs ------------------------------------------------------------------------------------------------------

export type PackInfo = { readonly id: IconPackId; readonly name: string; readonly version: string };

/** Stored Florb packs and installed Android icon pack apps. */
export async function listIconPacks(): Promise<PackInfo[]> {
  const value: unknown = JSON.parse(await Florb.listIconPacks());
  if (!Array.isArray(value)) {
    throw new Error('The icon pack list is not a list');
  }
  return value.flatMap(item =>
    typeof item === 'object' &&
    item !== null &&
    typeof item.id === 'string' &&
    isIconPackId(item.id) &&
    typeof item.name === 'string' &&
    typeof item.version === 'string'
      ? [{ id: item.id, name: item.name, version: item.version }]
      : [],
  );
}

export async function listPackIcons(pack: IconPackId): Promise<string[]> {
  const value: unknown = JSON.parse(await Florb.listPackIcons(pack));
  if (!Array.isArray(value)) {
    throw new Error('The icon names are not a list');
  }
  return value.filter((name): name is string => typeof name === 'string');
}

/** Renders the icons again, for example after a pack with the same id was imported again. */
export function reloadIcons(): void {
  requestedKey = '';
  refreshIcons();
}
