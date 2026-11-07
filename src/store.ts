import { useSyncExternalStore } from 'react';
import { DeviceEventEmitter } from 'react-native';
import Florb from '../specs/NativeFlorb';
import type { LauncherApp } from './apps';
import { InvalidConfigError, parseConfig, validateConfig, type Config } from './config';
import { loadApps, watchAppChanges } from './launcher';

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

export type ConfigState =
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly config: Config }
  | { readonly kind: 'broken'; readonly message: string };

function readStoredConfig(): ConfigState {
  const json = Florb.getConfig();
  if (json === '') {
    return { kind: 'missing' };
  }
  try {
    return { kind: 'ready', config: parseConfig(json) };
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      return { kind: 'broken', message: error.message };
    }
    throw error;
  }
}

const configStore = createStore<ConfigState | null>(null);

// The native side changed the stored configuration, for example when a site pane allowed a new host.
DeviceEventEmitter.addListener('florbConfigChanged', () => {
  configStore.set(readStoredConfig());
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
 * Checks and stores a configuration. The native pager rebuilds its panes from it.
 * `source` is `remote` only for a configuration from the sync server, so it does not go back up as a local change.
 */
export function saveConfig(next: Config, source: 'local' | 'remote' = 'local'): void {
  const checked = validateConfig(next);
  Florb.setConfig(JSON.stringify(checked));
  configStore.set({ kind: 'ready', config: checked });
  if (source === 'local') {
    notifyLocalChange();
  }
}

/**
 * Changes the stored configuration. Throws when no configuration exists yet. It reads the stored configuration
 * first, because the native side writes the stored data of launcher panes (LauncherBridge.kt) without a round trip.
 */
export function updateConfig(change: (config: Config) => Config): void {
  const state = readStoredConfig();
  configStore.set(state);
  if (state.kind !== 'ready') {
    throw new Error('The launcher has no configuration yet');
  }
  saveConfig(change(state.config));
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
