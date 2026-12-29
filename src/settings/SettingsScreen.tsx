import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  BackHandler,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type HostInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import {
  COMMON_SIGN_IN_HOSTS,
  InvalidConfigError,
  PAGE_DOTS_HOLD_MS,
  isHomePane,
  launcherPane,
  launcherPaneKind,
  mapPanes,
  movePane,
  newAndroidWidgetPane,
  newWidgetPane,
  newId,
  paneAt,
  reachablePanes,
  parseConfig,
  type Config,
  type MapCell,
  type PaneSpec,
  type Settings,
} from '../config';
import { isDefaultHome, openHomeSettings, requestDefaultHome } from '../launcher';
import { withPortalOnHome } from '../portals';
import { seedConfig } from '../seed';
import { updateConfig, useApps, writeConfig } from '../store';
import { Menu, type MenuRequest } from '../ui/Menu';
import { Button, HIT_SLOP, Row, Section, Stepper, Toggle, palette } from './controls';
import { PaneEditor } from './PaneEditor';
import { EXAMPLE_WIDGET } from '../../web/launcher/src/widget';
import { RemoteSection } from './RemoteSection';
import { BundleSection } from './BundleSection';
import { IconSettings } from './IconSettings';
import { shareableApps } from '../apps';
import { appList } from '../iconPack';

type Editing = { pane: PaneSpec; isNew: boolean } | null;

const CELL = 58;
/** A cell and its margins: the map draws cells of `CELL` with a margin of 3 on each side. */
const PITCH = CELL + 2 * 3;

/** Where a lifted pane can go (README R84): a map cell, or off the map. */
type DropTarget = MapCell | null;
type Box = { x: number; y: number; width: number; height: number };

const inBox = (box: Box | null, x: number, y: number) => box !== null && x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

