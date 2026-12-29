import React, { useEffect } from 'react';
import { BackHandler, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { startGoneApps } from './goneAppsRuntime';
import { startLauncherApps } from './launcherApps';
import { watchLauncherBundle } from './launcherBundle';
import { seedConfig } from './seed';
import { startRemote } from './remote/runtime';
import { palette } from './settings/controls';
import { SettingsScreen } from './settings/SettingsScreen';
import { appsByPackage, useApps, useConfigState, writeConfig, type ConfigState } from './store';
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

/** The stored layout. On the first start it writes the starting layout, once the apps are known. */
function useSeededConfig(): ConfigState {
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
  return state;
}

export function FlorbRoot() {
  useSeededConfig();
  return null;
}

/** `iconFor`: a launcher pane asked to change the icon of this app (LauncherRequests.kt `ChangeIcon`). */
export function FlorbSettings({ iconFor = '' }: { iconFor?: string }) {
  const state = useSeededConfig();
  const apps = useApps();
  const app = appsByPackage(apps).get(iconFor);
  let content = <SettingsScreen state={state} />;
  // Without a layout or an app list the settings show, because they say what is wrong.
  if (iconFor !== '' && state.kind === 'ready' && apps.kind !== 'error') {
    content =
      app === undefined ? (
        <Text style={styles.message}>{apps.kind === 'ready' ? `${iconFor} is not installed.` : 'Loading the apps…'}</Text>
      ) : (
        <IconPicker app={app} pack={state.config.settings.iconPack} onClose={closeSettings} />
      );
  }
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}>{content}</SafeAreaProvider>;
}

const closeSettings = () => BackHandler.exitApp();

const styles = StyleSheet.create({
  // Below the status bar: this short text has no insets of its own.
  message: { paddingTop: 72, paddingHorizontal: 32, fontSize: 16, color: palette.text },
});
