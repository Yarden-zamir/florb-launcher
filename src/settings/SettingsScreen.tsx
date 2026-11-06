import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import {
  COMMON_SIGN_IN_HOSTS,
  ICON_SHAPES,
  InvalidConfigError,
  LIMITS,
  newId,
  newSitePage,
  pageAt,
  reachablePages,
  parseConfig,
  type Config,
  type MapCell,
  type PageSpec,
  type Settings,
  type SitePageSpec,
} from '../config';
import { fitToSize } from '../grid';
import { isDefaultHome, openHomeSettings, requestDefaultHome } from '../launcher';
import { seedConfig } from '../seed';
import { saveConfig, updateConfig, useApps } from '../store';
import { Menu, type MenuRequest } from '../ui/Menu';
import { Button, Choice, Row, Section, Stepper, Toggle, palette } from './controls';
import { SiteEditor } from './SiteEditor';
import { RemoteSection } from './RemoteSection';
import { IconSettings } from './IconSettings';
import { appList } from '../iconPack';

type Editing = { site: SitePageSpec; isNew: boolean } | null;

const CELL = 58;

/** The launcher settings. Every change saves at once, and the launcher pages follow it live. */
export function SettingsScreen({ config, addSiteUrl }: { config: Config; addSiteUrl?: string }) {
  const insets = useSafeAreaInsets();
  const appsState = useApps();
  const [editing, setEditing] = useState<Editing>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [isHome, setIsHome] = useState<boolean | null>(null);
  const [importText, setImportText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [appFilter, setAppFilter] = useState('');
  const { settings } = config;

  useEffect(() => {
    isDefaultHome().then(setIsHome).catch(() => setIsHome(null));
  }, []);

  // A web address shared from a browser opens the form to add it, left of the leftmost page in Home's row.
  useEffect(() => {
    if (addSiteUrl === undefined || addSiteUrl === '') {
      return;
    }
    const minX = Math.min(...config.pages.filter(page => page.at.y === 0).map(page => page.at.x));
    const site = newSitePage(addSiteUrl, { x: minX - 1, y: 0 }, newId('site'));
    if (site) {
      setEditing({ site, isNew: true });
    }
    // Only for the address that opened the screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSiteUrl]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (editing !== null || menu !== null) {
        setEditing(null);
        setMenu(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [editing, menu]);

  const setSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    updateConfig(current => ({ ...current, settings: { ...current.settings, [key]: value } }));
  }, []);

  const setGridSize = useCallback((columns: number, rows: number) => {
    updateConfig(current => ({
      ...current,
      settings: { ...current.settings, columns, rows, dock: current.settings.dock.slice(0, columns) },
      pages: current.pages.map(page =>
        page.kind === 'grid' ? { ...page, items: fitToSize(page.items, { columns, rows }) } : page,
      ),
    }));
  }, []);

  const putPage = useCallback((page: PageSpec) => {
    updateConfig(current => ({
      ...current,
      pages: current.pages.some(candidate => candidate.id === page.id)
        ? current.pages.map(candidate => (candidate.id === page.id ? page : candidate))
        : [...current.pages, page],
    }));
  }, []);

  const removePage = useCallback((id: string) => {
    updateConfig(current => ({ ...current, pages: current.pages.filter(page => page.id !== id) }));
  }, []);

  const openCell = useCallback(
    (at: MapCell, anchor: MenuRequest['anchor']) => {
      const page = pageAt(config, at);
      const isHomeCell = at.x === 0 && at.y === 0;
      const move = (dx: number, dy: number, name: string) => {
        const to = { x: at.x + dx, y: at.y + dy };
        return page !== undefined && !isHomeCell && pageAt(config, to) === undefined
          ? [{ label: `Move ${name}`, onPress: () => putPage({ ...page, at: to }) }]
          : [];
      };
      if (page === undefined) {
        setMenu({
          anchor,
          title: `Empty place ${at.x}, ${at.y}`,
          entries: [
            { label: 'Add app grid', onPress: () => putPage({ id: newId('grid'), at, kind: 'grid', items: [] }) },
            { label: 'Add app list', onPress: () => putPage({ id: newId('drawer'), at, kind: 'drawer' }) },
            {
              label: 'Add website…',
              onPress: () =>
                setEditing({
                  isNew: true,
                  site: {
                    id: newId('site'),
                    at,
                    kind: 'site',
                    label: '',
                    url: 'https://',
                    appHosts: [],
                    signInHosts: [...COMMON_SIGN_IN_HOSTS],
                    desktopMode: false,
                    hiddenElements: [],
                  },
                }),
            },
          ],
        });
        return;
      }
      setMenu({
        anchor,
        title: `${describe(page)} · ${at.x}, ${at.y}${reachablePages(config).has(page.id) ? '' : ' · not reachable by swiping: move it next to a page'}`,
        entries: [
          { label: 'Show this page', onPress: () => Florb.showPage(at.x, at.y) },
          ...(page.kind === 'site' ? [{ label: 'Edit website…', onPress: () => setEditing({ site: page, isNew: false }) }] : []),
          ...move(-1, 0, 'left'),
          ...move(1, 0, 'right'),
          ...move(0, 1, 'up'),
          ...move(0, -1, 'down'),
          ...(isHomeCell ? [] : [{ label: 'Remove page', onPress: () => removePage(page.id), danger: true }]),
        ],
      });
    },
    [config, putPage, removePage],
  );

  const apps = useMemo(() => (appsState.kind === 'ready' ? appsState.apps : []), [appsState]);
  const filteredApps = useMemo(() => {
    const needle = appFilter.trim().toLocaleLowerCase();
    return needle === '' ? apps : apps.filter(app => app.label.toLocaleLowerCase().includes(needle));
  }, [appFilter, apps]);

  if (editing !== null) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <SiteEditor
          site={editing.site}
          onCancel={() => setEditing(null)}
          onDelete={editing.isNew ? null : () => {
            removePage(editing.site.id);
            setEditing(null);
          }}
          onSave={site => {
            putPage(site);
            setEditing(null);
            Florb.showPage(site.at.x, site.at.y);
            if (addSiteUrl !== undefined && addSiteUrl !== '') {
              // Opened from the share sheet: go straight to the new page.
              BackHandler.exitApp();
            }
          }}
        />
      </View>
    );
  }

  const reachable = reachablePages(config);
  /** An empty cell next to a reachable page: a new page there can be reached by swiping. */
  const addable = (x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const next = pageAt(config, { x: x + dx, y: y + dy });
      return next !== undefined && reachable.has(next.id);
    });
  const xs = config.pages.map(page => page.at.x);
  const ys = config.pages.map(page => page.at.y);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1;
  const maxY = Math.max(...ys) + 1;

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>Florb Launcher</Text>

        <Section title="Home app">
          <Row
            label={isHome ? 'Florb is your Home app' : 'Florb is not your Home app'}
            detail={isHome ? 'Switch back to your old launcher in Android settings.' : 'Make it the Home app to use app shortcuts and the Home button.'}
          />
          {isHome ? (
            <Button label="Switch back to the original launcher" onPress={() => openHomeSettings().catch(() => undefined)} />
          ) : (
            <Button label="Make Florb my Home app" onPress={() => requestDefaultHome().then(() => isDefaultHome().then(setIsHome)).catch(() => undefined)} />
          )}
        </Section>

        <Section
          title="Pages"
          hint="The map of your pages. Home is the bordered cell. Swipe sideways along a row and up or down along a column. Tap a cell to add, edit, move or remove a page."
        >
          <ScrollView horizontal contentContainerStyle={styles.mapScroll}>
            <View>
              {Array.from({ length: maxY - minY + 1 }, (_, rowIndex) => {
                const y = maxY - rowIndex;
                return (
                  <View key={y} style={styles.mapRow}>
                    {Array.from({ length: maxX - minX + 1 }, (__, colIndex) => {
                      const x = minX + colIndex;
                      const page = pageAt(config, { x, y });
                      if (page === undefined && !addable(x, y)) {
                        // No swipe could reach a page here.
                        return <View key={x} style={styles.cell} />;
                      }
                      const lost = page !== undefined && !reachable.has(page.id);
                      return (
                        <Pressable
                          key={x}
                          style={[styles.cell, page ? styles.cellFull : styles.cellEmpty, x === 0 && y === 0 && styles.cellHome, lost && styles.cellLost]}
                          onPress={event => {
                            const { pageX, pageY } = event.nativeEvent;
                            openCell({ x, y }, { x: pageX - CELL / 2, y: pageY - CELL / 2, width: CELL, height: CELL });
                          }}
                        >
                          <Text style={[styles.cellText, !page && styles.cellPlus]} numberOfLines={2}>
                            {page ? describe(page) : '+'}
                          </Text>
                          {lost && <Text style={styles.lostText}>not reachable</Text>}
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </Section>

        <Section title="App grid">
          <Stepper label="Columns" value={settings.columns} min={LIMITS.columns[0]} max={LIMITS.columns[1]} onChange={columns => setGridSize(columns, settings.rows)} />
          <Stepper label="Rows" value={settings.rows} min={LIMITS.rows[0]} max={LIMITS.rows[1]} onChange={rows => setGridSize(settings.columns, rows)} />
          <Stepper label="Icon size" value={settings.iconSize} min={LIMITS.iconSize[0]} max={LIMITS.iconSize[1]} step={2} onChange={value => setSetting('iconSize', value)} />
          <Choice label="Icon shape" options={ICON_SHAPES} value={settings.iconShape} onChange={value => setSetting('iconShape', value)} />
          <Toggle label="App names under icons" value={settings.showLabels} onChange={value => setSetting('showLabels', value)} />
          <Toggle label="Dock" detail="A row of apps at the bottom of every app grid. Long-press an app and drag it there." value={settings.dockEnabled} onChange={value => setSetting('dockEnabled', value)} />
          <Toggle label="Page map dots" value={settings.pageIndicator} onChange={value => setSetting('pageIndicator', value)} />
          <Toggle label="Lock layout" detail="No moving, resizing or removing on the app grids." value={settings.lockLayout} onChange={value => setSetting('lockLayout', value)} />
        </Section>

        <Section title="Gestures">
          <Toggle
            label="Swipe down for notifications"
            detail="On a page with no page above it. On a website, the same pull refreshes the page."
            value={settings.swipeDownNotifications}
            onChange={value => setSetting('swipeDownNotifications', value)}
          />
          <Toggle
            label="Double-tap to lock"
            detail="Double-tap an empty area of an app grid. Needs the accessibility service “Florb Launcher double-tap to lock”."
            value={settings.doubleTapToLock}
            onChange={value => setSetting('doubleTapToLock', value)}
          />
          {settings.doubleTapToLock && <Button label="Open accessibility settings" onPress={() => Florb.openAccessibilitySettings()} />}
        </Section>

        <Section title="App list">
          <Stepper label="Columns" value={settings.drawerColumns} min={LIMITS.drawerColumns[0]} max={LIMITS.drawerColumns[1]} onChange={value => setSetting('drawerColumns', value)} />
        </Section>

        <IconSettings settings={settings} apps={apps} />

        <Section title="Apps" hint="Hide an app from the app list, or give it another name. Searching still finds hidden apps. Share app list sends the name and package name of every app, for example to make an icon pack.">
          <Button label="Share app list" onPress={() => Share.share({ message: JSON.stringify(appList(apps), null, 2) }).catch(() => undefined)} />
          <TextInput style={styles.filter} placeholder="Find an app" value={appFilter} onChangeText={setAppFilter} autoCorrect={false} />
          {filteredApps.slice(0, appFilter.trim() === '' ? 12 : 60).map(app => (
            <AppRow
              key={app.packageName}
              label={app.label}
              customLabel={settings.appLabels[app.packageName]}
              hidden={settings.hiddenApps.includes(app.packageName)}
              onHidden={hidden =>
                setSetting(
                  'hiddenApps',
                  hidden ? [...settings.hiddenApps, app.packageName] : settings.hiddenApps.filter(name => name !== app.packageName),
                )
              }
              onRename={name => {
                const labels = { ...settings.appLabels };
                if (name.trim() === '' || name.trim() === app.label) {
                  delete labels[app.packageName];
                } else {
                  labels[app.packageName] = name.trim();
                }
                setSetting('appLabels', labels);
              }}
            />
          ))}
          {appFilter.trim() === '' && apps.length > 12 && <Row label={`Type to find the other ${apps.length - 12} apps`} />}
        </Section>

        <RemoteSection />

        <Section title="Backup" hint="The backup is your whole layout as text: pages, grids, folders and settings.">
          <Button label="Share backup" onPress={() => Share.share({ message: JSON.stringify(config, null, 2) }).catch(() => undefined)} />
          <TextInput
            style={styles.importBox}
            multiline
            placeholder="Paste a backup here"
            value={importText}
            onChangeText={setImportText}
            autoCorrect={false}
            autoCapitalize="none"
          />
          <Button
            label="Restore this backup"
            onPress={() => {
              try {
                saveConfig(parseConfig(importText));
                setImportText('');
                setMessage('Backup restored.');
              } catch (error) {
                if (error instanceof InvalidConfigError) {
                  setMessage(`Not restored: ${error.message}`);
                  return;
                }
                throw error;
              }
            }}
          />
          <Button
            label="Reset to the starting layout"
            danger
            onPress={() => {
              if (apps.length > 0) {
                saveConfig(seedConfig(apps));
                setMessage('Layout reset.');
              }
            }}
          />
        </Section>
        {message !== null && (
          <Pressable onPress={() => setMessage(null)}>
            <Text style={styles.message}>{message}</Text>
          </Pressable>
        )}
      </ScrollView>
      {/* A solid strip under the status bar, so the clock never sits on top of scrolled text. */}
      <View style={[styles.statusStrip, { height: insets.top }]} />
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
    </View>
  );
}

function describe(page: PageSpec): string {
  switch (page.kind) {
    case 'grid':
      return page.at.x === 0 && page.at.y === 0 ? 'Home' : 'Apps';
    case 'drawer':
      return 'App list';
    case 'site':
      return page.label;
  }
}

function AppRow({
  label,
  customLabel,
  hidden,
  onHidden,
  onRename,
}: {
  label: string;
  customLabel: string | undefined;
  hidden: boolean;
  onHidden: (hidden: boolean) => void;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState(customLabel ?? '');
  return (
    <View style={styles.appRow}>
      <View style={styles.appText}>
        <TextInput
          style={styles.appName}
          value={draft}
          placeholder={label}
          onChangeText={setDraft}
          onEndEditing={() => onRename(draft)}
        />
        <Text style={styles.appOriginal}>{label}</Text>
      </View>
      <Pressable style={[styles.hideButton, hidden && styles.hideOn]} onPress={() => onHidden(!hidden)}>
        <Text style={[styles.hideText, hidden && styles.hideTextOn]}>{hidden ? 'Hidden' : 'Shown'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  statusStrip: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: palette.background },
  heading: { fontSize: 30, fontWeight: '800', color: palette.text, paddingHorizontal: 20 },
  mapScroll: { padding: 14 },
  mapRow: { flexDirection: 'row' },
  cell: { width: CELL, height: CELL, margin: 3, borderRadius: 12, alignItems: 'center', justifyContent: 'center', padding: 4 },
  cellFull: { backgroundColor: '#dfe6fb' },
  cellEmpty: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#c9c9d1' },
  cellLost: { backgroundColor: '#fde3e1', borderWidth: 1, borderColor: palette.danger },
  lostText: { fontSize: 9, color: palette.danger },
  cellHome: { borderWidth: 2, borderColor: palette.accent },
  cellText: { fontSize: 11, color: palette.text, textAlign: 'center' },
  cellPlus: { fontSize: 20, color: '#b0b0b8' },
  filter: { marginHorizontal: 16, marginVertical: 10, backgroundColor: '#efeff3', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  appRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  appText: { flex: 1 },
  appName: { fontSize: 16, color: palette.text, paddingVertical: 2 },
  appOriginal: { fontSize: 12, color: palette.muted },
  hideButton: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: '#efeff3' },
  hideOn: { backgroundColor: '#3a3a3c' },
  hideText: { fontSize: 13, color: palette.text },
  hideTextOn: { color: '#fff' },
  importBox: { minHeight: 80, marginHorizontal: 16, marginTop: 10, backgroundColor: '#efeff3', borderRadius: 10, padding: 10, fontSize: 13, textAlignVertical: 'top' },
  message: { textAlign: 'center', color: palette.accent, marginTop: 16, fontSize: 15 },
});
