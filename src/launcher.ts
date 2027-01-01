import { DeviceEventEmitter } from 'react-native';
import Florb from '../specs/NativeFlorb';
import { toLauncherApps, type LauncherApp } from './apps';

/** The installed apps of every profile, without Florb (android/…/florb/apps/AppPlatform.kt). */
export async function loadApps(): Promise<LauncherApp[]> {
  const raw: unknown = JSON.parse(await Florb.installedApps());
  if (!Array.isArray(raw)) {
    throw new Error('The app list is not a list');
  }
  return toLauncherApps(raw);
}

export const isDefaultHome = (): Promise<boolean> => Florb.isDefaultHome();

/** Shows the system "set as Home app" dialog. Answers whether Florb is the Home app after it. */
export const requestDefaultHome = (): Promise<boolean> => Florb.requestDefaultHome();

/** Opens Android Home app settings, where the user picks the original launcher again. */
export async function openHomeSettings(): Promise<void> {
  Florb.openHomeSettings();
}

/** Calls `onChange` after each change of the app list. */
export function watchAppChanges(onChange: () => void): void {
  DeviceEventEmitter.addListener('florbAppsChanged', onChange);
}
