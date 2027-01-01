import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import type { LauncherApp } from '../apps';
import type { IconOverride, IconPackId } from '../config';
import { DRAWN_PACKS, rankIconNames } from '../iconPack';
import { listPackIcons } from '../icons';
import { useBack } from '../settings/controls';
import { updateSettings } from '../store';
import { messageOf } from '../util';
import { colors } from './theme';

/** At Android's normal text size; larger text gets fewer and wider cells (README R91). */
const COLUMNS = 5;

function setOverride(packageName: string, override: IconOverride | null): Promise<boolean> {
  return updateSettings(({ iconOverrides: { [packageName]: _old, ...others } }) => ({
    iconOverrides: override === null ? others : { ...others, [packageName]: override },
  }));
}

/** `rendered`: the icon files of this picker by name, so a cell that comes back on screen makes no new native call. */
function PackIcon({ pack, name, size, rendered }: { pack: IconPackId; name: string; size: number; rendered: Map<string, string> }) {
  const [uri, setUri] = useState(rendered.get(name) ?? null);
  useEffect(() => {
    if (rendered.has(name)) {
      return;
    }
    let live = true;
    Florb.renderPackIcon(pack, name)
      .catch(() => '')
      .then(file => {
        rendered.set(name, file);
        if (live) {
          setUri(file);
        }
      });
    return () => {
      live = false;
    };
  }, [pack, name, rendered]);
  if (uri === null || uri === '') {
    return <View style={[styles.empty, { width: size, height: size }]}>{uri === '' && <Text style={styles.emptyText}>×</Text>}</View>;
  }
  return <Image source={{ uri }} style={{ width: size, height: size }} />;
}

/** Full-page picker for one app's icon: its icon as Florb draws it (`DRAWN_PACKS`), an icon from the active pack, the pack's default, or the app's own icon. */
export function IconPicker({ app, pack, onClose }: { app: LauncherApp; pack: IconPackId | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const columns = Math.max(2, Math.floor(COLUMNS / Math.max(fontScale, 1)));
  const [names, setNames] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const rendered = useRef(new Map<string, string>()).current;
  const drawn = useRef(new Map(DRAWN_PACKS.map(({ id }) => [id, new Map<string, string>()]))).current;
  useBack(onClose);

  useEffect(() => {
    if (pack === null) {
      return;
    }
    let live = true;
    listPackIcons(pack)
      .then(list => live && setNames(list))
      .catch(problem => live && setError(messageOf(problem)));
    return () => {
      live = false;
    };
  }, [pack]);

  const ranked = useMemo(() => (names === null ? [] : rankIconNames(names, app, query)), [names, app, query]);
  const cell = Math.floor((width - 32) / columns);
  const choose = async (override: IconOverride | null) => {
    // A failure shows an alert, and the picker stays for another try.
    if (await setOverride(app.packageName, override)) {
      onClose();
    }
  };
  const action = (label: string, onPress: () => void) => (
    <Pressable style={({ pressed }) => [styles.action, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button">
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );

  const iconCell = (from: IconPackId, icon: string, name: string, files: Map<string, string>) => (
    <Pressable
      key={from}
      style={({ pressed }) => [styles.cell, { width: cell, minHeight: cell + 14 }, pressed && styles.pressed]}
      onPress={() => choose({ kind: 'pack', pack: from, icon })}
      accessibilityRole="button"
      accessibilityLabel={name}
    >
      <PackIcon pack={from} name={icon} size={cell - 22} rendered={files} />
      <Text style={styles.name} numberOfLines={1}>
        {name}
      </Text>
    </Pressable>
  );

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom }]}>
      <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
        Icon for {app.label}
      </Text>
      <View style={styles.actions}>
        {action(pack === null ? 'Default' : 'Pack default', () => choose(null))}
        {action('Original icon', () => choose({ kind: 'original' }))}
        {action('Cancel', onClose)}
      </View>
      <View style={styles.drawn}>{DRAWN_PACKS.map(({ id, name }) => iconCell(id, app.packageName, name, drawn.get(id) ?? rendered))}</View>
      {pack === null ? (
        <Text style={styles.message}>No icon pack is active. Pick one in Launcher settings › Icons.</Text>
      ) : (
        <>
          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder="Search icons"
            accessibilityLabel="Search icons"
            placeholderTextColor="rgba(255,255,255,0.6)"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {error !== null && <Text style={styles.message}>The pack did not load: {error}</Text>}
          {names === null && error === null && <Text style={styles.message}>Loading icons…</Text>}
          {names !== null && ranked.length === 0 && <Text style={styles.message}>{names.length === 0 ? 'This pack has no icons.' : `No icon has "${query.trim()}" in its name.`}</Text>}
          <FlatList
            data={ranked}
            key={columns}
            numColumns={columns}
            keyExtractor={name => name}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={30}
            windowSize={5}
            contentContainerStyle={styles.grid}
            renderItem={({ item }) => iconCell(pack, item, item, rendered)}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: 'rgba(20, 20, 24, 0.97)' },
  title: { color: colors.panelText, fontSize: 20, fontWeight: '700', paddingHorizontal: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, paddingVertical: 10 },
  action: { minHeight: 48, justifyContent: 'center', backgroundColor: colors.search, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, margin: 4 },
  actionText: { color: colors.panelText, fontSize: 14 },
  search: { marginHorizontal: 16, marginBottom: 8, backgroundColor: colors.search, color: '#fff', borderRadius: 12, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  message: { color: colors.panelMuted, fontSize: 15, padding: 20 },
  drawn: { flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 8 },
  grid: { paddingHorizontal: 16, paddingBottom: 24 },
  cell: { alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.1)' },
  empty: { borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: colors.panelMuted },
  name: { color: colors.panelMuted, fontSize: 9, marginTop: 3, maxWidth: '92%' },
});