/** The launcher settings. Every change saves at once, and the launcher panes follow it live. */
export function SettingsScreen({ config }: { config: Config }) {
  const insets = useSafeAreaInsets();
  const appsState = useApps();
  const [editing, setEditing] = useState<Editing>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [isHome, setIsHome] = useState<boolean | null>(null);
  const [importText, setImportText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [appFilter, setAppFilter] = useState('');
  /** The pane that a long press or "Move…" lifted (README R84). A tap on a cell or on Off the map drops it there. */
  const [lifted, setLifted] = useState<string | null>(null);
  /**
   * The finger of the long press: 'held' while it is down, 'moving' when it drags the pane. The page does not scroll
   * until the finger is up.
   */
  const [dragState, setDragState] = useState<'none' | 'held' | 'moving'>('none');
  /** The target under the finger: a cell, 'off' for Off the map, or null for none. */
  const [hover, setHover] = useState<MapCell | 'off' | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  /**
   * The drag of the finger that lifted `paneId`, for the touch handlers: they run before React draws again. `moving`: the
   * area took the touch from the cell. React Native grants the area before it ends the press of the cell.
   */
  const drag = useRef({ paneId: null as string | null, moving: false, map: null as Box | null, offMap: null as Box | null, area: null as Box | null });
  const mapRef = useRef<HostInstance>(null);
  const offMapRef = useRef<HostInstance>(null);
  const areaRef = useRef<HostInstance>(null);
  const ghost = useRef(new Animated.ValueXY()).current;
  const { settings } = config;

  useEffect(() => {
    isDefaultHome().then(setIsHome).catch(() => setIsHome(null));
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (editing !== null || menu !== null || lifted !== null) {
        setEditing(null);
        setMenu(null);
        setLifted(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [editing, menu, lifted]);

  const setSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    updateConfig(current => ({ ...current, settings: { ...current.settings, [key]: value } }));
  }, []);

  const putPane = useCallback((pane: PaneSpec) => {
    updateConfig(current => ({
      ...current,
      panes: current.panes.some(candidate => candidate.id === pane.id)
        ? current.panes.map(candidate => (candidate.id === pane.id ? pane : candidate))
        : [...current.panes, pane],
    }));
  }, []);

  const removePane = useCallback((id: string) => {
    updateConfig(current => ({ ...current, panes: current.panes.filter(pane => pane.id !== id) }));
  }, []);

  /** Drops the lifted pane: a move, a swap, or off the map, with the rules of `movePane`. */
  const drop = useCallback(
    (paneId: string, to: DropTarget) => {
      setLifted(null);
      setHover(null);
      const next = movePane(config, paneId, to);
      if (next === null) {
        const pane = config.panes.find(candidate => candidate.id === paneId);
        const home = pane !== undefined && isHomePane(pane) && (to === null || to.x !== 0 || to.y !== 0);
        setMapNotice(home ? HOME_MOVES_BY_SWAP : null);
        return;
      }
      updateConfig(current => movePane(current, paneId, to) ?? current);
      // A move can leave a pane where no swipe reaches it. It is allowed; the map shows it in red.
      const reachable = reachablePanes(next);
      const lost = next.panes.filter(pane => pane.at !== null && !reachable.has(pane.id));
      setMapNotice(lost.length === 0 ? null : `Not reachable by swiping: ${lost.map(describe).join(', ')}. Move it next to a pane.`);
    },
    [config],
  );

  /** The drop target at a point of the page, measured when the pane lifted. */
  const targetAt = (pageX: number, pageY: number, minX: number, maxY: number, columns: number, rows: number): MapCell | 'off' | null => {
    const { map, offMap: zone } = drag.current;
    if (inBox(zone, pageX, pageY)) {
      return 'off';
    }
    if (map === null || !inBox(map, pageX, pageY)) {
      return null;
    }
    const column = Math.floor((pageX - map.x) / PITCH);
    const row = Math.floor((pageY - map.y) / PITCH);
    return column < columns && row < rows ? { x: minX + column, y: maxY - row } : null;
  };

  const measure = (ref: React.RefObject<HostInstance | null>, key: 'map' | 'offMap' | 'area') =>
    ref.current?.measure((_x, _y, width, height, pageX, pageY) => {
      drag.current[key] = { x: pageX, y: pageY, width, height };
    });

  /** A long press on a pane lifts it; the same finger can drag it, or lift and tap the target. */
  const lift = (paneId: string) => {
    setMenu(null);
    setMapNotice(null);
    setHover(null);
    setLifted(paneId);
    setDragState('held');
    drag.current = { paneId, moving: false, map: null, offMap: null, area: null };
    measure(mapRef, 'map');
    measure(offMapRef, 'offMap');
    measure(areaRef, 'area');
  };

  /** The finger of a long press is up without a drag: the pane stays lifted for a tap on the target. */
  const holdEnded = () => {
    if (drag.current.paneId !== null && !drag.current.moving) {
      drag.current.paneId = null;
      setDragState('none');
    }
  };

  /** A portal of the pane on Home (README R68). */
  const putOnHome = useCallback((id: string) => {
    updateConfig(current => {
      const result = withPortalOnHome(current, id);
      if (result.kind === 'problem') {
        Alert.alert('Put on Home as a portal', result.message);
        return current;
      }
      return result.config;
    });
  }, []);

  /** The new panes that a menu offers, at `at` or off the map (README R56). */
  const addEntries = useCallback(
    (at: MapCell | null) => [
      { label: 'App grid', onPress: () => putPane(launcherPane('grid', at, newId('grid'))) },
      { label: 'App list', onPress: () => putPane(launcherPane('drawer', at, newId('drawer'))) },
      { label: 'Search', onPress: () => putPane(launcherPane('search', at, newId('search'))) },
      { label: 'Canvas', onPress: () => putPane(launcherPane('canvas', at, newId('canvas'))) },
      { label: 'Widget…', onPress: () => setEditing({ isNew: true, pane: newWidgetPane(EXAMPLE_WIDGET, at, newId('widget')) }) },
      { label: 'Android widgets', onPress: () => putPane(newAndroidWidgetPane(at, newId('appwidgets'))) },
      {
        label: 'Website…',
        onPress: () =>
          setEditing({
            isNew: true,
            pane: {
              id: newId('site'),
              at,
              label: '',
              url: 'https://',
              appHosts: [],
              signInHosts: [...COMMON_SIGN_IN_HOSTS],
              desktopMode: false,
              hiddenElements: [],
              launcher: false,
            },
          }),
      },
    ],
    [putPane],
  );

  const openCell = useCallback(
    (at: MapCell, anchor: MenuRequest['anchor']) => {
      const pane = paneAt(config, at);
      const isHomeCell = at.x === 0 && at.y === 0;
      if (pane === undefined) {
        setMenu({
          anchor,
          title: `Add pane at ${at.x}, ${at.y}`,
          entries: [
            ...addEntries(at),
            ...config.panes
              .filter(candidate => candidate.at === null)
              .map(candidate => ({ label: `Put here: ${describe(candidate)}`, onPress: () => putPane({ ...candidate, at }) })),
          ],
        });
        return;
      }
      setMenu({
        anchor,
        title: `${describe(pane)} · ${at.x}, ${at.y}${reachablePanes(config).has(pane.id) ? '' : ' · not reachable by swiping: move it next to a pane'}`,
        entries: [
          { label: 'Show this pane', onPress: () => Florb.showPage(at.x, at.y) },
          { label: launcherPaneKind(pane) === null ? 'Edit pane…' : 'CSS and script…', onPress: () => setEditing({ pane, isNew: false }) },
          { label: isHomeCell ? 'Swap with another pane…' : 'Move…', onPress: () => {
            setMapNotice(null);
            setLifted(pane.id);
          } },
          ...(isHomeCell
            ? []
            : [
                { label: 'Put on Home as a portal', onPress: () => putOnHome(pane.id) },
                { label: 'Take off the map', onPress: () => putPane({ ...pane, at: null }) },
                { label: 'Remove pane', onPress: () => removePane(pane.id), danger: true },
              ]),
        ],
      });
    },
    [addEntries, config, putPane, putOnHome, removePane],
  );

  /** The menu of an off-map pane: edit or remove it. A tap on an empty map cell puts it on the map. */
  const openOffMap = useCallback(
    (pane: PaneSpec, anchor: MenuRequest['anchor']) => {
      setMenu({
        anchor,
        title: `${describe(pane)} · off the map`,
        entries: [
          { label: launcherPaneKind(pane) === null ? 'Edit pane…' : 'CSS and script…', onPress: () => setEditing({ pane, isNew: false }) },
          { label: 'Put on the map…', onPress: () => {
            setMapNotice(null);
            setLifted(pane.id);
          } },
          { label: 'Put on Home as a portal', onPress: () => putOnHome(pane.id) },
          { label: 'Remove pane', onPress: () => removePane(pane.id), danger: true },
        ],
      });
    },
    [putOnHome, removePane],
  );

  const apps = useMemo(() => (appsState.kind === 'ready' ? appsState.apps : []), [appsState]);
  const filteredApps = useMemo(() => {
    const needle = appFilter.trim().toLocaleLowerCase();
    return needle === '' ? apps : apps.filter(app => app.label.toLocaleLowerCase().includes(needle));
  }, [appFilter, apps]);

  if (editing !== null) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <PaneEditor
          pane={editing.pane}
          onCancel={() => setEditing(null)}
          onDelete={editing.isNew ? null : () => {
            removePane(editing.pane.id);
            setEditing(null);
          }}
          onSave={pane => {
            putPane(pane);
            setEditing(null);
            if (pane.at !== null) {
              Florb.showPage(pane.at.x, pane.at.y);
            }
          }}
        />
      </View>
    );
  }

  const reachable = reachablePanes(config);
  /** An empty cell next to a reachable pane: a new pane there can be reached by swiping. */
  const addable = (x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const next = paneAt(config, { x: x + dx, y: y + dy });
      return next !== undefined && reachable.has(next.id);
    });
  const onMap = mapPanes(config);
  const xs = onMap.map(pane => pane.at.x);
  const ys = onMap.map(pane => pane.at.y);
  const offMap = config.panes.filter(pane => pane.at === null);
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1;
  const maxY = Math.max(...ys) + 1;
  const columns = maxX - minX + 1;
  const rows = maxY - minY + 1;
  const liftedPane = lifted === null ? undefined : config.panes.find(pane => pane.id === lifted);
  /** The layout after a drop on the target under the finger, or null when that drop changes nothing. */
  const preview = liftedPane === undefined || hover === null ? null : movePane(config, liftedPane.id, hover === 'off' ? null : hover);

  return (
    <View style={styles.root}>
      <ScrollView
        scrollEnabled={dragState === 'none'}
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
      >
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

        <View
          ref={areaRef}
          onMoveShouldSetResponderCapture={() => drag.current.paneId !== null}
          collapsable={false}
          onResponderGrant={() => {
            drag.current.moving = true;
            setDragState('moving');
          }}
          onResponderTerminationRequest={() => false}
          onResponderMove={event => {
            const { pageX, pageY } = event.nativeEvent;
            const area = drag.current.area;
            if (area !== null) {
              ghost.setValue({ x: pageX - area.x - CELL / 2, y: pageY - area.y - CELL / 2 });
            }
            const target = targetAt(pageX, pageY, minX, maxY, columns, rows);
            setHover(current => (sameTarget(current, target) ? current : target));
          }}
          onResponderRelease={event => {
            const paneId = drag.current.paneId;
            const target = targetAt(event.nativeEvent.pageX, event.nativeEvent.pageY, minX, maxY, columns, rows);
            drag.current = { ...drag.current, paneId: null, moving: false };
            setDragState('none');
            setHover(null);
            if (paneId === null || target === null) {
              setLifted(null);
            } else {
              drop(paneId, target === 'off' ? null : target);
            }
          }}
          onResponderTerminate={() => {
            drag.current = { ...drag.current, paneId: null, moving: false };
            setDragState('none');
            setHover(null);
            setLifted(null);
          }}
        >
          <Section
            title="Panes"
            hint="The map of your panes. Home is the bordered cell. Swipe sideways along a row and up or down along a column. Tap a cell to add, edit or remove a pane. Long-press a pane and drag it to move it: onto an empty cell, onto another pane to swap the two, or onto Off the map."
          >
            <ScrollView horizontal scrollEnabled={dragState === 'none'} contentContainerStyle={styles.mapScroll}>
              <View ref={mapRef} collapsable={false}>
                {Array.from({ length: rows }, (_, rowIndex) => {
                  const y = maxY - rowIndex;
                  return (
                    <View key={y} style={styles.mapRow}>
                      {Array.from({ length: columns }, (__, colIndex) => {
                        const x = minX + colIndex;
                        const pane = paneAt(config, { x, y });
                        if (pane === undefined && !addable(x, y) && liftedPane === undefined) {
                          // No swipe could reach a pane here. A lifted pane can still go here, with a warning.
                          return <View key={x} style={styles.cell} />;
                        }
                        const lost = pane !== undefined && !reachable.has(pane.id);
                        const isLifted = pane !== undefined && pane.id === lifted;
                        const isTarget = hover !== null && hover !== 'off' && hover.x === x && hover.y === y && preview !== null;
                        return (
                          <Pressable
                            key={x}
                            style={[
                              styles.cell,
                              pane ? styles.cellFull : styles.cellEmpty,
                              x === 0 && y === 0 && styles.cellHome,
                              lost && styles.cellLost,
                              isLifted && styles.cellLifted,
                              isTarget && styles.cellTarget,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={pane === undefined ? `Add a pane at ${x}, ${y}` : `${describe(pane)} at ${x}, ${y}`}
                            delayLongPress={350}
                            onLongPress={pane === undefined ? undefined : () => lift(pane.id)}
                            onPressOut={holdEnded}
                            onPress={event => {
                              if (liftedPane !== undefined) {
                                if (isLifted) {
                                  setLifted(null);
                                } else {
                                  drop(liftedPane.id, { x, y });
                                }
                                return;
                              }
                              const { pageX, pageY } = event.nativeEvent;
                              openCell({ x, y }, { x: pageX - CELL / 2, y: pageY - CELL / 2, width: CELL, height: CELL });
                            }}
                          >
                            <Text style={[styles.cellText, !pane && styles.cellPlus]} numberOfLines={2}>
                              {pane ? describe(pane) : '+'}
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
            {liftedPane !== undefined && liftedPane.at !== null && !isHomePane(liftedPane) && (
              <Pressable
                ref={offMapRef}
                collapsable={false}
                onLayout={() => measure(offMapRef, 'offMap')}
                style={[styles.offMapRow, styles.offMapZone, hover === 'off' && styles.cellTarget]}
                onPress={() => drop(liftedPane.id, null)}
              >
                <Text style={[styles.cellText, styles.offMapAdd]}>Off the map</Text>
              </Pressable>
            )}
            {liftedPane !== undefined ? (
              <Pressable onPress={() => setLifted(null)}>
                <Text style={styles.mapHint}>{liftHint(liftedPane, hover, preview, config, dragState !== 'none')} Tap here to cancel.</Text>
              </Pressable>
            ) : (
              mapNotice !== null && (
                <Pressable onPress={() => setMapNotice(null)}>
                  <Text style={[styles.mapHint, styles.mapWarning]}>{mapNotice}</Text>
                </Pressable>
              )
            )}
            <Button label="Add a site…" onPress={() => Florb.openAddSite('')} />
          </Section>

          <Section
            title="Off-map panes"
            hint="Panes without a place on the map. They open only from a gesture, for example as a mini pane. Tap one to edit it. To put one on the map, long-press it and drag it to a cell, or tap an empty cell above."
          >
            {offMap.map(pane => (
              <Pressable
                key={pane.id}
                style={[styles.offMapRow, pane.id === lifted && styles.cellLifted]}
                delayLongPress={350}
                onLongPress={() => lift(pane.id)}
                onPressOut={holdEnded}
                onPress={event => {
                  if (liftedPane !== undefined) {
                    setLifted(null);
                    return;
                  }
                  const { pageX, pageY } = event.nativeEvent;
                  openOffMap(pane, { x: pageX - CELL / 2, y: pageY - CELL / 2, width: CELL, height: CELL });
                }}
              >
                <Text style={styles.cellText}>{describe(pane)}</Text>
              </Pressable>
            ))}
            <Pressable
              style={styles.offMapRow}
              onPress={event => {
                const { pageX, pageY } = event.nativeEvent;
                setMenu({ anchor: { x: pageX - CELL / 2, y: pageY - CELL / 2, width: CELL, height: CELL }, title: 'Add an off-map pane', entries: addEntries(null) });
              }}
            >
              <Text style={[styles.cellText, styles.offMapAdd]}>+ Add an off-map pane</Text>
            </Pressable>
          </Section>
          {dragState === 'moving' && liftedPane !== undefined && (
            <Animated.View pointerEvents="none" style={[styles.cell, styles.cellFull, styles.ghost, { transform: ghost.getTranslateTransform() }]}>
              <Text style={styles.cellText} numberOfLines={2}>
                {describe(liftedPane)}
              </Text>
            </Animated.View>
          )}
        </View>

        <Section title="Page dots">
          <Toggle
            label="Show page dots"
            detail="A small map of the panes at the bottom of every pane. Tap a dot to go there. Hold the dots to grow them into a map, slide to a pane and lift."
            value={settings.pageDots.shown}
            onChange={shown => setSetting('pageDots', { ...settings.pageDots, shown })}
          />
          <Stepper
            label="Hold before the map grows (ms)"
            value={settings.pageDots.holdMs}
            min={PAGE_DOTS_HOLD_MS[0]}
            max={PAGE_DOTS_HOLD_MS[1]}
            step={100}
            onChange={holdMs => setSetting('pageDots', { ...settings.pageDots, holdMs })}
          />
        </Section>

        <Section title="Search" hint="Sources and their order, what contacts show, the web search engine, recent results, the apps for calls, messages, email and maps, hidden apps, and swipe actions.">
          <Button label="Search settings" onPress={() => Florb.openSearchSettings()} />
        </Section>

        <Section title="Gestures">
          <Row
            label="Gestures and actions"
            detail="Long-press an empty area of an app grid, then Gestures: taps, swipes where no pane is, and Home. Long-press an app or a folder, then Gestures, for its own taps and swipes. On a website pane, a pull down refreshes the page."
          />
          <Row label="App grid and app list settings" detail="Long-press an empty area of an app grid or the app list, then pick Grid settings." />
          <Row
            label="Florb actions for other apps"
            detail="Gesture apps like FNG and other launchers can open search, a pane, a mini pane, a folder and more: with a florb:// link, a “Florb: …” activity, or a Florb shortcut."
          />
          <Button label="Florb actions…" onPress={() => Florb.openFlorbActions()} />
        </Section>

        <IconSettings settings={settings} apps={apps} />

        <Section title="Apps" hint="Hide an app from the app list, or give it another name. Searching still finds hidden apps. Share app list sends the name and package name of every app, for example to make an icon pack.">
          <Button label="Share app list" onPress={() => Share.share({ message: JSON.stringify(appList(shareableApps(apps)), null, 2) }).catch(() => undefined)} />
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

        <BundleSection address={settings.launcherBundle} />

        <Section title="Backup" hint="The backup is your whole layout as text: panes, grids, folders and settings.">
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
                const backup = parseConfig(importText);
                writeConfig(() => backup).then(stored => {
                  if (stored) {
                    setImportText('');
                    setMessage('Backup restored.');
                  }
                });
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
                const seed = seedConfig(apps);
                writeConfig(() => seed).then(stored => stored && setMessage('Layout reset.'));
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

const HOME_MOVES_BY_SWAP = 'Home (0, 0) always needs a pane. Drop Home on another pane to swap the two.';

function sameTarget(a: MapCell | 'off' | null, b: MapCell | 'off' | null): boolean {
  return a === b || (a !== null && b !== null && a !== 'off' && b !== 'off' && a.x === b.x && a.y === b.y);
}

/** What a drop of the lifted pane on the target under the finger does, from `movePane` (README R84). */
function liftHint(pane: PaneSpec, hover: MapCell | 'off' | null, preview: Config | null, config: Config, dragging: boolean): string {
  if (hover === null) {
    const how = dragging ? 'Drop' : 'Tap';
    return pane.at === null
      ? `${how} on an empty cell to put ${describe(pane)} there, or on a pane to swap.`
      : `${how} on an empty cell to move ${describe(pane)}, on a pane to swap${isHomePane(pane) ? '' : ', or on Off the map'}.`;
  }
  if (preview === null) {
    return isHomePane(pane) ? HOME_MOVES_BY_SWAP : 'That is where it is.';
  }
  if (hover === 'off') {
    return `Take ${describe(pane)} off the map.`;
  }
  const other = paneAt(config, hover);
  return other === undefined ? `Move ${describe(pane)} to ${hover.x}, ${hover.y}.` : `Swap ${describe(pane)} with ${describe(other)}.`;
}

function describe(pane: PaneSpec): string {
  switch (launcherPaneKind(pane)) {
    case 'grid':
      return isHomePane(pane) ? 'Home' : 'Apps';
    case 'drawer':
      return 'App list';
    case 'search':
      return 'Search';
    case 'canvas':
    case null:
      return pane.label;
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
      <Pressable
        style={({ pressed }) => [styles.hideButton, pressed && styles.hidePressed, hidden && styles.hideOn]}
        onPress={() => onHidden(!hidden)}
        hitSlop={HIT_SLOP}
        accessibilityRole="switch"
        accessibilityLabel={`Show ${label} in the app list`}
        accessibilityState={{ checked: !hidden }}
      >
        <Text style={[styles.hideText, hidden && styles.hideTextOn]}>{hidden ? 'Hidden' : 'Shown'}</Text>
      </Pressable>
    </View>
  );
}

/** The fill of a pane on the map and in the list of off-map panes. */
const PANE_FILL = '#dfe6fb';

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  statusStrip: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: palette.background },
  heading: { fontSize: 30, fontWeight: '800', color: palette.text, paddingHorizontal: 20 },
  mapScroll: { padding: 14 },
  mapRow: { flexDirection: 'row' },
  cell: { width: CELL, height: CELL, margin: 3, borderRadius: 12, alignItems: 'center', justifyContent: 'center', padding: 4 },
  cellFull: { backgroundColor: PANE_FILL },
  cellEmpty: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#c9c9d1' },
  cellLost: { backgroundColor: '#fde3e1', borderWidth: 1, borderColor: palette.danger },
  lostText: { fontSize: 9, color: palette.danger },
  cellHome: { borderWidth: 2, borderColor: palette.accent },
  cellLifted: { opacity: 0.4, borderWidth: 2, borderStyle: 'dashed', borderColor: palette.accent },
  cellTarget: { borderWidth: 2, borderStyle: 'solid', borderColor: palette.accent, backgroundColor: '#c9d6fb' },
  ghost: { position: 'absolute', top: 0, left: 0, margin: 0, borderWidth: 2, borderColor: palette.accent, elevation: 8, opacity: 0.95 },
  mapHint: { marginHorizontal: 16, marginBottom: 8, fontSize: 13, color: palette.accent },
  mapWarning: { color: palette.danger },
  offMapZone: { borderWidth: 1, borderStyle: 'dashed', borderColor: palette.accent, backgroundColor: 'transparent', alignItems: 'center' },
  cellText: { fontSize: 11, color: palette.text, textAlign: 'center' },
  cellPlus: { fontSize: 20, color: palette.faint },
  offMapRow: { marginHorizontal: 16, marginVertical: 4, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, backgroundColor: PANE_FILL },
  offMapAdd: { color: palette.accent },
  filter: { marginHorizontal: 16, marginVertical: 10, backgroundColor: palette.field, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  appRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  appText: { flex: 1 },
  appName: { fontSize: 16, color: palette.text, paddingVertical: 2 },
  appOriginal: { fontSize: 12, color: palette.muted },
  hideButton: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: palette.field },
  hidePressed: { backgroundColor: palette.pressed },
  hideOn: { backgroundColor: palette.text },
  hideText: { fontSize: 13, color: palette.text },
  hideTextOn: { color: palette.onAccent },
  importBox: { minHeight: 80, marginHorizontal: 16, marginTop: 10, backgroundColor: palette.field, borderRadius: 10, padding: 10, fontSize: 13, textAlignVertical: 'top' },
  message: { textAlign: 'center', color: palette.accent, marginTop: 16, fontSize: 15 },
});
