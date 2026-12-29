import React, { useRef, useState } from 'react';
import { Alert, Animated, BackHandler, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent, type HostInstance } from 'react-native';
import Florb from '../../specs/NativeFlorb';
import { EXAMPLE_WIDGET } from '../../web/launcher/src/widget';
import { blankSitePane, isHomePane, launcherPane, launcherPaneKind, mapPanes, movePane, neighbours, newAndroidWidgetPane, newId, newWidgetPane, paneAt, reachablePanes, type Config, type MapCell, type PaneSpec } from '../config';
import { putPane } from '../panes';
import { withPortalOnHome } from '../portals';
import { updateConfig } from '../store';
import { touchPoint, type MenuEntry, type MenuRequest } from '../ui/Menu';
import { Button, Section, palette, useBack } from './controls';

const CELL = 58;
/** A cell and its margins: the map draws cells of `CELL` with a margin of 3 on each side. */
const PITCH = CELL + 2 * 3;
const LONG_PRESS_MS = 350;
/** The cells do not grow with the text, so their text grows only a little. The menu of a cell has the full name. */
const CELL_FONT_SCALE = 1.3;
const HOME_MOVES_BY_SWAP = 'Home (0, 0) always needs a pane. Drop Home on another pane to swap the two.';

/** Where a lifted pane can go (README R84): a map cell, or off the map. */
type Target = MapCell | 'off';
type Box = { x: number; y: number; width: number; height: number };

const inBox = (box: Box | null, x: number, y: number) => box !== null && x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
const sameTarget = (a: Target | null, b: Target | null) => a === b || (a !== null && b !== null && a !== 'off' && b !== 'off' && a.x === b.x && a.y === b.y);
const cellOf = (target: Target): MapCell | null => (target === 'off' ? null : target);

/** Shows the pane and closes the settings, which cover the launcher. */
function showPane({ x, y }: MapCell): void {
  Florb.showPage(x, y);
  BackHandler.exitApp();
}

