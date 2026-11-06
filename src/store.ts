import { useSyncExternalStore } from 'react';
import { DeviceEventEmitter } from 'react-native';
import Florb from '../specs/NativeFlorb';
import type { LauncherApp } from './apps';
import { InvalidConfigError, parseConfig, validateConfig, type Config } from './config';
import { loadApps, watchAppChanges } from './launcher';

/**
 * Shared state of the launcher. Every page surface and the settings screen run in the same JavaScript runtime, so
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

// The native side changed the stored configuration, for example when a site page allowed a new host.
DeviceEventEmitter.addListener('florbConfigChanged', () => configStore.set(readStoredConfig()));

export function getConfigState(): ConfigState {
  let state = configStore.get();
  if (state === null) {
    state = readStoredConfig();
    configStore.set(state);
  }
  return state;
}

/** Checks and stores a configuration. The native pager rebuilds its pages from it. */
export function saveConfig(next: Config): void {
  const checked = validateConfig(next);
  Florb.setConfig(JSON.stringify(checked));
  configStore.set({ kind: 'ready', config: checked });
}

/** Changes the stored configuration. Throws when no configuration exists yet. */
export function updateConfig(change: (config: Config) => Config): void {
  const state = getConfigState();
  if (state.kind !== 'ready') {
    throw new Error('The launcher has no configuration yet');
  }
  saveConfig(change(state.config));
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

export function refreshApps(): void {
  appsLoads += 1;
  const load = appsLoads;
  loadApps()
    // react-native-launcher-kit rewrites every icon file (cache/icons/<package>.png) on each load. A tag per load
    // makes the image cache read the new files, never a cached half-written one. Fresco ignores the query on file
    // addresses when it reads the file.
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
