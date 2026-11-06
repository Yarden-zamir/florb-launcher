import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  DeviceEventEmitter,
  LayoutAnimation,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import type { LauncherApp } from '../apps';
import type { Config, GridItem, GridPageSpec, Settings } from '../config';
import {
  addApp,
  dropAppOnItem,
  folderLayout,
  fits,
  itemAt,
  moveItem,
  removeFromFolder,
  removeItem,
  resizeItem,
  updateFolder,
  type GridSize,
} from '../grid';
import { launchApp } from '../launcher';
import { appsByPackage, updateConfig, useApps } from '../store';
import { AppIcon } from './AppIcon';
import { FolderOverlay } from './FolderOverlay';
import { IconPicker } from './IconPicker';
import { Menu, type MenuRequest } from './Menu';
import { PageIndicator } from './PageIndicator';
import { colors, text } from './theme';

type Box = { x: number; y: number; width: number; height: number };

/** What a long press picked up. An app can come from the grid, a folder or the dock. */
type DragSource =
  | { readonly from: 'grid'; readonly item: GridItem }
  | { readonly from: 'folder'; readonly folderId: string; readonly packageName: string }
  | { readonly from: 'dock'; readonly packageName: string };

type Pending = { source: DragSource; box: Box };

type DropTarget =
  | { kind: 'cell'; col: number; row: number; w: number; h: number; ok: boolean }
  | { kind: 'merge'; itemId: string }
  | { kind: 'dock'; index: number }
  | { kind: 'remove' }
  | null;

type Metrics = {
  padX: number;
  top: number;
  cellW: number;
  cellH: number;
  dockTop: number;
  dockH: number;
  removeZoneH: number;
};

const LONG_PRESS_MS = 350;
const DRAG_START_PX = 8;

function computeMetrics(settings: Settings, width: number, height: number, insetTop: number, insetBottom: number): Metrics {
  const padX = 8;
  const top = insetTop + 8;
  const indicatorH = settings.pageIndicator ? 18 : 0;
  const dockH = settings.dockEnabled ? settings.iconSize + 28 : 0;
  const bottom = insetBottom + 6;
  const gridH = Math.max(1, height - top - indicatorH - dockH - bottom);
  return {
    padX,
    top,
    cellW: (width - padX * 2) / settings.columns,
    cellH: gridH / settings.rows,
    dockTop: height - bottom - dockH,
    dockH,
    removeZoneH: insetTop + 40,
  };
}

function packageOf(source: DragSource): string | null {
  if (source.from === 'grid') {
    return source.item.tile.kind === 'app' ? source.item.tile.packageName : null;
  }
  return source.packageName;
}

