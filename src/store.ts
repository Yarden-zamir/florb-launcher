import { useSyncExternalStore } from 'react';
import { Alert, DeviceEventEmitter } from 'react-native';
import Florb from '../specs/NativeFlorb';
import type { LauncherApp } from './apps';
import type { Config, Settings } from './config';
import { loadApps, watchAppChanges } from './launcher';
import { changeLayout, readState, writeIfSame, type ConfigState, type Replaces } from './layoutWrites';

export type { ConfigState } from './layoutWrites';

/**
 * Shared state of the launcher. Every pane surface and the settings screen run in the same JavaScript runtime, so
 * they all see one configuration and one app list.
 */

type Listener = () => void;

export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// --- Configuration ----------------------------------------------------------------------------------------------
// The native side owns the stored layout (README R88, LayoutStore.kt). JavaScript shows a layout as stored only after
// the native write succeeded, and never replaces a newer generation with an older one.

const configStore = createStore<ConfigState | null>(null);

/** The stored layout, read now from the native side. */
export function readStoredConfig(): ConfigState {
  return readState(Florb);
}

function publish(state: ConfigState): void {
  const shown = configStore.get();
  if (shown === null || state.generation >= shown.generation) {
    configStore.set(state);
  }
}

// The native side changed the stored configuration, for example when a page moved a tile or a site pane allowed a new host.
DeviceEventEmitter.addListener('florbConfigChanged', () => {
  publish(readStoredConfig());
  notifyLocalChange();
});

// --- Remote control: local changes ------------------------------------------------------------------------------

const localChangeListeners = new Set<Listener>();

function notifyLocalChange(): void {
  localChangeListeners.forEach(listener => listener());
}

/** Calls `listener` after each change on the phone, not after a configuration from the server (src/remote). */
export function onLocalConfigChange(listener: Listener): () => void {
  localChangeListeners.add(listener);
  return () => {
    localChangeListeners.delete(listener);
  };
}

export function getConfigState(): ConfigState {
  let state = configStore.get();
  if (state === null) {
    state = readStoredConfig();
    configStore.set(state);
  }
  return state;
}

/**
 * Changes the stored layout on the phone: `change` gets the stored layout and answers the new one, or null for no
 * change. When a page wrote in between, `change` runs again on the new layout. Answers false when nothing was stored;
 * a failure shows an alert, and the stored layout stays. `replaces` is for a write that is not an edit (README R89).
 */
export async function writeConfig(change: (state: ConfigState) => Config | null, replaces: Replaces = ''): Promise<boolean> {
  try {
    const stored = await changeLayout(Florb, change, replaces);
    if (stored === null) {
      return false;
    }
    publish({ kind: 'ready', config: stored.config, generation: stored.generation });
    notifyLocalChange();
    return true;
  } catch (error) {
    Alert.alert('The layout did not change', error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** Changes the stored configuration (see `writeConfig`). Nothing happens while there is none that can be read. */
export function updateConfig(change: (config: Config) => Config): Promise<boolean> {
  return writeConfig(state => (state.kind === 'ready' ? change(state.config) : null));
}

/** Changes some of the settings (see `writeConfig`). `change` gets the stored settings, never an older copy of a screen. */
export function updateSettings(change: (settings: Settings) => Partial<Settings>): Promise<boolean> {
  return updateConfig(config => ({ ...config, settings: { ...config.settings, ...change(config.settings) } }));
}

/**
 * Stores a configuration from the sync server when the stored one is still the generation `base`, so a change on the
 * phone in between is never lost (it goes up next, docs/remote.md RC7). The phone keeps a copy of the old one (README R89).
 * It is not a local change (RC6). Answers
 * `changed` when a change came first; throws when the launcher refuses it.
 */
export async function applyRemoteConfig(config: Config, base: number): Promise<'stored' | 'changed'> {
  const outcome = await writeIfSame(Florb, config, base, 'server');
  if (outcome.kind === 'stored') {
    publish({ kind: 'ready', config: outcome.config, generation: outcome.generation });
  }
  return outcome.kind;
}

/** The configuration outside React. Calls `listener` now and after each change. */
export function subscribeConfig(listener: (state: ConfigState) => void): () => void {
  listener(getConfigState());
  return configStore.subscribe(() => listener(getConfigState()));
}

export function useConfigState(): ConfigState {
  return useSyncExternalStore(configStore.subscribe, getConfigState);
}

// --- Installed apps ---------------------------------------------------------------------------------------------

export type AppsState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly apps: ReadonlyArray<LauncherApp> }
  | { readonly kind: 'error'; readonly message: string };

const appsStore = createStore<AppsState>({ kind: 'loading' });
let appsWatched = false;
let appsLoads = 0;
const RUNTIME_START = Date.now();

export function refreshApps(): void {
  appsLoads += 1;
  // react-native-launcher-kit rewrites every icon file (cache/icons/<package>.png) in place on each load. A tag per
  // load makes the image caches read the new files, never a cached half-written one. Fresco and the launcher pages'
  // file handler ignore the query. The tag holds the start time of this JavaScript runtime: the launcher pages keep
  // the addresses of the last runtime (LauncherAppList.restore), so a count from 1 again would give a page the same
  // address for a file that changed.
  const load = `${RUNTIME_START}n${appsLoads}`;
  loadApps()
    .then(apps => appsStore.set({ kind: 'ready', apps: apps.map(app => (app.icon === '' ? app : { ...app, icon: `${app.icon}?load=${load}` })) }))
    .catch(error =>
      appsStore.set({
        kind: 'error',
        message: error instanceof Error ? error.message : String(error),
      }),
    );
}

function watchApps(): void {
  if (appsWatched) {
    return;
  }
  appsWatched = true;
  refreshApps();
  // Installs, removals and app updates. Not on every return to the launcher: each load rewrites all icon files.
  watchAppChanges(refreshApps);
}

export function useApps(): AppsState {
  watchApps();
  return useSyncExternalStore(appsStore.subscribe, appsStore.get);
}

export function appsByPackage(state: AppsState): ReadonlyMap<string, LauncherApp> {
  return new Map(state.kind === 'ready' ? state.apps.map(app => [app.packageName, app]) : []);
}

/** The app list outside React, for the remote control. Starts the app watch like `useApps`. */
export function subscribeApps(listener: (state: AppsState) => void): () => void {
  watchApps();
  listener(appsStore.get());
  return appsStore.subscribe(() => listener(appsStore.get()));
}
