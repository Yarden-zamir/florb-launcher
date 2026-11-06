import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import type { LauncherApp } from '../apps';
import type { Settings } from '../config';
import { launchApp } from '../launcher';
import { AppIcon } from './AppIcon';
import { colors } from './theme';

type Box = { x: number; y: number; width: number; height: number };

const COLUMNS = 4;

/** An open folder: its name (tap to rename) and all its apps, scrolling when there are many. */
export function FolderOverlay({
  name,
  apps,
  appsByPackage,
  labelOf,
  settings,
  locked,
  onClose,
  onRename,
  onLongPressApp,
  onPressOut,
}: {
  name: string;
  apps: ReadonlyArray<string>;
  appsByPackage: ReadonlyMap<string, LauncherApp>;
  labelOf: (packageName: string) => string;
  settings: Settings;
  locked: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  onLongPressApp: (packageName: string, box: Box) => void;
  onPressOut: () => void;
}) {
  const screen = useWindowDimensions();
  const [draft, setDraft] = useState(name);
  const width = Math.min(screen.width - 32, 380);
  const slot = (width - 24) / COLUMNS;
  const icon = Math.min(settings.iconSize, slot - 16);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} />
      <View style={[styles.panel, { width, maxHeight: screen.height * 0.62 }]}>
        <TextInput
          style={styles.title}
          value={draft}
          editable={!locked}
          onChangeText={setDraft}
          onEndEditing={() => {
            const trimmed = draft.trim();
            if (trimmed !== '' && trimmed !== name) {
              onRename(trimmed);
            } else {
              setDraft(name);
            }
          }}
          selectTextOnFocus
          maxLength={40}
        />
        <ScrollView contentContainerStyle={styles.grid}>
          {apps.map(packageName => (
            <Pressable
              key={packageName}
              style={({ pressed }) => [styles.slot, { width: slot }, pressed && styles.pressed]}
              onPress={() => {
                onClose();
                launchApp(packageName);
              }}
              onLongPress={event => {
                const { pageX, pageY } = event.nativeEvent;
                onLongPressApp(packageName, { x: pageX - icon / 2, y: pageY - icon / 2, width: icon, height: icon });
              }}
              onPressOut={onPressOut}
              delayLongPress={350}
            >
              <AppIcon app={appsByPackage.get(packageName)} size={icon} shape={settings.iconShape} />
              <Text style={styles.label} numberOfLines={1}>
                {labelOf(packageName)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: colors.scrim },
  panel: {
    position: 'absolute',
    alignSelf: 'center',
    top: '22%',
    backgroundColor: colors.panel,
    borderRadius: 28,
    padding: 12,
    elevation: 14,
  },
  title: { color: colors.panelText, fontSize: 20, fontWeight: '600', textAlign: 'center', paddingVertical: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: 8 },
  slot: { alignItems: 'center', paddingVertical: 10, borderRadius: 16 },
  pressed: { opacity: 0.6 },
  label: { color: colors.panelText, fontSize: 12, marginTop: 6, maxWidth: '90%' },
});
