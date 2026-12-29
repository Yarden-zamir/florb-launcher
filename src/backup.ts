/**
 * Backup and restore (README R14). A write that replaces the whole layout first keeps the stored one on this phone, so it
 * always has a way back, also after a restart.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import Florb from '../specs/NativeFlorb';
import { focusOf } from '../web/launcher/src/focus';
import { parseLauncherData } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { InvalidConfigError, parseConfig, type Config } from './config';
import { WRITE_TRIES } from './layoutWrites';
import { createStore, writeConfig } from './store';
import { isObject, messageOf } from './util';

/** Checks a pasted backup, also the grids in it. Throws `InvalidConfigError` with the reason. */
export function parseBackup(text: string): Config {
  if (text.trim() === '') {
    throw new InvalidConfigError('Paste a backup first');
  }
  const config = parseConfig(text);
  const data = config.appData[LAUNCHER_ORIGIN] ?? {};
  try {
    parseLauncherData(data);
    focusOf(data);
  } catch (problem) {
    throw new InvalidConfigError(`The grids in it cannot be read: ${messageOf(problem)}`);
  }
  return config;
}

/** The layout that the last replacement took away, as its stored text: it can be one that this version cannot read. */
export type KeptLayout = { readonly json: string; readonly at: number; /** For example "the restore". */ readonly before: string };

const STORAGE_KEY = 'florb.keptLayout.v1';
const keptStore = createStore<KeptLayout | null>(null);

function parseKept(raw: string | null): KeptLayout | null {
  const value: unknown = raw === null ? null : JSON.parse(raw);
  return isObject(value) && typeof value.json === 'string' && typeof value.at === 'number' && typeof value.before === 'string'
    ? { json: value.json, at: value.at, before: value.before }
    : null;
}

export function useKeptLayout(): KeptLayout | null {
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then(raw => keptStore.get() === null && keptStore.set(parseKept(raw)))
      .catch(problem => console.warn('Florb: the kept layout did not load', problem));
  }, []);
  return useSyncExternalStore(keptStore.subscribe, keptStore.get);
}

/** Keeps the stored layout before `before` replaces it. Answers its generation. Throws when the phone cannot store it. */
export async function keepLayout(before: string): Promise<number> {
  const { json, generation } = Florb.readConfig();
  if (json !== '') {
    const kept = { json, at: Date.now(), before };
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
    keptStore.set(kept);
  }
  return generation;
}

/** Replaces the whole layout and keeps the old one. Answers false, after an alert, when the layout did not change. */
export async function replaceLayout(next: Config, before: string): Promise<boolean> {
  try {
    for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
      const generation = await keepLayout(before);
      // Another write came after the copy: keep that layout instead.
      let changed = false;
      const stored = await writeConfig(state => {
        changed = state.generation !== generation;
        return changed ? null : next;
      });
      if (!changed) {
        return stored;
      }
    }
    throw new Error('The layout kept changing; try again');
  } catch (problem) {
    Alert.alert('The layout did not change', `Florb could not keep the layout of now first: ${messageOf(problem)}`);
    return false;
  }
}
