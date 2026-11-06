import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  DeviceEventEmitter,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import { filterApps, type LauncherApp } from '../apps';
import type { Config } from '../config';
import { addApp, packagesOn } from '../grid';
import { launchApp } from '../launcher';
import { updateConfig, useApps } from '../store';
import { AppIcon } from './AppIcon';
import { IconPicker } from './IconPicker';
import { Menu, type MenuRequest } from './Menu';
import { colors, text } from './theme';

/** All apps, A to Z, with search. Hidden apps show only while searching. */
export function DrawerPage({ config }: { config: Config }) {
  const { settings } = config;
  const insets = useSafeAreaInsets();
  const appsState = useApps();
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pickingIcon, setPickingIcon] = useState<LauncherApp | null>(null);
  const closeIconPicker = useCallback(() => setPickingIcon(null), []);
  const [width, setWidth] = useState(0);

  const labelled = useMemo(() => {
    const apps = appsState.kind === 'ready' ? appsState.apps : [];
    return apps
      .map(app => ({ ...app, label: settings.appLabels[app.packageName] ?? app.label }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
  }, [appsState, settings.appLabels]);

  const hidden = useMemo(() => new Set(settings.hiddenApps), [settings.hiddenApps]);
  const visible = useMemo(() => {
    const matches = filterApps(labelled, query);
    return query.trim() === '' ? matches.filter(app => !hidden.has(app.packageName)) : matches;
  }, [hidden, labelled, query]);

  useEffect(() => {
    const reset = () => {
      setQuery('');
      setMenu(null);
      Keyboard.dismiss();
    };
    const home = DeviceEventEmitter.addListener('florbHomePressed', reset);
    const moved = DeviceEventEmitter.addListener('florbPageChanged', reset);
    return () => {
      home.remove();
      moved.remove();
    };
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menu !== null || query !== '') {
        setMenu(null);
        setQuery('');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [menu, query]);

  const addToHome = useCallback((packageName: string) => {
    updateConfig(current => {
      const home = current.pages.find(page => page.at.x === 0 && page.at.y === 0);
      if (home?.kind !== 'grid') {
        return current;
      }
      if (packagesOn(home.items).has(packageName)) {
        setNotice('This app is on Home already.');
        return current;
      }
      const items = addApp(home.items, packageName, current.settings);
      if (items === null) {
        setNotice('Home is full. Make room or add a page in the launcher settings.');
        return current;
      }
      setNotice('Added to Home.');
      return { ...current, pages: current.pages.map(page => (page.id === home.id ? { ...home, items } : page)) };
    });
  }, []);

  const toggleHidden = useCallback((packageName: string) => {
    updateConfig(current => {
      const list = current.settings.hiddenApps;
      const hiddenApps = list.includes(packageName) ? list.filter(name => name !== packageName) : [...list, packageName];
      return { ...current, settings: { ...current.settings, hiddenApps } };
    });
  }, []);

  const columns = settings.drawerColumns;
  const slot = width > 0 ? (width - 16) / columns : 0;
  const icon = Math.min(settings.iconSize, slot - 16);

  const renderItem = ({ item }: { item: LauncherApp }) => (
    <Pressable
      style={({ pressed }) => [styles.slot, { width: slot }, pressed && styles.pressed]}
      onPress={() => launchApp(item.packageName)}
      onLongPress={event => {
        Florb.haptic();
        const { pageX, pageY } = event.nativeEvent;
        setMenu({
          anchor: { x: pageX - icon / 2, y: pageY - icon / 2, width: icon, height: icon },
          title: item.label,
          shortcutsOf: item.packageName,
          entries: [
            { label: 'Add to Home', onPress: () => addToHome(item.packageName) },
            { label: hidden.has(item.packageName) ? 'Show in app list' : 'Hide from app list', onPress: () => toggleHidden(item.packageName) },
            { label: 'Change icon…', onPress: () => setPickingIcon(item) },
            { label: 'App info', onPress: () => Florb.openAppInfo(item.packageName) },
            { label: 'Uninstall', onPress: () => Florb.uninstallApp(item.packageName), danger: true },
          ],
        });
      }}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={item.label}
    >
      <AppIcon app={item} size={icon} shape={settings.iconShape} />
      <Text style={[text.label, styles.label, hidden.has(item.packageName) && styles.hiddenLabel]} numberOfLines={1}>
        {item.label}
      </Text>
    </Pressable>
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <View style={styles.header}>
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search apps"
          placeholderTextColor="rgba(255,255,255,0.6)"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="go"
          onSubmitEditing={() => {
            const first = visible[0];
            if (first) {
              launchApp(first.packageName);
              setQuery('');
            }
          }}
        />
        <Pressable style={styles.gear} onPress={() => Florb.openSettings()} accessibilityRole="button" accessibilityLabel="Launcher settings">
          <Text style={styles.gearText}>⚙</Text>
        </Pressable>
      </View>
      {appsState.kind === 'error' && <Text style={styles.message}>Could not load apps: {appsState.message}</Text>}
      {width > 0 && (
        <FlatList
          key={columns}
          data={visible}
          numColumns={columns}
          keyExtractor={app => app.packageName}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          initialNumToRender={40}
          ListEmptyComponent={
            <Text style={styles.message}>{appsState.kind === 'loading' ? 'Loading apps…' : 'No apps match'}</Text>
          }
        />
      )}
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {pickingIcon !== null && <IconPicker app={pickingIcon} pack={settings.iconPack} onClose={closeIconPicker} />}
      {notice !== null && (
        <Pressable style={[styles.notice, { bottom: insets.bottom + 24 }]} onPress={() => setNotice(null)}>
          <Text style={styles.noticeText}>{notice}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 8, gap: 10 },
  search: {
    flex: 1,
    backgroundColor: colors.search,
    color: '#fff',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 10,
    fontSize: 16,
  },
  gear: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.search },
  gearText: { color: '#fff', fontSize: 20 },
  list: { paddingHorizontal: 8 },
  slot: { alignItems: 'center', paddingVertical: 10, borderRadius: 16 },
  pressed: { opacity: 0.6 },
  label: { marginTop: 5, maxWidth: '92%' },
  hiddenLabel: { opacity: 0.5 },
  message: { color: '#fff', textAlign: 'center', marginTop: 32, fontSize: 15 },
  notice: { position: 'absolute', left: 24, right: 24, backgroundColor: colors.panel, padding: 14, borderRadius: 14 },
  noticeText: { color: colors.panelText, textAlign: 'center' },
});
