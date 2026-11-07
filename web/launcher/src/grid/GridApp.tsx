import { applyTheme } from '../applyTheme';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  GLOBAL_TRIGGERS,
  ITEM_TRIGGERS,
  SWIPE_TRIGGERS,
  boundSwipes,
  coverApp,
  coverGestures,
  withGesture,
  type Action,
  type ItemGestures,
  type ItemTrigger,
} from '../actions';
import { badgeFor } from '../badges';
import { appEntries, launch, savePane, useApps, useData } from '../data';
import { applyDrop, packageOf, sizeOf, type DragSource, type DropTarget, type Layout } from '../drop';
import { addRecents, recentApps, removeFromFolder, removeItem, resizeItem, updateFolder, withIconScale } from '../grid';
import { FOLDER_OVERFLOWS, KEYS, isIconTile, toJson, type FolderOverflow, type GridItem, type IconTile, type LauncherData, type Tile, type TileKind } from '../model';
import { IconScaleBar, roundScale } from './IconScaleBar';
import { press, type Point } from '../press';
import type { LauncherState } from '../protocol';
import { runAction } from '../runner';
import { call, notify, onCommand, setData, useLauncher } from '../store';
import { GesturesSheet, type PickerSources } from '../ui/GesturesSheet';
import { Icon } from '../ui/Icon';
import { TileIcon } from '../ui/TileIcon';
import { Menu, type MenuRequest } from '../ui/Menu';
import { MenuIcon } from '../ui/MenuIcon';
import { SearchPanel } from '../ui/SearchPanel';
import { Notices } from '../ui/Notices';
import { FolderOverlay } from './FolderOverlay';
import { insideOverlay, overlayGeometry, overlayIndex, overlayRows } from './overlayGeometry';
import { FolderTile } from './FolderTile';
import { GridSettingsSheet } from './GridSettingsSheet';
import { RecentsSheet } from './RecentsSheet';
import { RecentsTile } from './RecentsTile';
import { WidgetFrame } from '../ui/WidgetFrame';
import { widgetTileSrc } from '../widget';
import { cellBox, dockSlotX, folderBox, metrics, scaledIcon, translate, type Box } from './metrics';
import { gridTarget } from './target';

/** A drop target of the grid page: the layout targets, and the two drop zones that act on the app instead. */
type Target = DropTarget | { readonly kind: 'info' } | { readonly kind: 'uninstall' };

type Drag = {
  readonly source: DragSource;
  /** Where the dragged tile sat when it was picked up, and where the finger held it. */
  readonly box: Box;
  readonly offset: Point;
  /** The drag started in the open folder. */
  readonly fromOverlay: boolean;
  /** The app left the open folder: it closes when the drag ends, and the grid takes the drop. */
  readonly leftOverlay: boolean;
  readonly target: Target | null;
  /** The layout after a drop on `target`; null when the drop is not possible there. */
  readonly preview: Layout | null;
  /** Tiles make room only after the finger rests on a place for a moment, so a passing drag moves nothing. */
  readonly settled: boolean;
};

