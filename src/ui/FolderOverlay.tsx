import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LauncherApp } from '../apps';
import type { Settings } from '../config';
import { launchApp } from '../launcher';
import { AppIcon } from './AppIcon';
import { text } from './theme';

type Box = { x: number; y: number; width: number; height: number };

const COLUMNS = 3;
const ROWS = 4;

/**
 * An open folder, full screen over a dimmed launcher: its name (tap to rename) and its apps in pages of 3 × 4,
 * with dots. Swipe sideways between pages; tap outside the apps to close.
 */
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
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(name);
  const [page, setPage] = useState(0);
  // Whole pixels, so three slots never add up to a hair more than the page and wrap.
  const slotW = Math.floor(Math.min((screen.width - 48) / COLUMNS, 130));
  const gridW = slotW * COLUMNS;
  const icon = Math.min(Math.round(settings.iconSize * 1.15), slotW - 24);
  const slotH = icon + 44;
  const pages: string[][] = [];
  for (let index = 0; index < apps.length; index += COLUMNS * ROWS) {
    pages.push(apps.slice(index, index + COLUMNS * ROWS) as string[]);
  }

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} accessibilityLabel="Close folder" />
      <View pointerEvents="box-none" style={[styles.content, { paddingTop: insets.top + screen.height * 0.12 }]}>
        <TextInput
          style={[text.label, styles.title]}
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
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          style={{ width: gridW, maxHeight: slotH * ROWS }}
          onMomentumScrollEnd={event => setPage(Math.round(event.nativeEvent.contentOffset.x / gridW))}
        >
          {pages.map((pageApps, pageIndex) => (
            <View key={pageIndex} style={[styles.page, { width: gridW }]}>
              {pageApps.map(packageName => (
                <Pressable
                  key={packageName}
                  style={({ pressed }) => [styles.slot, { width: slotW, height: slotH }, pressed && styles.pressed]}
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
                  accessibilityRole="button"
                  accessibilityLabel={labelOf(packageName)}
                >
                  <AppIcon app={appsByPackage.get(packageName)} size={icon} shape={settings.iconShape} />
                  <Text style={[text.label, styles.label]} numberOfLines={1}>
                    {labelOf(packageName)}
                  </Text>
                </Pressable>
              ))}
            </View>
          ))}
        </ScrollView>
        {pages.length > 1 && (
          <View style={styles.dots} pointerEvents="none">
            {pages.map((_, index) => (
              <View key={index} style={[styles.dot, index === page && styles.dotOn]} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: 'rgba(30, 33, 40, 0.86)' },
  content: { ...StyleSheet.absoluteFill, alignItems: 'center' },
  title: { fontSize: 34, fontWeight: '500', marginBottom: 36, minWidth: 200 },
  page: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' },
  slot: { alignItems: 'center', paddingTop: 8, borderRadius: 18 },
  pressed: { opacity: 0.6 },
  label: { fontSize: 14, marginTop: 8, maxWidth: '94%' },
  dots: { flexDirection: 'row', gap: 10, marginTop: 24 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.4)' },
  dotOn: { backgroundColor: '#ffffff' },
});
