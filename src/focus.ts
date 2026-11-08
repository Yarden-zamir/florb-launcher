/**
 * The part of the focus modes (README R81) that React Native applies: the icon pack of the mode that is on. The phone
 * keeps which mode is on (Focus.kt); the modes are in the launcher data (web/launcher/src/focus.ts).
 */
import { DeviceEventEmitter } from 'react-native';
import Florb from '../specs/NativeFlorb';
import { FOCUS_OFF, activeMode, focusOf } from '../web/launcher/src/focus';
import { InvalidDataError } from '../web/launcher/src/model';
import { FOCUS_ACCESS, LAUNCHER_ORIGIN, type FocusAccess, type FocusState } from '../web/launcher/src/protocol';
import type { Config } from './config';
import { createStore, subscribeConfig, type ConfigState } from './store';

/** `Florb.getFocus()`. A reply that does not read is a bug of the native side: it throws. */
export function parseFocusState(json: string): FocusState {
  const value: unknown = JSON.parse(json);
  if (typeof value === 'object' && value !== null && 'mode' in value && 'allowAppsUntil' in value && 'byHand' in value && 'missing' in value) {
    const { mode, allowAppsUntil, byHand, missing } = value;
    if (
      (mode === null || typeof mode === 'string') &&
      (allowAppsUntil === null || typeof allowAppsUntil === 'number') &&
      typeof byHand === 'boolean' &&
      Array.isArray(missing) &&
      missing.every(each => (FOCUS_ACCESS as ReadonlyArray<unknown>).includes(each))
    ) {
      return { mode, allowAppsUntil, byHand, missing: missing as FocusAccess[] };
    }
  }
  throw new TypeError('Florb.getFocus() is not a FocusState');
}

/** `config` as it shows in the mode of `focus`: the mode's icon pack. Modes that do not read change nothing. */
export function shownConfig(config: Config, focus: FocusState): Config {
  let mode;
  try {
    mode = activeMode(focusOf(config.appData[LAUNCHER_ORIGIN] ?? {}), focus);
  } catch (problem) {
    // The launcher pages say that the launcher data is broken.
    if (problem instanceof InvalidDataError) {
      return config;
    }
    throw problem;
  }
  if (mode?.iconPack === undefined) {
    return config;
  }
  return { ...config, settings: { ...config.settings, iconPack: mode.iconPack } };
}

const focusStore = createStore<FocusState>(FOCUS_OFF);
let focusWatched = false;

function watchFocus(): void {
  if (focusWatched) {
    return;
  }
  focusWatched = true;
  focusStore.set(parseFocusState(Florb.getFocus()));
  DeviceEventEmitter.addListener('florbFocusChanged', () => focusStore.set(parseFocusState(Florb.getFocus())));
}

/**
 * The configuration as the launcher shows it, in the focus mode that is on. The icons and the app list of the
 * launcher pages use it; the settings screen changes the stored configuration (`subscribeConfig`).
 */
export function subscribeShownConfig(listener: (state: ConfigState) => void): () => void {
  watchFocus();
  let state: ConfigState | null = null;
  const send = () => {
    if (state !== null) {
      listener(state.kind === 'ready' ? { kind: 'ready', config: shownConfig(state.config, focusStore.get()) } : state);
    }
  };
  const stopConfig = subscribeConfig(next => {
    state = next;
    send();
  });
  const stopFocus = focusStore.subscribe(send);
  return () => {
    stopConfig();
    stopFocus();
  };
}
