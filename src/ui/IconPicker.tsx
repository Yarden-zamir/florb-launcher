import React, { useEffect, useMemo, useState } from 'react';
import { BackHandler, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import type { LauncherApp } from '../apps';
import type { IconOverride, IconPackId } from '../config';
import { rankIconNames } from '../iconPack';
import { listPackIcons } from '../icons';
import { updateConfig } from '../store';
import { colors } from './theme';

const COLUMNS = 5;
/** Rendered icon files by pack and name. Rendering is cached natively too; this saves the bridge calls. */
const rendered = new Map<string, string>();

function setOverride(packageName: string, override: IconOverride | null): void {
  updateConfig(current => {
    const iconOverrides = { ...current.settings.iconOverrides };
    if (override === null) {
      delete iconOverrides[packageName];
    } else {
      iconOverrides[packageName] = override;
    }
    return { ...current, settings: { ...current.settings, iconOverrides } };
  });
}

function PackIcon({ pack, name, size }: { pack: IconPackId; name: string; size: number }) {
  const key = `${pack}\n${name}`;
  const [uri, setUri] = useState(rendered.get(key) ?? null);
  useEffect(() => {
    if (rendered.has(key)) {
      return;
    }
    let live = true;
    Florb.renderPackIcon(pack, name)
      .catch(() => '')
      .then(file => {
        rendered.set(key, file);
        if (live) {
          setUri(file);
        }
      });
    return () => {
      live = false;
    };
  }, [key, pack, name]);
  if (uri === null || uri === '') {
    return <View style={[styles.empty, { width: size, height: size }]}>{uri === '' && <Text style={styles.emptyText}>×</Text>}</View>;
  }
  return <Image source={{ uri }} style={{ width: size, height: size }} />;
}

/** Full-page picker for one app's icon: an icon from the active pack, the pack's default, or the app's own icon. */
export function IconPicker({ app, pack, onClose }: { app: LauncherApp; pack: IconPackId | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [names, setNames] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    Florb.holdPager(true);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => {
      sub.remove();
      Florb.holdPager(false);
    };
  }, [onClose]);

  useEffect(() => {
    if (pack === null) {
      return;
    }
    let live = true;
    listPackIcons(pack)
      .then(list => live && setNames(list))
      .catch(problem => live && setError(problem instanceof Error ? problem.message : String(problem)));
    return () => {
      live = false;
    };
  }, [pack]);

  const ranked = useMemo(() => (names === null ? [] : rankIconNames(names, app, query)), [names, app, query]);
  const cell = Math.floor((width - 32) / COLUMNS);
  const choose = (override: IconOverride | null) => {
    setOverride(app.packageName, override);
    onClose();
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom }]}>
      <Text style={styles.title} numberOfLines={1}>
        Icon for {app.label}
      </Text>
      <View style={styles.actions}>
        <Pressable style={styles.action} onPress={() => choose(null)}>
          <Text style={styles.actionText}>{pack === null ? 'Default' : 'Pack default'}</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={() => choose({ kind: 'original' })}>
          <Text style={styles.actionText}>Original icon</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={onClose}>
          <Text style={styles.actionText}>Cancel</Text>
        </Pressable>
      </View>
      {pack === null ? (
        <Text style={styles.message} onPress={() => Florb.openSettings()}>
          No icon pack is active. Pick one in Settings › Icons.
        </Text>
      ) : (
        <>
          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder="Search icons"
            placeholderTextColor="rgba(255,255,255,0.6)"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {error !== null && <Text style={styles.message}>The pack did not load: {error}</Text>}
          {names === null && error === null && <Text style={styles.message}>Loading icons…</Text>}
          <FlatList
            data={ranked}
            numColumns={COLUMNS}
            keyExtractor={name => name}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={30}
            windowSize={5}
            contentContainerStyle={styles.grid}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.cell, { width: cell, height: cell + 14 }, pressed && styles.pressed]}
                onPress={() => choose({ kind: 'pack', pack, icon: item })}
                accessibilityLabel={item}
              >
                <PackIcon pack={pack} name={item} size={cell - 22} />
                <Text style={styles.name} numberOfLines={1}>
                  {item}
                </Text>
              </Pressable>
            )}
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
  action: { backgroundColor: colors.search, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, margin: 4 },
  actionText: { color: colors.panelText, fontSize: 14 },
  search: { marginHorizontal: 16, marginBottom: 8, backgroundColor: colors.search, color: '#fff', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  message: { color: colors.panelMuted, fontSize: 15, padding: 20 },
  grid: { paddingHorizontal: 16, paddingBottom: 24 },
  cell: { alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.1)' },
  empty: { borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: colors.panelMuted },
  name: { color: colors.panelMuted, fontSize: 9, marginTop: 3, maxWidth: '92%' },
});
