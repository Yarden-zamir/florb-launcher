import React, { useEffect, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import Florb from '../specs/NativeFlorb';
import type { Config } from './config';
import { seedConfig } from './seed';
import { startRemote } from './remote/runtime';
import { SettingsScreen } from './settings/SettingsScreen';
import { saveConfig, useApps, useConfigState } from './store';
import { DrawerPage } from './ui/DrawerPage';
import { GridPage } from './ui/GridPage';

/**
 * The React Native components that the native side shows:
 * - "FlorbRoot": the main activity's own root. It renders nothing; the pages are separate surfaces.
 * - "FlorbPage": one app grid or app list page of the map (MainActivity.kt creates one surface per page).
 * - "FlorbSettings": the settings screen (SettingsActivity.kt).
 */

let seeding = false;

// Remote control (docs/remote.md): one sync loop for the whole runtime, off until the user turns it on.
startRemote();

/** Returns the configuration, and writes the starting layout on the first start, once the apps are known. */
function useConfig(): { config: Config } | { message: string } | null {
  const state = useConfigState();
  const apps = useApps();
  useEffect(() => {
    if (state.kind === 'missing' && apps.kind === 'ready' && !seeding) {
      seeding = true;
      saveConfig(seedConfig(apps.apps));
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
  return null;
}

export function FlorbPage({ pageId }: { pageId: string }) {
  const result = useConfig();
  if (result === null) {
    return null;
  }
  if ('message' in result) {
    return (
      <View style={styles.problem}>
        <Text style={styles.problemText} onPress={() => Florb.openSettings()}>
          {result.message}
        </Text>
      </View>
    );
  }
  const page = result.config.pages.find(candidate => candidate.id === pageId);
  if (page === undefined || page.kind === 'site') {
    // The native side removes this surface when the page goes away.
    return null;
  }
  return <Frame>{page.kind === 'grid' ? <GridPage page={page} config={result.config} /> : <DrawerPage config={result.config} />}</Frame>;
}

export function FlorbSettings({ addSiteUrl }: { addSiteUrl?: string }) {
  const result = useConfig();
  return (
    <Frame>
      {result === null ? (
        <Text style={styles.loading}>Loading…</Text>
      ) : 'message' in result ? (
        <Text style={styles.loading}>{result.message}</Text>
      ) : (
        <SettingsScreen config={result.config} addSiteUrl={addSiteUrl} />
      )}
    </Frame>
  );
}

const styles = StyleSheet.create({
  problem: { flex: 1, justifyContent: 'center', padding: 32 },
  problemText: { color: '#fff', fontSize: 16, textAlign: 'center', backgroundColor: 'rgba(0,0,0,0.6)', padding: 16, borderRadius: 16 },
  loading: { padding: 32, fontSize: 16 },
});