export function describe(pane: PaneSpec): string {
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

/** What a drop of the lifted pane on the target under the finger does, from `movePane` (README R84). */
function liftHint(config: Config, pane: PaneSpec, hover: Target | null, dragging: boolean): string {
  if (hover === null) {
    const how = dragging ? 'Drop' : 'Tap';
    return pane.at === null
      ? `${how} on an empty cell to put ${describe(pane)} there, or on a pane to swap.`
      : `${how} on an empty cell to move ${describe(pane)}, on a pane to swap${isHomePane(pane) ? '' : ', or on Off the map'}.`;
  }
  if (movePane(config, pane.id, cellOf(hover)) === null) {
    return isHomePane(pane) ? HOME_MOVES_BY_SWAP : 'That is where it is.';
  }
  if (hover === 'off') {
    return `Take ${describe(pane)} off the map.`;
  }
  const other = paneAt(config, hover);
  return other === undefined ? `Move ${describe(pane)} to ${hover.x}, ${hover.y}.` : `Swap ${describe(pane)} with ${describe(other)}.`;
}

/** Settings > Panes and Off-map panes: the page map with its menus and drags (README R56, R84). */
export function PanesSection({
  config,
  onMenu,
  onEdit,
  onRemove,
  onHold,
}: {
  config: Config;
  onMenu: (menu: MenuRequest) => void;
  onEdit: (pane: PaneSpec, isNew: boolean) => void;
  onRemove: (pane: PaneSpec) => void;
  /** True while a finger holds a pane: the page must not scroll. */
  onHold: (held: boolean) => void;
}) {
  /** The pane that a long press or "Move…" lifted (README R84). A tap on a cell or on Off the map drops it there. */
  const [liftedId, setLiftedId] = useState<string | null>(null);
  /** The finger of the long press: 'held' while it is down, 'moving' when it drags the pane. */
  const [dragState, setDragState] = useState<'none' | 'held' | 'moving'>('none');
  const [hover, setHover] = useState<Target | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * The drag of the finger that lifted `paneId`, for the touch handlers: they run before React draws again. `moving`: the
   * area took the touch from the cell. React Native grants the area before it ends the press of the cell.
   */
  const drag = useRef({ paneId: null as string | null, moving: false, map: null as Box | null, offMap: null as Box | null, area: null as Box | null });
  const mapRef = useRef<HostInstance>(null);
  const offMapRef = useRef<HostInstance>(null);
  const areaRef = useRef<HostInstance>(null);
  const ghost = useRef(new Animated.ValueXY()).current;
  useBack(liftedId === null ? null : () => setLiftedId(null));

  const reachable = reachablePanes(config);
  const offMap = config.panes.filter(pane => pane.at === null);
  const cells = mapPanes(config).map(pane => pane.at);
  const minX = Math.min(...cells.map(cell => cell.x)) - 1;
  const maxX = Math.max(...cells.map(cell => cell.x)) + 1;
  const minY = Math.min(...cells.map(cell => cell.y)) - 1;
  const maxY = Math.max(...cells.map(cell => cell.y)) + 1;
  const columns = Array.from({ length: maxX - minX + 1 }, (_, index) => minX + index);
  const rows = Array.from({ length: maxY - minY + 1 }, (_, index) => maxY - index);
  const lifted = config.panes.find(pane => pane.id === liftedId);

  const put = (pane: PaneSpec) => updateConfig(current => putPane(current, pane));

  /** Drops the lifted pane: a move, a swap, or off the map, with the rules of `movePane`. */
  const drop = (pane: PaneSpec, target: Target) => {
    setLiftedId(null);
    const next = movePane(config, pane.id, cellOf(target));
    if (next === null) {
      setNotice(isHomePane(pane) && !sameTarget(pane.at, target) ? HOME_MOVES_BY_SWAP : null);
      return;
    }
    updateConfig(current => movePane(current, pane.id, cellOf(target)) ?? current);
    // A move can leave a pane where no swipe reaches it. It is allowed; the map shows it in red.
    const after = reachablePanes(next);
    const lost = mapPanes(next).filter(each => !after.has(each.id));
    setNotice(lost.length === 0 ? null : `Not reachable by swiping: ${lost.map(describe).join(', ')}. Move it next to a pane.`);
  };

  /** The drop target at a point of the page, measured when the pane lifted. */
  const targetAt = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent): Target | null => {
    const { map, offMap: zone } = drag.current;
    if (inBox(zone, pageX, pageY)) {
      return 'off';
    }
    if (map === null || !inBox(map, pageX, pageY)) {
      return null;
    }
    const x = columns[Math.floor((pageX - map.x) / PITCH)];
    const y = rows[Math.floor((pageY - map.y) / PITCH)];
    return x === undefined || y === undefined ? null : { x, y };
  };

  const measure = (ref: React.RefObject<HostInstance | null>, key: 'map' | 'offMap' | 'area') =>
    ref.current?.measure((_x, _y, width, height, x, y) => {
      drag.current[key] = { x, y, width, height };
    });

  /** "Move…" of a menu: the next tap says where. */
  const liftForTap = (pane: PaneSpec) => {
    setNotice(null);
    setLiftedId(pane.id);
  };

  /** A long press on a pane lifts it; the same finger can drag it, or lift and tap the target. */
  const lift = (pane: PaneSpec) => {
    liftForTap(pane);
    setHover(null);
    setDragState('held');
    onHold(true);
    drag.current = { paneId: pane.id, moving: false, map: null, offMap: null, area: null };
    measure(mapRef, 'map');
    measure(offMapRef, 'offMap');
    measure(areaRef, 'area');
  };

  const release = () => {
    drag.current = { ...drag.current, paneId: null, moving: false };
    setDragState('none');
    setHover(null);
    onHold(false);
  };

  /** The finger of a long press is up without a drag: the pane stays lifted for a tap on the target. */
  const holdEnded = () => {
    if (drag.current.paneId !== null && !drag.current.moving) {
      release();
    }
  };

  /** A portal of the pane on Home (README R68). */
  const putOnHome = (pane: PaneSpec) =>
    updateConfig(current => {
      const result = withPortalOnHome(current, pane.id);
      if (result.kind === 'problem') {
        Alert.alert('Put on Home as a portal', result.message);
        return current;
      }
      return result.config;
    });

  /** The new panes that a menu offers, at `at` or off the map (README R56). */
  const addEntries = (at: MapCell | null): MenuEntry[] => [
    { label: 'App grid', onPress: () => put(launcherPane('grid', at, newId('grid'))) },
    { label: 'App list', onPress: () => put(launcherPane('drawer', at, newId('drawer'))) },
    { label: 'Search', onPress: () => put(launcherPane('search', at, newId('search'))) },
    { label: 'Canvas', onPress: () => put(launcherPane('canvas', at, newId('canvas'))) },
    { label: 'Widget…', onPress: () => onEdit(newWidgetPane(EXAMPLE_WIDGET, at, newId('widget')), true) },
    { label: 'Android widgets', onPress: () => put(newAndroidWidgetPane(at, newId('appwidgets'))) },
    { label: 'Website…', onPress: () => onEdit(blankSitePane(at, newId('site')), true) },
  ];

  const openPane = (pane: PaneSpec, at: MenuRequest['at']) => {
    const cell = pane.at;
    const isHome = isHomePane(pane);
    const place = cell === null ? 'off the map' : `${cell.x}, ${cell.y}`;
    onMenu({
      at,
      title: `${describe(pane)} · ${place}${cell === null || reachable.has(pane.id) ? '' : ' · not reachable by swiping: move it next to a pane'}`,
      entries: [
        ...(cell === null ? [] : [{ label: 'Show this pane', onPress: () => showPane(cell) }]),
        { label: launcherPaneKind(pane) === null ? 'Edit pane…' : 'Name, CSS and script…', onPress: () => onEdit(pane, false) },
        { label: cell === null ? 'Put on the map…' : isHome ? 'Swap with another pane…' : 'Move…', onPress: () => liftForTap(pane) },
        ...(isHome
          ? []
          : [
              { label: 'Put on Home as a portal', onPress: () => putOnHome(pane) },
              ...(cell === null ? [] : [{ label: 'Take off the map', onPress: () => put({ ...pane, at: null }) }]),
              { label: 'Remove pane', onPress: () => onRemove(pane), danger: true },
            ]),
      ],
    });
  };

  const openEmptyCell = (cell: MapCell, at: MenuRequest['at']) =>
    onMenu({
      at,
      title: `Add a pane at ${cell.x}, ${cell.y}`,
      entries: [...addEntries(cell), ...offMap.map(pane => ({ label: `Put here: ${describe(pane)}`, onPress: () => put({ ...pane, at: cell }) }))],
    });

  const drawCell = (x: number, y: number) => {
    const cell = { x, y };
    const pane = paneAt(config, cell);
    const nextToPane = neighbours(cell).some(next => reachable.has(paneAt(config, next)?.id ?? ''));
    if (pane === undefined && !nextToPane && lifted === undefined) {
      // No swipe could reach a pane here. A lifted pane can still go here, with a warning.
      return <View key={x} style={styles.cell} />;
    }
    const lost = pane !== undefined && !reachable.has(pane.id);
    const isTarget = lifted !== undefined && sameTarget(hover, cell) && movePane(config, lifted.id, cell) !== null;
    const name = pane === undefined ? 'Empty cell' : describe(pane);
    return (
      <Pressable
        key={x}
        style={[
          styles.cell,
          pane ? styles.cellFull : styles.cellEmpty,
          x === 0 && y === 0 && styles.cellHome,
          lost && styles.cellLost,
          pane !== undefined && pane === lifted && styles.lifted,
          isTarget && styles.target,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${name} at ${x}, ${y}${lost ? ', not reachable by swiping' : ''}`}
        accessibilityHint={lifted !== undefined ? `Puts ${describe(lifted)} here` : pane === undefined ? 'Adds a pane' : 'Opens the menu of the pane'}
        delayLongPress={LONG_PRESS_MS}
        onLongPress={pane === undefined ? undefined : () => lift(pane)}
        onPressOut={holdEnded}
        onPress={event => {
          if (lifted !== undefined) {
            drop(lifted, cell);
          } else if (pane === undefined) {
            openEmptyCell(cell, touchPoint(event));
          } else {
            openPane(pane, touchPoint(event));
          }
        }}
      >
        <Text style={[styles.cellText, !pane && styles.cellPlus]} numberOfLines={2} maxFontSizeMultiplier={CELL_FONT_SCALE}>
          {pane ? describe(pane) : '+'}
        </Text>
        {lost && (
          <Text style={styles.lostText} maxFontSizeMultiplier={CELL_FONT_SCALE}>
            not reachable
          </Text>
        )}
      </Pressable>
    );
  };

  return (
    <View
      ref={areaRef}
      collapsable={false}
      onMoveShouldSetResponderCapture={() => drag.current.paneId !== null}
      onResponderGrant={() => {
        drag.current.moving = true;
        setDragState('moving');
      }}
      onResponderTerminationRequest={() => false}
      onResponderMove={event => {
        const { area } = drag.current;
        if (area !== null) {
          ghost.setValue({ x: event.nativeEvent.pageX - area.x - CELL / 2, y: event.nativeEvent.pageY - area.y - CELL / 2 });
        }
        const target = targetAt(event);
        setHover(current => (sameTarget(current, target) ? current : target));
      }}
      onResponderRelease={event => {
        const target = targetAt(event);
        release();
        if (lifted === undefined || target === null) {
          setLiftedId(null);
        } else {
          drop(lifted, target);
        }
      }}
      onResponderTerminate={() => {
        release();
        setLiftedId(null);
      }}
    >
      <Section
        title="Panes"
        hint="The map of your panes. Home is the bordered cell. Swipe sideways along a row and up or down along a column. Tap a cell to add, edit or remove a pane. Long-press a pane and drag it to move it: onto an empty cell, onto another pane to swap the two, or onto Off the map."
      >
        <ScrollView horizontal scrollEnabled={dragState === 'none'} contentContainerStyle={styles.map}>
          <View ref={mapRef} collapsable={false}>
            {rows.map(y => (
              <View key={y} style={styles.mapRow}>
                {columns.map(x => drawCell(x, y))}
              </View>
            ))}
          </View>
        </ScrollView>
        {lifted !== undefined && lifted.at !== null && !isHomePane(lifted) && (
          <Pressable
            ref={offMapRef}
            collapsable={false}
            onLayout={() => measure(offMapRef, 'offMap')}
            style={[styles.wide, styles.offMapZone, hover === 'off' && styles.target]}
            accessibilityRole="button"
            onPress={() => drop(lifted, 'off')}
          >
            <Text style={[styles.wideText, styles.action]}>Off the map</Text>
          </Pressable>
        )}
        {lifted !== undefined ? (
          <Pressable style={styles.note} accessibilityRole="button" accessibilityLiveRegion="polite" onPress={() => setLiftedId(null)}>
            <Text style={styles.noteText}>{liftHint(config, lifted, hover, dragState !== 'none')} Tap here to cancel.</Text>
          </Pressable>
        ) : (
          notice !== null && (
            <Pressable style={styles.note} accessibilityRole="button" accessibilityLiveRegion="polite" accessibilityHint="Hides this message" onPress={() => setNotice(null)}>
              <Text style={[styles.noteText, styles.warning]}>{notice}</Text>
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
            style={[styles.wide, pane === lifted && styles.lifted]}
            accessibilityRole="button"
            delayLongPress={LONG_PRESS_MS}
            onLongPress={() => lift(pane)}
            onPressOut={holdEnded}
            onPress={event => (lifted === undefined ? openPane(pane, touchPoint(event)) : setLiftedId(null))}
          >
            <Text style={styles.wideText}>{describe(pane)}</Text>
          </Pressable>
        ))}
        <Button label="Add an off-map pane…" onPress={event => onMenu({ at: touchPoint(event), title: 'Add an off-map pane', entries: addEntries(null) })} />
      </Section>
      {dragState === 'moving' && lifted !== undefined && (
        <Animated.View pointerEvents="none" style={[styles.cell, styles.cellFull, styles.ghost, { transform: ghost.getTranslateTransform() }]}>
          <Text style={styles.cellText} numberOfLines={2} maxFontSizeMultiplier={CELL_FONT_SCALE}>
            {describe(lifted)}
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

/** The fill of a pane on the map and in the list of off-map panes. */
const PANE_FILL = '#dfe6fb';

const styles = StyleSheet.create({
  map: { padding: 14 },
  mapRow: { flexDirection: 'row' },
  cell: { width: CELL, height: CELL, margin: 3, borderRadius: 12, alignItems: 'center', justifyContent: 'center', padding: 4 },
  cellFull: { backgroundColor: PANE_FILL },
  cellEmpty: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#c9c9d1' },
  cellHome: { borderWidth: 2, borderColor: palette.accent },
  cellLost: { backgroundColor: '#fde3e1', borderWidth: 1, borderColor: palette.danger },
  cellText: { fontSize: 11, color: palette.text, textAlign: 'center' },
  cellPlus: { fontSize: 20, color: palette.muted },
  lostText: { fontSize: 9, color: palette.danger },
  lifted: { opacity: 0.4, borderWidth: 2, borderStyle: 'dashed', borderColor: palette.accent },
  target: { borderWidth: 2, borderStyle: 'solid', borderColor: palette.accent, backgroundColor: '#c9d6fb' },
  ghost: { position: 'absolute', top: 0, left: 0, margin: 0, borderWidth: 2, borderColor: palette.accent, elevation: 8, opacity: 0.95 },
  wide: { minHeight: 48, justifyContent: 'center', marginHorizontal: 16, marginVertical: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: PANE_FILL },
  wideText: { fontSize: 15, color: palette.text },
  action: { color: palette.accent, textAlign: 'center' },
  offMapZone: { borderWidth: 1, borderStyle: 'dashed', borderColor: palette.accent, backgroundColor: 'transparent' },
  note: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingBottom: 8 },
  noteText: { fontSize: 13, color: palette.accent },
  warning: { color: palette.danger },
});