export function GridPage({ page, config }: { page: GridPageSpec; config: Config }) {
  const { settings } = config;
  const insets = useSafeAreaInsets();
  const appsState = useApps();
  const apps = useMemo(() => appsByPackage(appsState), [appsState]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const metrics = useMemo(
    () => computeMetrics(settings, size.width, size.height, insets.top, insets.bottom),
    [settings, size, insets.top, insets.bottom],
  );
  const grid: GridSize = useMemo(() => ({ columns: settings.columns, rows: settings.rows }), [settings.columns, settings.rows]);
  const locked = settings.lockLayout;

  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [resizing, setResizingState] = useState<{ id: string; w: number; h: number } | null>(null);
  const resizingRef = useRef(resizing);
  const setResizing = useCallback((next: { id: string; w: number; h: number } | null) => {
    resizingRef.current = next;
    setResizingState(next);
  }, []);
  const [dragging, setDragging] = useState<DragSource | null>(null);
  const [target, setTarget] = useState<DropTarget>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** True from a long press until the finger lifts: folder scroll views must not take the drag. */
  const [holding, setHolding] = useState(false);
  const ghost = useRef(new Animated.ValueXY()).current;
  const pending = useRef<Pending | null>(null);
  const drag = useRef<(Pending & { target: DropTarget }) | null>(null);
  const lastTap = useRef(0);

  const label = useCallback(
    (packageName: string) => settings.appLabels[packageName] ?? apps.get(packageName)?.label ?? packageName,
    [apps, settings.appLabels],
  );

  const closeAll = useCallback(() => {
    setMenu(null);
    setOpenFolder(null);
    if (resizingRef.current !== null) {
      Florb.holdPager(false);
      setResizing(null);
    }
  }, [setResizing]);

  useEffect(() => {
    const home = DeviceEventEmitter.addListener('florbHomePressed', closeAll);
    const moved = DeviceEventEmitter.addListener('florbPageChanged', closeAll);
    return () => {
      home.remove();
      moved.remove();
    };
  }, [closeAll]);

  // The pager holds still while a folder is open, an app is held or dragged, or a folder resizes. The long press
  // also sets the hold at once, before the finger can move; this keeps the final state right.
  useEffect(() => {
    Florb.holdPager(openFolder !== null || resizing !== null || holding || dragging !== null);
  }, [openFolder, resizing, holding, dragging]);

  // Back closes the open menu, folder or resize first. The native side sends Back here only on Home.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menu || openFolder || resizing) {
        closeAll();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [menu, openFolder, resizing, closeAll]);

  const saveItems = useCallback(
    (items: ReadonlyArray<GridItem>, dock?: ReadonlyArray<string>) => {
      LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
      updateConfig(current => ({
        ...current,
        settings: dock ? { ...current.settings, dock } : current.settings,
        pages: current.pages.map(candidate =>
          candidate.id === page.id && candidate.kind === 'grid' ? { ...candidate, items } : candidate,
        ),
      }));
    },
    [page.id],
  );

  // --- Drag and drop ------------------------------------------------------------------------------------------

  const findTarget = useCallback(
    (fingerX: number, fingerY: number, current: Pending): DropTarget => {
      const m = metrics;
      if (fingerY < m.removeZoneH) {
        return { kind: 'remove' };
      }
      const packageName = packageOf(current.source);
      if (settings.dockEnabled && fingerY >= m.dockTop && packageName !== null) {
        const dock = settings.dock.filter(name => !(current.source.from === 'dock' && name === packageName));
        if (current.source.from !== 'dock' && dock.length >= settings.columns) {
          return null;
        }
        const slot = m.cellW;
        const left = (size.width - (dock.length + 1) * slot) / 2;
        return { kind: 'dock', index: Math.max(0, Math.min(dock.length, Math.floor((fingerX - left) / slot))) };
      }
      const item = current.source.from === 'grid' ? current.source.item : null;
      const w = item?.w ?? 1;
      const h = item?.h ?? 1;
      const ignoreId = item?.id;
      if (packageName !== null) {
        const col = Math.floor((fingerX - m.padX) / m.cellW);
        const row = Math.floor((fingerY - m.top) / m.cellH);
        const occupant = itemAt(page.items, col, row, ignoreId);
        if (occupant !== undefined && !(current.source.from === 'folder' && occupant.id === current.source.folderId)) {
          return { kind: 'merge', itemId: occupant.id };
        }
        return { kind: 'cell', col, row, w: 1, h: 1, ok: fits(page.items, { col, row, w: 1, h: 1 }, grid, ignoreId) };
      }
      // A folder lands by its top-left corner, where the finger holds it.
      const ghostX = fingerX - (current.box.width / 2);
      const ghostY = fingerY - (current.box.height / 2);
      const col = Math.round((ghostX - m.padX) / m.cellW);
      const row = Math.round((ghostY - m.top) / m.cellH);
      return { kind: 'cell', col, row, w, h, ok: fits(page.items, { col, row, w, h }, grid, ignoreId) };
    },
    [grid, metrics, page.items, settings.columns, settings.dock, settings.dockEnabled, size.width],
  );

  const drop = useCallback(
    (current: Pending, dropTarget: DropTarget) => {
      const { source } = current;
      const packageName = packageOf(source);
      let items: ReadonlyArray<GridItem> = page.items;
      let dock: ReadonlyArray<string> = settings.dock;
      // Take the dragged tile out of where it came from; put it back by keeping the old lists when the drop fails.
      const lift = () => {
        if (source.from === 'grid') {
          items = removeItem(items, source.item.id);
        } else if (source.from === 'folder') {
          items = removeFromFolder(items, source.folderId, source.packageName);
        } else {
          dock = dock.filter(name => name !== source.packageName);
        }
      };
      if (dropTarget === null) {
        return;
      }
      switch (dropTarget.kind) {
        case 'remove':
          lift();
          saveItems(items, dock);
          return;
        case 'dock': {
          if (packageName === null) {
            return;
          }
          lift();
          const next = dock.filter(name => name !== packageName);
          next.splice(Math.min(dropTarget.index, next.length), 0, packageName);
          saveItems(items, next);
          return;
        }
        case 'merge': {
          if (packageName === null) {
            return;
          }
          if (source.from === 'folder') {
            items = removeFromFolder(items, source.folderId, source.packageName);
          } else if (source.from === 'dock') {
            dock = dock.filter(name => name !== source.packageName);
          }
          saveItems(dropAppOnItem(items, packageName, dropTarget.itemId, source.from === 'grid' ? source.item.id : undefined), dock);
          return;
        }
        case 'cell': {
          if (!dropTarget.ok) {
            return;
          }
          if (source.from === 'grid') {
            const moved = moveItem(items, source.item.id, dropTarget.col, dropTarget.row, grid);
            if (moved) {
              saveItems(moved, dock);
            }
            return;
          }
          if (packageName === null) {
            return;
          }
          lift();
          const added = addApp(items, packageName, grid, { col: dropTarget.col, row: dropTarget.row });
          if (added) {
            saveItems(added, dock);
          }
          return;
        }
      }
    },
    [grid, page.items, saveItems, settings.dock],
  );

  const endDrag = useCallback(() => {
    drag.current = null;
    pending.current = null;
    setHolding(false);
    setDragging(null);
    setTarget(null);
    Florb.holdPager(false);
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, gesture) =>
          pending.current !== null && Math.hypot(gesture.dx, gesture.dy) > DRAG_START_PX,
        onPanResponderGrant: () => {
          const current = pending.current;
          if (current === null) {
            return;
          }
          drag.current = { ...current, target: null };
          ghost.setValue({ x: current.box.x, y: current.box.y });
          setMenu(null);
          setOpenFolder(null);
          setDragging(current.source);
        },
        onPanResponderMove: (_, gesture) => {
          const current = drag.current;
          if (current === null) {
            return;
          }
          ghost.setValue({ x: current.box.x + gesture.dx, y: current.box.y + gesture.dy });
          const next = findTarget(gesture.moveX, gesture.moveY, current);
          if (JSON.stringify(next) !== JSON.stringify(current.target)) {
            current.target = next;
            setTarget(next);
          }
        },
        onPanResponderRelease: () => {
          const current = drag.current;
          if (current !== null) {
            drop(current, current.target);
          }
          endDrag();
        },
        onPanResponderTerminate: endDrag,
        onPanResponderTerminationRequest: () => false,
      }),
    [drop, endDrag, findTarget, ghost],
  );

  /** A long press on a tile: haptic, the menu, and the start of a possible drag. */
  const pickUp = useCallback(
    (source: DragSource, box: Box, request: MenuRequest) => {
      Florb.haptic();
      setMenu(request);
      if (locked) {
        return;
      }
      pending.current = { source, box };
      setHolding(true);
      // Hold the native pager before the finger moves, so the drag never turns the page.
      Florb.holdPager(true);
    },
    [locked],
  );

  const releasePress = useCallback(() => {
    if (drag.current === null && pending.current !== null) {
      pending.current = null;
      setHolding(false);
      Florb.holdPager(false);
    }
  }, []);

  // --- Menus --------------------------------------------------------------------------------------------------

  const [pickingIcon, setPickingIcon] = useState<string | null>(null);
  const closeIconPicker = useCallback(() => setPickingIcon(null), []);

  const appEntries = useCallback(
    (packageName: string, remove: (() => void) | null) => [
      ...(remove && !locked ? [{ label: 'Remove', onPress: remove }] : []),
      { label: 'Change icon…', onPress: () => setPickingIcon(packageName) },
      { label: 'App info', onPress: () => Florb.openAppInfo(packageName) },
      { label: 'Uninstall', onPress: () => Florb.uninstallApp(packageName), danger: true },
    ],
    [locked],
  );

  const itemBox = useCallback(
    (item: GridItem): Box => ({
      x: metrics.padX + item.col * metrics.cellW,
      y: metrics.top + item.row * metrics.cellH,
      width: item.w * metrics.cellW,
      height: item.h * metrics.cellH,
    }),
    [metrics],
  );

  const longPressItem = useCallback(
    (item: GridItem) => {
      const box = itemBox(item);
      if (item.tile.kind === 'app') {
        const packageName = item.tile.packageName;
        pickUp({ from: 'grid', item }, box, {
          anchor: box,
          shortcutsOf: packageName,
          entries: appEntries(packageName, () => saveItems(removeItem(page.items, item.id))),
        });
        return;
      }
      pickUp({ from: 'grid', item }, box, {
        anchor: box,
        title: item.tile.name,
        entries: [
          { label: 'Open', onPress: () => setOpenFolder(item.id) },
          ...(locked
            ? []
            : [
                {
                  label: 'Resize',
                  onPress: () => {
                    Florb.holdPager(true);
                    setResizing({ id: item.id, w: item.w, h: item.h });
                  },
                },
                ...(item.w * item.h > 1
                  ? (
                      [
                        ['preview', 'Last spot opens folder'],
                        ['horizontal', 'Scroll sideways'],
                        ['vertical', 'Scroll down'],
                      ] as const
                    ).map(([overflow, choice]) => ({
                      label: `${(item.tile.kind === 'folder' ? item.tile.overflow ?? 'preview' : '') === overflow ? '✓ ' : ''}${choice}`,
                      onPress: () => saveItems(updateFolder(page.items, item.id, tile => ({ ...tile, overflow }))),
                    }))
                  : []),
                { label: 'Remove folder', onPress: () => saveItems(removeItem(page.items, item.id)), danger: true },
              ]),
        ],
      });
    },
    [appEntries, itemBox, locked, page.items, pickUp, saveItems, setResizing],
  );

  const longPressEmpty = useCallback(
    (event: GestureResponderEvent) => {
      Florb.haptic();
      const { pageX, pageY } = event.nativeEvent;
      setMenu({
        anchor: { x: pageX, y: pageY, width: 0, height: 0 },
        entries: [
          { label: 'Launcher settings', onPress: () => Florb.openSettings() },
          { label: 'Wallpaper', onPress: () => Florb.pickWallpaper() },
        ],
      });
    },
    [],
  );

  const tapEmpty = useCallback(() => {
    if (menu || openFolder || resizing) {
      closeAll();
      return;
    }
    const now = Date.now();
    if (settings.doubleTapToLock && now - lastTap.current < 320) {
      lastTap.current = 0;
      Florb.lockScreen()
        .then(locked_ => {
          if (!locked_) {
            setNotice('Turn on "Florb Launcher double-tap to lock" in Accessibility settings. Tap here to open them.');
          }
        })
        .catch(() => undefined);
      return;
    }
    lastTap.current = now;
  }, [closeAll, menu, openFolder, resizing, settings.doubleTapToLock]);

  // --- Resize -------------------------------------------------------------------------------------------------

  const resizeStart = useRef<{ w: number; h: number } | null>(null);
  const resizeResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          const current = resizingRef.current;
          resizeStart.current = current ? { w: current.w, h: current.h } : null;
        },
        onPanResponderMove: (_, gesture) => {
          const start = resizeStart.current;
          const current = resizingRef.current;
          if (start === null || current === null) {
            return;
          }
          const w = Math.max(1, Math.round((start.w * metrics.cellW + gesture.dx) / metrics.cellW));
          const h = Math.max(1, Math.round((start.h * metrics.cellH + gesture.dy) / metrics.cellH));
          if (current.w !== w || current.h !== h) {
            setResizing({ ...current, w, h });
          }
        },
        onPanResponderRelease: () => {
          const current = resizingRef.current;
          if (current === null) {
            return;
          }
          const resized = resizeItem(page.items, current.id, current.w, current.h, grid);
          if (resized) {
            saveItems(resized);
            return;
          }
          // The new size overlaps another tile or leaves the grid: go back to the stored size.
          const item = page.items.find(candidate => candidate.id === current.id);
          if (item) {
            setResizing({ ...current, w: item.w, h: item.h });
          }
        },
      }),
    [grid, metrics.cellH, metrics.cellW, page.items, saveItems, setResizing],
  );

  // --- Render -------------------------------------------------------------------------------------------------

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(current => (current.width === width && current.height === height ? current : { width, height }));
  };

  const iconSize = Math.min(settings.iconSize, metrics.cellW - 12, metrics.cellH - (settings.showLabels ? 24 : 8));
  const ready = size.width > 0 && size.height > 0;
  const draggedId = dragging?.from === 'grid' ? dragging.item.id : null;
  const folderOpen = openFolder ? page.items.find(item => item.id === openFolder) : undefined;

  return (
    <View style={styles.root} onLayout={onLayout} {...responder.panHandlers}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={tapEmpty}
        onLongPress={longPressEmpty}
        delayLongPress={LONG_PRESS_MS}
      />
      {ready &&
        page.items.map(item => {
          const box = itemBox(item);
          const isResizing = resizing?.id === item.id;
          const tile = item.tile;
          const shown = isResizing ? { ...box, width: resizing.w * metrics.cellW, height: resizing.h * metrics.cellH } : box;
          return (
            <View
              key={item.id}
              style={[styles.item, { left: shown.x, top: shown.y, width: shown.width, height: shown.height }, item.id === draggedId && styles.lifted]}
            >
              {tile.kind === 'app' ? (
                <AppTile
                  app={apps.get(tile.packageName)}
                  label={label(tile.packageName)}
                  settings={settings}
                  iconSize={iconSize}
                  onPress={() => launchApp(tile.packageName)}
                  onLongPress={() => longPressItem(item)}
                  onPressOut={releasePress}
                />
              ) : (
                <FolderTile
                  item={item}
                  w={isResizing ? resizing.w : item.w}
                  h={isResizing ? resizing.h : item.h}
                  apps={apps}
                  settings={settings}
                  iconSize={iconSize}
                  cellW={metrics.cellW}
                  cellH={metrics.cellH}
                  scrollEnabled={!holding}
                  onOpen={() => setOpenFolder(item.id)}
                  onLongPress={() => longPressItem(item)}
                  onLongPressApp={(packageName, appBox) =>
                    pickUp({ from: 'folder', folderId: item.id, packageName }, appBox, {
                      anchor: appBox,
                      shortcutsOf: packageName,
                      entries: appEntries(packageName, () => saveItems(removeFromFolder(page.items, item.id, packageName))),
                    })
                  }
                  onPressOut={releasePress}
                />
              )}
            </View>
          );
        })}

      {target?.kind === 'cell' && (
        <View
          pointerEvents="none"
          style={[
            styles.dropCell,
            {
              left: metrics.padX + target.col * metrics.cellW + 4,
              top: metrics.top + target.row * metrics.cellH + 4,
              width: target.w * metrics.cellW - 8,
              height: target.h * metrics.cellH - 8,
            },
            !target.ok && styles.dropBlocked,
          ]}
        />
      )}
      {target?.kind === 'merge' &&
        (() => {
          const item = page.items.find(candidate => candidate.id === target.itemId);
          if (!item) {
            return null;
          }
          const box = itemBox(item);
          return <View pointerEvents="none" style={[styles.dropCell, styles.merge, { left: box.x + 2, top: box.y + 2, width: box.width - 4, height: box.height - 4 }]} />;
        })()}

      {settings.pageIndicator && ready && (
        <View pointerEvents="none" style={[styles.indicator, { top: metrics.dockTop - 18 }]}>
          <PageIndicator config={config} pageId={page.id} />
        </View>
      )}

      {settings.dockEnabled && ready && (
        <View style={[styles.dock, { top: metrics.dockTop, height: metrics.dockH }]}>
          {settings.dock.map(packageName => (
            <View key={packageName} style={[styles.dockSlotWrap, { width: metrics.cellW }]}>
              <Pressable
                style={({ pressed }) => [pressed && styles.pressed, dragging?.from === 'dock' && dragging.packageName === packageName && styles.lifted]}
                onPress={() => launchApp(packageName)}
                onLongPress={event => {
                  const { pageX, pageY } = event.nativeEvent;
                  const box = { x: pageX - iconSize / 2, y: pageY - iconSize / 2, width: iconSize, height: iconSize };
                  pickUp({ from: 'dock', packageName }, box, {
                    anchor: box,
                    shortcutsOf: packageName,
                    entries: appEntries(packageName, () =>
                      saveItems(page.items, settings.dock.filter(name => name !== packageName)),
                    ),
                  });
                }}
                onPressOut={releasePress}
                delayLongPress={LONG_PRESS_MS}
              >
                <AppIcon app={apps.get(packageName)} size={iconSize} shape={settings.iconShape} />
              </Pressable>
            </View>
          ))}
          {target?.kind === 'dock' && <View pointerEvents="none" style={[styles.dockSlot, { height: iconSize }]} />}
        </View>
      )}

      {dragging !== null && (
        <View pointerEvents="none" style={[styles.removeZone, { height: metrics.removeZoneH, paddingTop: insets.top }, target?.kind === 'remove' && styles.removeActive]}>
          <Text style={styles.removeText}>{dragging.from === 'folder' ? 'Remove from folder' : 'Remove'}</Text>
        </View>
      )}

      {dragging !== null && drag.current !== null && (
        <Animated.View
          pointerEvents="none"
          style={[styles.ghost, { width: drag.current.box.width, height: drag.current.box.height, transform: ghost.getTranslateTransform() }]}
        >
          {(() => {
            const packageName = packageOf(dragging);
            if (packageName !== null) {
              return <AppIcon app={apps.get(packageName)} size={iconSize * 1.08} shape={settings.iconShape} />;
            }
            return <View style={[styles.folderBox, { width: drag.current.box.width - 12, height: drag.current.box.height - 12 }]} />;
          })()}
        </Animated.View>
      )}

      {resizing !== null &&
        (() => {
          const item = page.items.find(candidate => candidate.id === resizing.id);
          if (!item) {
            return null;
          }
          const box = itemBox(item);
          const right = box.x + resizing.w * metrics.cellW;
          const bottom = box.y + resizing.h * metrics.cellH;
          return (
            <>
              <Pressable style={StyleSheet.absoluteFill} onPress={closeAll} />
              <View pointerEvents="none" style={[styles.resizeFrame, { left: box.x + 2, top: box.y + 2, width: right - box.x - 4, height: bottom - box.y - 4 }]} />
              <View
                {...resizeResponder.panHandlers}
                style={[styles.handle, { left: Math.min(right - 22, size.width - 48), top: Math.min(bottom - 22, metrics.dockTop - 48) }]}
              >
                <Text style={styles.handleText}>⤡</Text>
              </View>
              <View pointerEvents="none" style={[styles.resizeHintRow, { top: insets.top + 8 }]}>
                <Text style={styles.resizeHint}>
                  {resizing.w} × {resizing.h} · drag the handle · tap outside when done
                </Text>
              </View>
            </>
          );
        })()}

      {folderOpen !== undefined && folderOpen.tile.kind === 'folder' && (
        <FolderOverlay
          name={folderOpen.tile.name}
          apps={folderOpen.tile.apps}
          appsByPackage={apps}
          labelOf={label}
          settings={settings}
          locked={locked}
          onClose={() => setOpenFolder(null)}
          onRename={name => saveItems(updateFolder(page.items, folderOpen.id, tile => ({ ...tile, name })))}
          onLongPressApp={(packageName, box) =>
            pickUp({ from: 'folder', folderId: folderOpen.id, packageName }, box, {
              anchor: box,
              shortcutsOf: packageName,
              entries: appEntries(packageName, () => saveItems(removeFromFolder(page.items, folderOpen.id, packageName))),
            })
          }
          onPressOut={releasePress}
        />
      )}

      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {pickingIcon !== null && apps.has(pickingIcon) && (
        <IconPicker app={apps.get(pickingIcon) as LauncherApp} pack={settings.iconPack} onClose={closeIconPicker} />
      )}

      {notice !== null && (
        <Pressable
          style={[styles.notice, { top: insets.top + 12 }]}
          onPress={() => {
            setNotice(null);
            Florb.openAccessibilitySettings();
          }}
        >
          <Text style={styles.noticeText}>{notice}</Text>
        </Pressable>
      )}
    </View>
  );
}

