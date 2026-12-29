import React, { useCallback, useEffect, type ReactNode } from 'react';
import { BackHandler, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import type { Config } from './config';
import { startGoneApps } from './goneAppsRuntime';
import { startLauncherApps } from './launcherApps';
import { watchLauncherBundle } from './launcherBundle';
import { seedConfig } from './seed';
import { startRemote } from './remote/runtime';
import { SettingsScreen } from './settings/SettingsScreen';
import { appsByPackage, useApps, useConfigState, writeConfig } from './store';
import { IconPicker } from './ui/IconPicker';

/**
 * The React Native components that the native side shows:
 * - "FlorbRoot": the main activity's own root. It renders nothing. It writes the starting layout on the first start;
 *   the panes are web pages (web/launcher, MainActivity.kt).
 * - "FlorbSettings": the settings screen (SettingsActivity.kt).
 */

let seeding = false;

// Remote control (docs/remote.md): one sync loop for the whole runtime, off until the user turns it on.
startRemote();
// The app list with its icons for the launcher panes.
startLauncherApps();
// Tiles of uninstalled apps leave the layout (README R86).
startGoneApps();
// A signed bundle of the launcher pages, when the layout names one (README R39).
watchLauncherBundle();

/** Returns the configuration, and writes the starting layout on the first start, once the apps are known. */
function useConfig(): { config: Config } | { message: string } | null {
  const state = useConfigState();
  const apps = useApps();
  useEffect(() => {
    if (state.kind === 'missing' && apps.kind === 'ready' && !seeding) {
      seeding = true;
      // Only while no layout is stored: one that came meanwhile (a restore, the sync) stays.
      const seed = seedConfig(apps.apps);
      writeConfig(current => (current.kind === 'missing' ? seed : null)).finally(() => {
        seeding = false;
      });
    }
  }, [state.kind, apps]);
  if (state.kind === 'ready') {
    return { config: state.config };
  }
  if (state.kind === 'broken') {
    return { message: `The launcher layout cannot be read: ${state.message}. Restore a backup or reset the layout in the settings.` };
  }
  return null;
}

function Frame({ children }: { children: ReactNode }) {
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}>{children}</SafeAreaProvider>;
}

export function FlorbRoot() {
  useConfig();
  return null;
}

/** `iconFor`: a launcher pane asked to change the icon of this app (LauncherRequests.kt `ChangeIcon`). */
export function FlorbSettings({ iconFor }: { iconFor?: string }) {
  const result = useConfig();
  const apps = useApps();
  const closePicker = useCallback(() => BackHandler.exitApp(), []);
  if (iconFor !== undefined && iconFor !== '' && result !== null && 'config' in result) {
    const app = appsByPackage(apps).get(iconFor);
    if (app === undefined) {
      return <Text style={styles.loading}>{apps.kind === 'ready' ? `${iconFor} is not installed.` : 'Loading…'}</Text>;
    }
    return (
      <Frame>
        <IconPicker app={app} pack={result.config.settings.iconPack} onClose={closePicker} />
      </Frame>
    );
  }
  return (
    <Frame>
      {result === null ? (
        <Text style={styles.loading}>Loading…</Text>
      ) : 'message' in result ? (
        <Text style={styles.loading}>{result.message}</Text>
      ) : (
        <SettingsScreen config={result.config} />
      )}
    </Frame>
  );
}

const styles = StyleSheet.create({
  loading: { padding: 32, fontSize: 16 },
});