const EMPTY: ReadonlyArray<GridItem> = [];
const DWELL_MS = 220;
const DOUBLE_TAP_MS = 320;
/** What an item does on a trigger without a gesture. */
const OWN_BEHAVIOUR: Record<TileKind, Record<ItemTrigger, string>> = {
  app: { tap: 'Open the app', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  folder: { tap: 'Open the folder', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  recents: { tap: 'Open the app under the finger', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  widget: { tap: 'Nothing', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  shortcut: { tap: 'Start the shortcut', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  contact: { tap: 'Open the contact', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  link: { tap: 'Open the link', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
};

/** The touch area of the resize handle: larger than the arc that shows, and at least 44 pixels. */
const RESIZE_HIT = 52;

const RECENTS_NAME = 'Recent apps';
const WIDGET_NAME = 'Widget';

/** Opens Android's usage access settings for the recent apps. */
const allowUsageAccess = () => call({ type: 'openUsageAccess' });

/** Whose gestures the gestures sheet shows. */
type GestureTarget = { readonly kind: 'item'; readonly itemId: string } | { readonly kind: 'dock'; readonly packageName: string } | { readonly kind: 'global' };

/** Whose icon size the icon size bar changes (README R41): a grid app by item id, a dock app by package name. */
type ScaleTarget = { readonly kind: 'item'; readonly itemId: string } | { readonly kind: 'dock'; readonly packageName: string };

/** The item with new gestures; no `gestures` key when none are left. */
function itemWithGestures(item: GridItem, gestures: ItemGestures | undefined): GridItem {
  const next: { -readonly [K in keyof GridItem]: GridItem[K] } = { ...item };
  delete next.gestures;
  return gestures === undefined ? next : { ...next, gestures };
}

const REMOVE_WHAT: Record<Exclude<TileKind, IconTile['kind']>, string> = { folder: 'folder', recents: 'recent apps', widget: 'widget' };

const OVERFLOW_LABELS: Record<FolderOverflow, string> = {
  preview: 'Last spot opens folder',
  horizontal: 'Scroll sideways',
  vertical: 'Scroll down',
};

function sameTarget(a: ScaleTarget, b: ScaleTarget): boolean {
  return a.kind === 'item' ? b.kind === 'item' && a.itemId === b.itemId : b.kind === 'dock' && a.packageName === b.packageName;
}

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ width: innerWidth, height: innerHeight });
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);
  return size;
}

function targetKey(target: Target | null): string {
  return target === null ? '' : JSON.stringify(target);
}

function rectOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

export function GridApp() {
  const state = useLauncher();
  const result = useData(state.data);
  const colors = result.kind === 'ok' ? result.data.grid.colors : 'fixed';
  // Before the first paint: the page never shows Florb's colours first and the wallpaper's a frame later.
  useLayoutEffect(() => applyTheme(state.theme, colors), [state.theme, colors]);
  if (result.kind === 'broken') {
    return (
      <div class="message" style={{ paddingTop: `${state.insets.top + 40}px`, padding: '24px' }} onPointerDown={event => press(event, { onTap: () => call({ type: 'openSettings' }) })}>
        The grid data cannot be read: {result.message}. Restore a backup in the launcher settings, or fix the layout with the remote control.
      </div>
    );
  }
  return <Grid state={state} data={result.data} />;
}

function Grid({ state, data }: { state: LauncherState; data: LauncherData }) {
  const size = useWindowSize();
  const m = useMemo(() => metrics(data.grid, size.width, size.height, state.insets), [data.grid, size, state.insets]);
  const apps = useApps(state.apps);
  const items = data.panes[state.paneId]?.items ?? EMPTY;
  const layout: Layout = useMemo(() => ({ items, dock: data.dock }), [items, data.dock]);
  const gridSize = { columns: data.grid.columns, rows: data.grid.rows };
  const locked = data.grid.lockLayout;
  const geometry = useMemo(() => overlayGeometry(size.width, size.height, state.insets, data.grid.iconSize), [size, state.insets, data.grid.iconSize]);

  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; w: number; h: number } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [gesturesFor, setGesturesFor] = useState<GestureTarget | null>(null);
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  /** The icon size bar: the app and the scale that shows while the slider moves. */
  const [scaling, setScaling] = useState<{ target: ScaleTarget; scale: number } | null>(null);
  const [held, setHeld] = useState(false);
  const [drag, setDragState] = useState<Drag | null>(null);
  /** The tile that just landed: it shows at its new place at once, without sliding there. */
  const [landed, setLanded] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const ghostAt = useRef<Point>({ x: 0, y: 0 });
  const dwellTimer = useRef(0);
  const overlayPage = useRef(0);
  const lastTap = useRef(0);
  const tapTimer = useRef(0);

  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  // Press handlers live as long as one press. They read the newest values from here, never from an old render.
  const live = useRef({ m, layout, data, apps, gridSize, geometry, openFolder, paneId: state.paneId });
  live.current = { m, layout, data, apps, gridSize, geometry, openFolder, paneId: state.paneId };

  const layer = menu !== null || openFolder !== null || resizing !== null || scaling !== null || sheet || gesturesFor !== null || recentsOpen || searchOpen;
  const hold = openFolder !== null || resizing !== null || scaling !== null || sheet || gesturesFor !== null || recentsOpen || searchOpen || held || drag !== null;
  useEffect(() => {
    call({ type: 'holdPager', hold });
  }, [hold]);
  useEffect(() => {
    call({ type: 'backLayer', open: layer });
  }, [layer]);

  const closeAll = () => {
    setMenu(null);
    setOpenFolder(null);
    setResizing(null);
    setScaling(null);
    setSheet(false);
    setGesturesFor(null);
    setRecentsOpen(false);
    setSearchOpen(false);
  };

  // --- Actions (actions.ts) -----------------------------------------------------------------------------------

  const gridMenu = (at: Point): MenuRequest => ({
    anchor: { x: at.x, y: at.y, width: 0, height: 0 },
    entries: [
      { label: 'Grid settings', icon: 'grid' as const, run: () => setSheet(true) },
      { label: 'Gestures…', icon: 'gestures' as const, run: () => setGesturesFor({ kind: 'global' }) },
      ...(locked ? [] : [{ label: 'Add recent apps', icon: 'recents' as const, run: addRecentsRow }]),
      { label: 'Launcher settings', icon: 'settings' as const, run: () => call({ type: 'openSettings' }) },
      { label: 'Wallpaper', icon: 'wallpaper' as const, run: () => call({ type: 'pickWallpaper' }) },
    ],
  });

  const pageActions = {
    openFolder: (itemId: string) => {
      const folder = live.current.layout.items.find(item => item.id === itemId);
      if (folder?.tile.kind !== 'folder') {
        notify('That folder is not on this grid any more. Change the gesture.');
        return;
      }
      setMenu(null);
      setOpenFolder(itemId);
    },
    openGridMenu: () => setMenu(gridMenu({ x: innerWidth / 2, y: innerHeight / 2 })),
    openRecents: () => {
      setMenu(null);
      setRecentsOpen(true);
    },
    openSearch: () => {
      closeAll();
      setSearchOpen(true);
    },
  };

  function addRecentsRow() {
    const current = live.current;
    const next = addRecents(current.layout.items, current.gridSize);
    if (next === null) {
      notify('The grid has no free row. Make room first.');
      return;
    }
    save({ ...current.layout, items: next });
  }

  const run = (action: Action, from: Element | null = null) => runAction(action, live.current.data, pageActions, from);
  // Launcher events arrive outside of rendering: they run the newest `run`.
  const runLive = useRef(run);
  runLive.current = run;

  const gesturesOf = (target: GestureTarget): ItemGestures | undefined => {
    const current = live.current;
    if (target.kind === 'item') {
      return current.layout.items.find(item => item.id === target.itemId)?.gestures;
    }
    return target.kind === 'dock' ? current.data.dockGestures[target.packageName] : undefined;
  };

  const saveItemGestures = (target: Exclude<GestureTarget, { kind: 'global' }>, gestures: ItemGestures | undefined) => {
    const current = live.current;
    if (target.kind === 'item') {
      save({ ...current.layout, items: current.layout.items.map(item => (item.id === target.itemId ? itemWithGestures(item, gestures) : item)) });
      return;
    }
    const next = { ...current.data.dockGestures };
    delete next[target.packageName];
    setData({ [KEYS.dockGestures]: toJson(gestures === undefined ? next : { ...next, [target.packageName]: gestures }) });
  };

  useEffect(
    () =>
      onCommand(command => {
        if (command.type === 'swipe') {
          // The launcher sends it only when no layer holds the pager.
          runLive.current(live.current.data.gestures[SWIPE_TRIGGERS[command.direction]]);
          return;
        }
        if (command.type !== 'back') {
          closeAll();
          const self = state.panes.find(pane => pane.id === state.paneId);
          if (command.type === 'home' && command.again && self?.x === 0 && self.y === 0) {
            runLive.current(live.current.data.gestures.home);
          }
          return;
        }
        // Back closes the top layer only.
        if (menu !== null) {
          setMenu(null);
        } else if (searchOpen) {
          setSearchOpen(false);
        } else if (recentsOpen) {
          setRecentsOpen(false);
        } else if (gesturesFor !== null) {
          setGesturesFor(null);
        } else if (sheet) {
          setSheet(false);
        } else if (resizing !== null) {
          setResizing(null);
        } else if (scaling !== null) {
          setScaling(null);
        } else {
          setOpenFolder(null);
        }
      }),
    [menu, sheet, resizing, scaling, gesturesFor, recentsOpen, searchOpen, state.panes, state.paneId],
  );

  const dragging = drag !== null;
  // The ghost follows the finger outside of rendering; place it once when it appears.
  useLayoutEffect(() => {
    if (dragging && ghostRef.current !== null) {
      ghostRef.current.style.transform = translate(ghostAt.current.x, ghostAt.current.y);
    }
  }, [dragging]);

  useEffect(() => {
    if (landed === null) {
      return;
    }
    const frame = requestAnimationFrame(() => setLanded(null));
    return () => cancelAnimationFrame(frame);
  }, [landed]);

  const save = (next: Layout) => {
    const current = live.current;
    savePane(current.paneId, { items: next.items }, next.dock === current.layout.dock ? undefined : next.dock);
  };

  const saveWithUndo = (next: Layout, what: string) => {
    const before = live.current.layout;
    save(next);
    notify(`Removed ${what}`, { label: 'Undo', run: () => save(before) }, 5000);
  };

  const labelOf = (packageName: string) => live.current.apps.get(packageName)?.label ?? packageName;
  const badgeOf = (packageNames: ReadonlyArray<string>) => badgeFor(state.notifications, data.grid.notificationDots, packageNames);
  const tileName = (tile: Tile): string => {
    switch (tile.kind) {
      case 'app':
        return labelOf(tile.packageName);
      case 'folder':
        return `Folder ${tile.name}`;
      case 'recents':
        return RECENTS_NAME;
      case 'widget':
        return WIDGET_NAME;
      case 'shortcut':
      case 'contact':
      case 'link':
        return tile.label;
    }
  };

  // --- Drag and drop ------------------------------------------------------------------------------------------

  /** True when the point is on the open folder that the drag started in. */
  const onOverlay = (at: Point, current: Drag): boolean => {
    if (current.source.from !== 'folder') {
      return false;
    }
    const folderId = current.source.folderId;
    const folder = live.current.layout.items.find(item => item.id === folderId);
    const count = folder?.tile.kind === 'folder' ? folder.tile.apps.length : 1;
    return insideOverlay(live.current.geometry, overlayRows(count, overlayPage.current), at.x, at.y);
  };

  const findTarget = (at: Point, current: Drag): Target | null => {
    const { m: mm, layout: lay, data: d, geometry: g } = live.current;
    const { x, y } = at;
    const packageName = packageOf(current.source);
    if (current.fromOverlay && !current.leftOverlay && current.source.from === 'folder' && onOverlay(at, current)) {
      const folderId = current.source.folderId;
      const folder = lay.items.find(item => item.id === folderId);
      const count = folder?.tile.kind === 'folder' ? folder.tile.apps.length : 1;
      return { kind: 'folder', index: overlayIndex(g, overlayPage.current, count, x, y) };
    }
    if (y < mm.zoneH) {
      if (packageName === null) {
        return { kind: 'remove' };
      }
      const third = mm.width / 3;
      return x < third ? { kind: 'remove' } : x < third * 2 ? { kind: 'info' } : { kind: 'uninstall' };
    }
    return gridTarget(mm, lay, d.grid, current.source, current.offset, at);
  };

  const previewFor = (target: Target | null, current: Drag): Layout | null => {
    if (target === null || target.kind === 'info' || target.kind === 'uninstall') {
      return null;
    }
    const { layout: lay, gridSize: grid, data: d } = live.current;
    return applyDrop(lay, current.source, target, grid, d.grid.columns);
  };

  /** True when the drop moves tiles other than the dragged one: those wait for the finger to rest. */
  const movesOthers = (preview: Layout | null, current: Drag): boolean => {
    if (preview === null) {
      return false;
    }
    const before = new Map(live.current.layout.items.map(item => [item.id, item]));
    const draggedId = current.source.from === 'grid' ? current.source.item.id : null;
    return preview.items.some(item => {
      const old = before.get(item.id);
      return old !== undefined && item.id !== draggedId && (old.col !== item.col || old.row !== item.row);
    });
  };

  const retarget = (at: Point, current: Drag) => {
    let next = current;
    if (current.fromOverlay && !current.leftOverlay && !onOverlay(at, current)) {
      next = { ...next, leftOverlay: true };
    }
    const target = findTarget(at, next);
    if (targetKey(target) === targetKey(next.target) && next === current) {
      return;
    }
    const preview = previewFor(target, next);
    const waits = target?.kind === 'cell' && movesOthers(preview, next);
    if (target?.kind === 'merge' || target?.kind === 'dock') {
      call({ type: 'haptic', kind: 'tick' });
    }
    clearTimeout(dwellTimer.current);
    setDrag({ ...next, target, preview, settled: !waits });
    if (waits) {
      dwellTimer.current = window.setTimeout(() => {
        const latest = dragRef.current;
        if (latest !== null && targetKey(latest.target) === targetKey(target)) {
          setDrag({ ...latest, settled: true });
        }
      }, DWELL_MS);
    }
  };

  const startDrag = (source: DragSource, element: Element, start: Point, now: Point) => {
    const box = rectOf(element);
    const fromOverlay = source.from === 'folder' && live.current.openFolder === source.folderId;
    const offset = { x: start.x - box.x, y: start.y - box.y };
    ghostAt.current = { x: now.x - offset.x, y: now.y - offset.y };
    setMenu(null);
    const first: Drag = { source, box, offset, fromOverlay, leftOverlay: false, target: null, preview: null, settled: true };
    setDrag(first);
    retarget(now, first);
  };

  const moveDrag = (now: Point) => {
    const current = dragRef.current;
    if (current === null) {
      return;
    }
    ghostAt.current = { x: now.x - current.offset.x, y: now.y - current.offset.y };
    if (ghostRef.current !== null) {
      ghostRef.current.style.transform = translate(ghostAt.current.x, ghostAt.current.y);
    }
    retarget(now, current);
  };

  const endDrag = (now: Point, cancelled: boolean) => {
    const current = dragRef.current;
    clearTimeout(dwellTimer.current);
    setDrag(null);
    setHeld(false);
    if (current === null) {
      return;
    }
    const leftOverlay = current.leftOverlay || (current.fromOverlay && !onOverlay(now, current));
    if (current.fromOverlay && leftOverlay) {
      setOpenFolder(null);
    }
    if (cancelled) {
      return;
    }
    const target = findTarget(now, { ...current, leftOverlay });
    const packageName = packageOf(current.source);
    if (target === null) {
      return;
    }
    if (target.kind === 'info' || target.kind === 'uninstall') {
      if (packageName !== null) {
        call({ type: target.kind === 'info' ? 'appInfo' : 'uninstall', packageName });
      }
      return;
    }
    const next = previewFor(target, current);
    if (next === null) {
      return;
    }
    call({ type: 'haptic', kind: 'drop' });
    if (current.source.from === 'grid') {
      setLanded(current.source.item.id);
    }
    if (next === live.current.layout) {
      return;
    }
    if (target.kind === 'remove') {
      saveWithUndo(next, packageName === null ? 'folder' : labelOf(packageName));
    } else {
      save(next);
    }
  };

  // --- Presses ------------------------------------------------------------------------------------------------

  /** A long press: haptic, the pager holds, and the menu shows. Returns whether the tile can drag. */
  const longPress = (request: MenuRequest): boolean => {
    call({ type: 'haptic', kind: 'pick' });
    setHeld(true);
    setMenu(request);
    return !locked;
  };

  const dragHandlers = (source: DragSource, element: Element) => ({
    onDragStart: (start: Point, now: Point) => startDrag(source, element, start, now),
    onDragMove: moveDrag,
    onDragEnd: endDrag,
    onRelease: () => setHeld(false),
  });

  /** The press handlers of a trigger with a gesture; `own` runs without one. */
  const withGestures = (gestures: ItemGestures | undefined, element: HTMLElement, own: { onTap: () => void; onLongPress: () => boolean }) => {
    const icon = () => element.querySelector('.icon, .icon-letter');
    return {
      onTap: () => (gestures?.tap === undefined ? own.onTap() : run(gestures.tap, icon())),
      onLongPress: () => {
        if (gestures?.longPress === undefined) {
          return own.onLongPress();
        }
        call({ type: 'haptic', kind: 'pick' });
        setHeld(true);
        run(gestures.longPress, icon());
        return !locked;
      },
      ...(gestures?.swipeUp === undefined && gestures?.swipeDown === undefined
        ? {}
        : {
            onSwipe: (direction: 'up' | 'down') => {
              const action = direction === 'up' ? gestures?.swipeUp : gestures?.swipeDown;
              if (action !== undefined) {
                run(action, icon());
              }
            },
          }),
    };
  };

  /** The stored icon scale of a grid app or a dock app. */
  const storedScale = (target: ScaleTarget): number => {
    const current = live.current;
    if (target.kind === 'dock') {
      return current.data.dockIconScales[target.packageName] ?? 1;
    }
    return current.layout.items.find(item => item.id === target.itemId)?.iconScale ?? 1;
  };

  /** The scale that shows: the slider's while the bar is open for this app, else the stored one. */
  const shownScale = (target: ScaleTarget): number => {
    if (scaling !== null && sameTarget(scaling.target, target)) {
      return scaling.scale;
    }
    return target.kind === 'dock' ? data.dockIconScales[target.packageName] ?? 1 : items.find(item => item.id === target.itemId)?.iconScale ?? 1;
  };

  const saveScale = (target: ScaleTarget, value: number) => {
    const scale = roundScale(value);
    const current = live.current;
    if (target.kind === 'item') {
      save({ ...current.layout, items: current.layout.items.map(item => (item.id === target.itemId ? withIconScale(item, scale) : item)) });
      return;
    }
    const next = { ...current.data.dockIconScales };
    delete next[target.packageName];
    setData({ [KEYS.dockIconScales]: toJson(scale === 1 ? next : { ...next, [target.packageName]: scale }) });
  };

  /** Away from the app: at the bottom for an app in the top half of the grid, else at the top (a dock app). */
  const scaleBarAt = (target: ScaleTarget): { top: number } | { bottom: number } => {
    const row = target.kind === 'item' ? items.find(item => item.id === target.itemId)?.row : undefined;
    return row !== undefined && row < data.grid.rows / 2 ? { bottom: m.height - m.dockTop + 8 } : { top: state.insets.top + 8 };
  };

  const scaleEntry = (target: ScaleTarget) => ({ label: 'Icon size…', icon: 'iconSize' as const, run: () => setScaling({ target, scale: storedScale(target) }) });

  const gesturesEntry = (target: Exclude<GestureTarget, { kind: 'global' }>) => ({ label: 'Gestures…', icon: 'gestures' as const, run: () => setGesturesFor(target) });

  const removeEntry = (item: GridItem, what: string) => ({
    label: isIconTile(item.tile) ? 'Remove' : `Remove ${REMOVE_WHAT[item.tile.kind]}`,
    danger: !isIconTile(item.tile),
    icon: 'remove' as const,
    run: () => saveWithUndo({ ...live.current.layout, items: removeItem(live.current.layout.items, item.id) }, what),
  });

  /** The menu of a long press on a grid item. */
  const itemMenu = (item: GridItem, element: HTMLElement): MenuRequest => {
    const tile = item.tile;
    const gestures = gesturesEntry({ kind: 'item', itemId: item.id });
    const resize = { label: 'Resize', icon: 'resize' as const, run: () => setResizing({ id: item.id, w: item.w, h: item.h }) };
    switch (tile.kind) {
      case 'app':
        return {
          anchor: rectOf(element),
          shortcutsOf: tile.packageName,
          entries: [...(locked ? [] : [removeEntry(item, labelOf(tile.packageName)), scaleEntry({ kind: 'item', itemId: item.id })]), gestures, ...appEntries(tile.packageName)],
        };
      case 'folder': {
        const cover = coverApp(item.gestures);
        return {
          anchor: rectOf(element),
          title: tile.name,
          entries: [
            { label: 'Open', icon: 'open' as const, run: () => setOpenFolder(item.id) },
            gestures,
            cover === null
              ? { label: 'Show as its first app', icon: 'cover' as const, run: () => saveItemGestures({ kind: 'item', itemId: item.id }, coverGestures(item.id, tile.apps[0], item.gestures)) }
              : { label: 'Show as a folder', icon: 'open' as const, run: () => saveItemGestures({ kind: 'item', itemId: item.id }, withGesture(withGesture(item.gestures, 'tap', null), 'swipeUp', null)) },
            ...(locked
              ? []
              : [
                  resize,
                  ...(item.w * item.h > 1
                    ? FOLDER_OVERFLOWS.map(overflow => ({
                        label: OVERFLOW_LABELS[overflow],
                        ...(tile.overflow === overflow ? { icon: 'check' as const } : {}),
                        run: () => save({ ...live.current.layout, items: updateFolder(live.current.layout.items, item.id, folder => ({ ...folder, overflow })) }),
                      }))
                    : []),
                  removeEntry(item, `folder ${tile.name}`),
                ]),
          ],
        };
      }
      case 'recents':
        return {
          anchor: rectOf(element),
          title: RECENTS_NAME,
          entries: [gestures, { label: 'Usage access…', icon: 'recents' as const, run: allowUsageAccess }, ...(locked ? [] : [resize, removeEntry(item, RECENTS_NAME)])],
        };
      case 'widget':
        return { anchor: rectOf(element), title: WIDGET_NAME, entries: [gestures, ...(locked ? [] : [resize, removeEntry(item, WIDGET_NAME)])] };
      case 'shortcut':
      case 'contact':
      case 'link':
        return { anchor: rectOf(element), title: tile.label, entries: [...(locked ? [] : [removeEntry(item, tile.label)]), gestures] };
    }
  };

  /** A tap on a grid item without a tap gesture. A tap on a recent app goes to that app (pressRecentApp). */
  const itemTap = (item: GridItem, element: HTMLElement) => {
    const tile = item.tile;
    switch (tile.kind) {
      case 'app':
        launch(live.current.data, tile.packageName, element.querySelector('.icon, .icon-letter'));
        return;
      case 'folder':
        setOpenFolder(item.id);
        return;
      case 'shortcut':
        call({ type: 'startShortcut', packageName: tile.packageName, shortcutId: tile.shortcutId });
        return;
      case 'contact':
        call({ type: 'openContact', key: tile.lookupKey });
        return;
      case 'link':
        call({ type: 'openLinkTile', itemId: item.id });
        return;
      case 'recents':
      case 'widget':
        return;
    }
  };

  const pressItem = (item: GridItem) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    press(event, {
      ...withGestures(item.gestures, element, {
        onTap: () => itemTap(item, element),
        onLongPress: () => longPress(itemMenu(item, element)),
      }),
      ...dragHandlers({ from: 'grid', item }, element),
    });
  };

  /**
   * An app of the recent apps. On the grid (`item`), a long press shows the app's menu and the tile's menu, and a drag
   * moves the whole tile. In the sheet, a drag carries a copy of the app to the grid or the dock, like an app from the
   * app list.
   */
  const pressRecentApp = (packageName: string, item?: GridItem) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    const tileElement = element.closest('.recents');
    const own = {
      onTap: () => {
        setRecentsOpen(false);
        launch(live.current.data, packageName, element.querySelector('.icon, .icon-letter'));
      },
      onLongPress: () => {
        setRecentsOpen(false);
        const tileEntries = item === undefined || !(tileElement instanceof HTMLElement) ? [] : itemMenu(item, tileElement).entries;
        return longPress({ anchor: rectOf(element), title: labelOf(packageName), shortcutsOf: packageName, entries: [...appEntries(packageName), ...tileEntries] });
      },
    };
    if (item === undefined || !(tileElement instanceof HTMLElement)) {
      press(event, { ...own, ...dragHandlers({ from: 'list', packageName }, element) });
      return;
    }
    press(event, { ...withGestures(item.gestures, tileElement, own), ...dragHandlers({ from: 'grid', item }, tileElement) });
  };

  const pressFolderApp = (folderId: string, packageName: string) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    // An app inside a folder tile on the grid takes the folder's swipes, so the whole folder answers them.
    const folderGestures = live.current.openFolder === folderId ? undefined : live.current.layout.items.find(item => item.id === folderId)?.gestures;
    const { onSwipe } = withGestures(folderGestures === undefined ? undefined : { swipeUp: folderGestures.swipeUp, swipeDown: folderGestures.swipeDown }, element, {
      onTap: () => undefined,
      onLongPress: () => false,
    });
    press(event, {
      ...(onSwipe === undefined ? {} : { onSwipe }),
      onTap: () => {
        setOpenFolder(null);
        launch(live.current.data, packageName, element.querySelector('.icon, .icon-letter'));
      },
      onLongPress: () =>
        longPress({
          anchor: rectOf(element),
          shortcutsOf: packageName,
          entries: [
            ...(locked
              ? []
              : [{ label: 'Remove from folder', icon: 'remove' as const, run: () => saveWithUndo({ ...live.current.layout, items: removeFromFolder(live.current.layout.items, folderId, packageName) }, labelOf(packageName)) }]),
            ...appEntries(packageName),
          ],
        }),
      ...dragHandlers({ from: 'folder', folderId, packageName }, element),
    });
  };

  const pressDockApp = (packageName: string) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    press(event, {
      ...withGestures(live.current.data.dockGestures[packageName], element, {
        onTap: () => launch(live.current.data, packageName, element.querySelector('.icon, .icon-letter')),
        onLongPress: () =>
          longPress({
            anchor: rectOf(element),
            shortcutsOf: packageName,
            entries: [
              ...(locked
                ? []
                : [
                    { label: 'Remove from dock', icon: 'remove' as const, run: () => saveWithUndo({ ...live.current.layout, dock: live.current.layout.dock.filter(name => name !== packageName) }, labelOf(packageName)) },
                    scaleEntry({ kind: 'dock', packageName }),
                  ]),
              gesturesEntry({ kind: 'dock', packageName }),
              ...appEntries(packageName),
            ],
          }),
      }),
      ...dragHandlers({ from: 'dock', packageName }, element),
    });
  };

  const pressEmpty = (event: PointerEvent) =>
    press(event, {
      onTap: () => {
        if (layer) {
          closeAll();
          return;
        }
        const { tap: single, doubleTap } = live.current.data.gestures;
        if (doubleTap.kind === 'none') {
          run(single);
          return;
        }
        const now = Date.now();
        if (now - lastTap.current < DOUBLE_TAP_MS) {
          lastTap.current = 0;
          clearTimeout(tapTimer.current);
          run(doubleTap);
          return;
        }
        lastTap.current = now;
        // A single tap waits for a second one only when it has an action of its own.
        if (single.kind !== 'none') {
          tapTimer.current = window.setTimeout(() => run(live.current.data.gestures.tap), DOUBLE_TAP_MS);
        }
      },
      onLongPress: at => {
        call({ type: 'haptic', kind: 'pick' });
        setMenu(gridMenu(at));
        return false;
      },
    });

  // --- Resize -------------------------------------------------------------------------------------------------

  const resizeStart = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const resizeHandle = {
    onPointerDown: (event: PointerEvent) => {
      event.stopPropagation();
      if (resizing === null) {
        return;
      }
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      resizeStart.current = { x: event.clientX, y: event.clientY, w: resizing.w, h: resizing.h };
    },
    onPointerMove: (event: PointerEvent) => {
      const start = resizeStart.current;
      if (start === null || resizing === null) {
        return;
      }
      const w = Math.max(1, Math.round((start.w * m.cellW + event.clientX - start.x) / m.cellW));
      const h = Math.max(1, Math.round((start.h * m.cellH + event.clientY - start.y) / m.cellH));
      if (w !== resizing.w || h !== resizing.h) {
        call({ type: 'haptic', kind: 'tick' });
        setResizing({ ...resizing, w, h });
      }
    },
    onPointerUp: () => {
      resizeStart.current = null;
      if (resizing === null) {
        return;
      }
      const resized = resizeItem(items, resizing.id, resizing.w, resizing.h, gridSize);
      if (resized !== null) {
        save({ ...layout, items: resized });
        return;
      }
      // The new size covers another tile or leaves the grid: back to the stored size.
      const item = items.find(candidate => candidate.id === resizing.id);
      if (item !== undefined) {
        setResizing({ ...resizing, w: item.w, h: item.h });
      }
    },
  };

  // --- Gestures sheet -----------------------------------------------------------------------------------------

  const folderName = (itemId: string) => {
    const tile = items.find(item => item.id === itemId)?.tile;
    return tile?.kind === 'folder' ? tile.name : null;
  };
  const sources: PickerSources = {
    apps: state.apps,
    panes: state.panes,
    folders: items.flatMap(item => (item.tile.kind === 'folder' ? [{ id: item.id, name: item.tile.name }] : [])),
    names: { app: labelOf, folder: folderName },
  };

  /** Items of this grid and the dock with gestures of their own, to find and reset them (a long press can hide the menu). */
  const customised = [
    ...items.flatMap(item =>
      item.gestures === undefined ? [] : [{ key: item.id, name: tileName(item.tile), target: { kind: 'item', itemId: item.id } as const }],
    ),
    ...Object.keys(data.dockGestures).map(packageName => ({ key: `dock:${packageName}`, name: `${labelOf(packageName)} (dock)`, target: { kind: 'dock', packageName } as const })),
  ];

  const renderGestures = (target: GestureTarget) => {
    const close = () => setGesturesFor(null);
    if (target.kind === 'global') {
      return (
        <GesturesSheet
          title="Gestures"
          triggers={GLOBAL_TRIGGERS}
          bound={data.gestures}
          sources={sources}
          bottom={state.insets.bottom}
          onClose={close}
          onChange={(trigger, action) => setData({ [KEYS.gestures]: toJson({ ...data.gestures, [trigger]: action ?? { kind: 'none' } }) })}
          footer={
            <>
              <div class="row-detail">Swipes count where the map has no pane in that direction. Items with their own gestures:</div>
              {customised.length === 0 && <div class="row-detail">None.</div>}
              {customised.map(entry => (
                <div key={entry.key} class="row">
                  <span class="row-label">{entry.name}</span>
                  <button class="row-button" onPointerDown={event => press(event, { onTap: () => setGesturesFor(entry.target) })}>
                    Edit
                  </button>
                  <button class="row-button" onPointerDown={event => press(event, { onTap: () => saveItemGestures(entry.target, undefined) })}>
                    Reset
                  </button>
                </div>
              ))}
            </>
          }
        />
      );
    }
    const item = target.kind === 'item' ? items.find(candidate => candidate.id === target.itemId) : undefined;
    if (target.kind === 'item' && item === undefined) {
      return null;
    }
    const name = item === undefined ? labelOf(target.kind === 'dock' ? target.packageName : '') : item.tile.kind === 'folder' ? item.tile.name : tileName(item.tile);
    return (
      <GesturesSheet
        title={`Gestures of ${name}`}
        triggers={ITEM_TRIGGERS}
        bound={gesturesOf(target) ?? {}}
        ownBehaviour={OWN_BEHAVIOUR[item?.tile.kind ?? 'app']}
        sources={sources}
        bottom={state.insets.bottom}
        onClose={close}
        onChange={(trigger, action) => saveItemGestures(target, withGesture(gesturesOf(target), trigger, action))}
      />
    );
  };

  // --- Render -------------------------------------------------------------------------------------------------

  const draggedId = drag?.source.from === 'grid' ? drag.source.item.id : null;
  const draggedPackage = drag === null ? null : packageOf(drag.source);
  const showPreview = drag !== null && drag.settled && drag.preview !== null && drag.target?.kind === 'cell';
  const previewAt = new Map(showPreview && drag?.preview ? drag.preview.items.map(item => [item.id, item]) : []);
  // The dragged dock app keeps its element until the drag ends: the touch belongs to it (press.ts).
  const previewDock = drag?.preview?.dock ?? layout.dock;
  const dockShown = drag?.source.from === 'dock' && !previewDock.includes(drag.source.packageName) ? [...previewDock, drag.source.packageName] : previewDock;
  const dockCount = previewDock.length;
  const folderOpen = openFolder === null ? undefined : items.find(item => item.id === openFolder);
  const previewFolder = drag?.target?.kind === 'folder' ? drag.preview?.items.find(item => item.id === openFolder) : undefined;
  const folderOrder =
    previewFolder?.tile.kind === 'folder' ? previewFolder.tile.apps : folderOpen?.tile.kind === 'folder' ? folderOpen.tile.apps : [];
  const target = drag?.target ?? null;
  const ghostIcon =
    drag?.source.from === 'grid'
      ? scaledIcon(m.iconSize, drag.source.item.iconScale ?? 1, m.cellW, m.cellH, false).size
      : drag?.source.from === 'dock'
        ? scaledIcon(m.iconSize, data.dockIconScales[drag.source.packageName] ?? 1, m.cellW, m.dockH, false).size
        : m.iconSize;
  const zoneLabel = drag?.source.from === 'folder' ? 'Remove from folder' : drag?.source.from === 'dock' ? 'Remove from dock' : 'Remove';

  return (
    <div style={{ position: 'fixed', inset: 0 }} onPointerDown={pressEmpty}>
      {items.map(item => {
        const at = item.id === draggedId ? item : previewAt.get(item.id) ?? item;
        const isResizing = resizing?.id === item.id;
        const w = isResizing ? resizing.w : item.w;
        const h = isResizing ? resizing.h : item.h;
        const box = cellBox(m, { ...at, w, h });
        const tile = item.tile;
        return (
          <div
            key={item.id}
            class={`item${item.id === draggedId ? ' lifted' : ''}${item.id === landed ? ' no-anim' : ''}`}
            style={{ transform: translate(box.x, box.y), width: `${box.width}px`, height: `${box.height}px` }}
          >
            {tile.kind === 'app' ? (
              (() => {
                const icon = scaledIcon(m.iconSize, shownScale({ kind: 'item', itemId: item.id }), box.width, box.height, data.grid.showLabels);
                return (
                  <div class="tile press" onPointerDown={pressItem(item)} aria-label={labelOf(tile.packageName)} data-florb-swipe={boundSwipes(item.gestures) || undefined}>
                    <Icon app={apps.get(tile.packageName)} size={icon.size} shape={data.grid.iconShape} badge={badgeOf([tile.packageName])} />
                    {icon.label && <div class="label">{labelOf(tile.packageName)}</div>}
                  </div>
                );
              })()
            ) : tile.kind === 'recents' ? (
              <RecentsTile
                w={w}
                h={h}
                entries={recentApps(state.recents, apps, w * h)}
                access={state.recents.access}
                grid={data.grid}
                iconSize={m.iconSize}
                swipes={boundSwipes(item.gestures)}
                pressTile={pressItem(item)}
                pressApp={packageName => pressRecentApp(packageName, item)}
                badgeOf={badgeOf}
                pressAllow={event => {
                  // The event has no currentTarget any more at the long press: keep the element now.
                  const element = event.currentTarget as HTMLElement;
                  press(event, { onTap: allowUsageAccess, onLongPress: () => longPress(itemMenu(item, element)), ...dragHandlers({ from: 'grid', item }, element) });
                }}
              />
            ) : tile.kind === 'widget' ? (
              <div class="tile widget press" onPointerDown={pressItem(item)} aria-label={WIDGET_NAME} data-florb-swipe={boundSwipes(item.gestures) || undefined}>
                <WidgetFrame src={widgetTileSrc(state.paneId, item.id, tile.widget)} title={WIDGET_NAME} />
              </div>
            ) : isIconTile(tile) ? (
              (() => {
                const icon = scaledIcon(m.iconSize, 1, box.width, box.height, data.grid.showLabels);
                return (
                  <div class="tile press" onPointerDown={pressItem(item)} aria-label={tile.label} data-florb-swipe={boundSwipes(item.gestures) || undefined}>
                    <TileIcon tile={tile} apps={apps} size={icon.size} shape={data.grid.iconShape} privateImages />
                    {icon.label && <div class="label">{tile.label}</div>}
                  </div>
                );
              })()
            ) : (
              <FolderTile
                tile={tile}
                w={w}
                h={h}
                apps={apps}
                grid={data.grid}
                iconSize={m.iconSize}
                cellW={m.cellW}
                cellH={m.cellH}
                hidden={drag?.source.from === 'folder' && drag.source.folderId === item.id ? drag.source.packageName : null}
                cover={coverApp(item.gestures)}
                swipes={boundSwipes(item.gestures)}
                pressFolder={pressItem(item)}
                pressApp={packageName => pressFolderApp(item.id, packageName)}
                badgeOf={badgeOf}
              />
            )}
          </div>
        );
      })}

      {target?.kind === 'cell' &&
        (() => {
          const { w, h } = drag === null ? { w: 1, h: 1 } : sizeOf(drag.source);
          const box = cellBox(m, { col: target.col, row: target.row, w, h });
          return (
            <div
              class={`drop-slot${drag?.preview === null ? ' blocked' : ''}`}
              style={{ transform: translate(box.x + 4, box.y + 4), width: `${box.width - 8}px`, height: `${box.height - 8}px` }}
            />
          );
        })()}
      {target?.kind === 'merge' &&
        (() => {
          const onto = items.find(item => item.id === target.itemId);
          if (onto === undefined) {
            return null;
          }
          const box = cellBox(m, onto);
          return <div class="drop-slot merge" style={{ transform: translate(box.x + 2, box.y + 2), width: `${box.width - 4}px`, height: `${box.height - 4}px` }} />;
        })()}

      {data.grid.dockEnabled && (
        <div class="dock" style={{ top: `${m.dockTop}px`, height: `${m.dockH}px` }}>
          {dockShown.map((packageName, index) => (
            <div
              key={packageName}
              class="dock-slot"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                height: '100%',
                width: `${m.cellW}px`,
                transform: translate(dockSlotX(m, dockCount, Math.min(index, dockCount)), 0),
                opacity: packageName === draggedPackage ? 0 : 1,
              }}
            >
              <div class="press" onPointerDown={pressDockApp(packageName)} aria-label={labelOf(packageName)} data-florb-swipe={boundSwipes(data.dockGestures[packageName]) || undefined}>
                <Icon app={apps.get(packageName)} size={scaledIcon(m.iconSize, shownScale({ kind: 'dock', packageName }), m.cellW, m.dockH, false).size} shape={data.grid.iconShape} badge={badgeOf([packageName])} />
              </div>
            </div>
          ))}
        </div>
      )}

      {resizing !== null &&
        (() => {
          const item = items.find(candidate => candidate.id === resizing.id);
          if (item === undefined) {
            return null;
          }
          const box = cellBox(m, { ...item, w: resizing.w, h: resizing.h });
          // The frame follows the folder box (not its name), or the tile. The handle's arc sits just outside the frame's
          // bottom-right corner; its touch area is RESIZE_HIT pixels square around that corner, kept on the screen.
          const frame = item.tile.kind === 'folder' ? folderBox(box, m, data.grid.showLabels) : { x: box.x + 4, y: box.y + 4, width: box.width - 8, height: box.height - 8 };
          const handleX = Math.min(frame.x + frame.width - RESIZE_HIT / 2, m.width - RESIZE_HIT);
          const handleY = Math.min(frame.y + frame.height - RESIZE_HIT / 2, m.dockTop - RESIZE_HIT);
          return (
            <>
              <div class="resize-frame" style={{ transform: translate(frame.x, frame.y), width: `${frame.width}px`, height: `${frame.height}px` }} />
              <div class="resize-handle" style={{ transform: translate(handleX, handleY), width: `${RESIZE_HIT}px`, height: `${RESIZE_HIT}px` }} aria-label="Resize handle" {...resizeHandle} />
              <div class="hint" style={{ top: `${state.insets.top + 8}px` }}>
                <span>
                  {resizing.w} × {resizing.h} · drag the handle · tap outside when done
                </span>
              </div>
            </>
          );
        })()}

      {scaling !== null && (
        <IconScaleBar
          scale={scaling.scale}
          at={scaleBarAt(scaling.target)}
          onInput={scale => setScaling({ ...scaling, scale })}
          onCommit={scale => saveScale(scaling.target, scale)}
          onDone={() => setScaling(null)}
        />
      )}

      {folderOpen !== undefined && folderOpen.tile.kind === 'folder' && (
        <FolderOverlay
          tile={folderOpen.tile}
          order={folderOrder}
          apps={apps}
          grid={data.grid}
          geometry={geometry}
          locked={locked}
          hidden={drag?.source.from === 'folder' && drag.source.folderId === folderOpen.id ? drag.source.packageName : null}
          leaving={drag?.leftOverlay === true}
          onPage={pageIndex => {
            overlayPage.current = pageIndex;
          }}
          pressApp={packageName => pressFolderApp(folderOpen.id, packageName)}
          onClose={() => setOpenFolder(null)}
          onRename={name => save({ ...layout, items: updateFolder(items, folderOpen.id, folder => ({ ...folder, name })) })}
          badgeOf={badgeOf}
        />
      )}

      {drag !== null && !(drag.fromOverlay && !drag.leftOverlay) && (
        <div class="zones" style={{ height: `${m.zoneH}px` }}>
          <div class={`zone${target?.kind === 'remove' ? ' active' : ''}`}>
            <MenuIcon name="remove" />
            {zoneLabel}
          </div>
          {draggedPackage !== null && (
            <div class={`zone neutral${target?.kind === 'info' ? ' active' : ''}`}>
              <MenuIcon name="info" />
              App info
            </div>
          )}
          {draggedPackage !== null && (
            <div class={`zone${target?.kind === 'uninstall' ? ' active' : ''}`}>
              <MenuIcon name="uninstall" />
              Uninstall
            </div>
          )}
        </div>
      )}

      {drag !== null && (
        <div ref={ghostRef} class="ghost" style={{ width: `${drag.box.width}px`, height: `${drag.box.height}px` }}>
          {draggedPackage !== null ? (
            <Icon app={apps.get(draggedPackage)} size={ghostIcon * 1.08} shape={data.grid.iconShape} />
          ) : (
            <div class="folder-box" style={{ width: `${drag.box.width - 12}px`, height: `${drag.box.height - 12}px`, borderRadius: '24px' }} />
          )}
        </div>
      )}

      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {sheet && (
        <GridSettingsSheet
          data={data}
          bottom={state.insets.bottom}
          onClose={() => setSheet(false)}
          onGestures={() => {
            setSheet(false);
            setGesturesFor({ kind: 'global' });
          }}
        />
      )}
      {gesturesFor !== null && renderGestures(gesturesFor)}
      {recentsOpen && (
        <RecentsSheet
          entries={recentApps(state.recents, apps, data.grid.columns * 2)}
          access={state.recents.access}
          grid={data.grid}
          columns={data.grid.columns}
          bottom={state.insets.bottom}
          pressApp={packageName => pressRecentApp(packageName)}
          onAllow={allowUsageAccess}
          onClose={() => setRecentsOpen(false)}
          badgeOf={badgeOf}
        />
      )}
      {searchOpen && <SearchPanel state={state} data={data} overlay onDone={() => setSearchOpen(false)} />}
      <Notices above={m.dockH} />
    </div>
  );
}