function AppTile({
  app,
  label,
  settings,
  iconSize,
  onPress,
  onLongPress,
  onPressOut,
}: {
  app: LauncherApp | undefined;
  label: string;
  settings: Settings;
  iconSize: number;
  onPress: () => void;
  onLongPress: () => void;
  onPressOut: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
      delayLongPress={LONG_PRESS_MS}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <AppIcon app={app} size={iconSize} shape={settings.iconShape} />
      {settings.showLabels && (
        <Text style={[text.label, styles.label]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * A folder. At 1 × 1 it shows a preview and opens on tap. Larger, it shows its apps in a dense grid. Apps that do
 * not fit go by the folder's overflow choice: a 2 × 2 preview in the last spot that opens the folder (default),
 * or scrolling sideways or up and down.
 */
function FolderTile({
  item,
  w,
  h,
  apps,
  settings,
  iconSize,
  cellW,
  cellH,
  scrollEnabled,
  onOpen,
  onLongPress,
  onLongPressApp,
  onPressOut,
}: {
  item: GridItem;
  w: number;
  h: number;
  apps: ReadonlyMap<string, LauncherApp>;
  settings: Settings;
  iconSize: number;
  cellW: number;
  cellH: number;
  scrollEnabled: boolean;
  onOpen: () => void;
  onLongPress: () => void;
  onLongPressApp: (packageName: string, box: Box) => void;
  onPressOut: () => void;
}) {
  if (item.tile.kind !== 'folder') {
    return null;
  }
  const { name, apps: folderApps } = item.tile;
  const labelH = settings.showLabels ? 18 : 0;
  if (w === 1 && h === 1) {
    const mini = (iconSize - 14) / 2;
    return (
      <Pressable
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        onPress={onOpen}
        onLongPress={onLongPress}
        onPressOut={onPressOut}
        delayLongPress={LONG_PRESS_MS}
        accessibilityRole="button"
        accessibilityLabel={`Folder ${name}`}
      >
        <View style={[styles.folderBox, styles.miniGrid, { width: iconSize, height: iconSize, borderRadius: iconSize * 0.28 }]}>
          {folderApps.slice(0, 4).map(packageName => (
            <AppIcon key={packageName} app={apps.get(packageName)} size={mini} shape={settings.iconShape} />
          ))}
        </View>
        {settings.showLabels && (
          <Text style={[text.label, styles.label]} numberOfLines={1}>
            {name}
          </Text>
        )}
      </Pressable>
    );
  }
  const innerW = w * cellW - 12;
  const innerH = h * cellH - labelH - 10;
  const overflow = item.tile.overflow ?? 'preview';
  // Inside the padding (4 on each side) and the hairline border, with a pixel to spare.
  const layout = folderLayout(innerW - 12, innerH - 12, iconSize, folderApps.length, overflow);
  const horizontal = overflow === 'horizontal';
  const shownApps = folderApps.slice(0, layout.shown);
  const previewApps = folderApps.slice(layout.shown, layout.shown + 4);
  const slot = (packageName: string) => (
    <Pressable
      key={packageName}
      style={({ pressed }) => [{ width: layout.slotW, height: layout.slotH }, styles.folderSlot, pressed && styles.pressed]}
      onPress={() => launchApp(packageName)}
      onLongPress={event => {
        const { pageX, pageY } = event.nativeEvent;
        onLongPressApp(packageName, { x: pageX - layout.icon / 2, y: pageY - layout.icon / 2, width: layout.icon, height: layout.icon });
      }}
      onPressOut={onPressOut}
      delayLongPress={LONG_PRESS_MS}
      accessibilityRole="button"
      accessibilityLabel={apps.get(packageName)?.label ?? packageName}
    >
      <AppIcon app={apps.get(packageName)} size={layout.icon} shape={settings.iconShape} />
    </Pressable>
  );
  const preview = layout.preview && (
    <Pressable
      key="preview"
      style={({ pressed }) => [{ width: layout.slotW, height: layout.slotH }, styles.folderSlot, pressed && styles.pressed]}
      onPress={onOpen}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
      delayLongPress={LONG_PRESS_MS}
      accessibilityRole="button"
      accessibilityLabel={`Open folder ${name}, ${folderApps.length - layout.shown} more apps`}
    >
      <View style={[styles.previewGrid, { width: layout.icon, height: layout.icon }]}>
        {previewApps.map(packageName => (
          <AppIcon key={packageName} app={apps.get(packageName)} size={(layout.icon - 4) / 2} shape={settings.iconShape} />
        ))}
      </View>
    </Pressable>
  );
  // Sideways scrolling fills each column top to bottom, so the folder pages along like a short app list.
  const columnsOfApps: string[][] = [];
  if (horizontal) {
    for (let index = 0; index < folderApps.length; index += layout.rows) {
      columnsOfApps.push(folderApps.slice(index, index + layout.rows));
    }
  }
  return (
    <View style={styles.folderWrap}>
      <Pressable onLongPress={onLongPress} onPress={onOpen} onPressOut={onPressOut} delayLongPress={LONG_PRESS_MS}>
        <View style={[styles.folderBox, styles.folderExpanded, { width: innerW, height: innerH }]}>
          {overflow === 'preview' ? (
            <View style={styles.folderGrid}>
              {shownApps.map(slot)}
              {preview}
            </View>
          ) : (
            <ScrollView
              horizontal={horizontal}
              scrollEnabled={scrollEnabled}
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={horizontal ? styles.folderRow : styles.folderGrid}
            >
              {horizontal
                ? columnsOfApps.map(column => (
                    <View key={column[0]} style={{ width: layout.slotW }}>
                      {column.map(slot)}
                    </View>
                  ))
                : folderApps.map(slot)}
            </ScrollView>
          )}
        </View>
      </Pressable>
      {settings.showLabels && (
        <Pressable onPress={onOpen} onLongPress={onLongPress} onPressOut={onPressOut} delayLongPress={LONG_PRESS_MS}>
          <Text style={[text.label, styles.folderLabel]} numberOfLines={1}>
            {name}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
  item: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  lifted: { opacity: 0.25 },
  tile: { alignItems: 'center', justifyContent: 'center', padding: 4, borderRadius: 16 },
  pressed: { opacity: 0.6 },
  label: { marginTop: 4, maxWidth: 90 },
  folderWrap: { alignItems: 'center' },
  folderBox: {
    backgroundColor: colors.folder,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.folderBorder,
    overflow: 'hidden',
  },
  miniGrid: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', justifyContent: 'center', gap: 4, padding: 4 },
  folderRow: { alignItems: 'flex-start', padding: 4 },
  folderGrid: { flexDirection: 'row', flexWrap: 'wrap', padding: 4 },
  previewGrid: { flexDirection: 'row', flexWrap: 'wrap', alignContent: 'space-between', justifyContent: 'space-between' },
  folderSlot: { alignItems: 'center', justifyContent: 'center' },
  folderLabel: { marginTop: 3 },
  dropCell: { position: 'absolute', borderRadius: 18, borderWidth: 2, borderColor: colors.dropTarget, backgroundColor: 'rgba(255,255,255,0.08)' },
  merge: { borderColor: colors.accent, backgroundColor: 'rgba(143,184,255,0.18)' },
  indicator: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  dock: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  dockSlot: { width: 4, backgroundColor: colors.accent, borderRadius: 2 },
  dockSlotWrap: { alignItems: 'center' },
  dropBlocked: { opacity: 0.3 },
  folderExpanded: { borderRadius: 24 },
  removeZone: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)' },
  removeActive: { backgroundColor: 'rgba(255,90,80,0.55)' },
  removeText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  ghost: { position: 'absolute', left: 0, top: 0, alignItems: 'center', justifyContent: 'center', elevation: 16 },
  resizeFrame: { position: 'absolute', borderRadius: 26, borderWidth: 2, borderColor: colors.accent },
  handle: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
  },
  handleText: { color: '#10223f', fontSize: 22, fontWeight: '700' },
  resizeHintRow: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  resizeHint: { color: '#fff', backgroundColor: colors.panel, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, fontSize: 13 },
  notice: { position: 'absolute', left: 16, right: 16, backgroundColor: colors.panel, borderRadius: 14, padding: 14 },
  noticeText: { color: colors.panelText, fontSize: 14 },
});
