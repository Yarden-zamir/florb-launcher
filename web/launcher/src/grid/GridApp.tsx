import { applyTheme } from '../applyTheme';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  GLOBAL_TRIGGERS,
  ITEM_TRIGGERS,
  SWIPE_TRIGGERS,
  boundSwipes,
  withGesture,
  type Action,
  type ItemGestures,
  type ItemTrigger,
} from '../actions';
import { badgeFor } from '../badges';
import { ICON_SELECTOR, appEntries, launch, modeLocksGrid, openIconTile, saveGridSettings, savePane, useApps, useData } from '../data';
import { coverApp, firstApp, resolveFolderStyle, shownGestures, styleOf, withCover, withOwnStyle } from '../folderStyle';
import { focusNote, focusOf, hasRules, FOCUS_ACCESS_ALLOW, type FocusMode } from '../focus';
import { applyDrop, entryOf, iconTileOf, packageOf, reorderedTiles, sizeOf, type DragSource, type DropTarget, type Layout } from '../drop';
import { addDynamic, addGlance, addPortal, drawOrder, layered, portalSize, removeFromFolder, removeItem, resizeItem, tileApps, updateDynamic, withIconScale } from '../grid';
import { FOLDER_OVERFLOWS, KEYS, isFolder, isIconTile, newId, toJson, type AnyFolderTile, type DockEntry, type FolderOverflow, type FolderStyle, type GlanceTile, type GridItem, type IconTile, type LauncherData, type Tile, type TileKind } from '../model';
import { missingAccess, ruleApps } from '../rules/match';
import { RECENT_RULE, type Preset } from '../rules/presets';
import { withExclude, withPin, type AppRule } from '../rules/rule';
import { allTags, withAppTags } from '../rules/tags';
import { IconScaleBar, roundScale } from './IconScaleBar';
import { LONG_PRESS_MS, cancelPress, press, type Point } from '../press';
import type { Json, LauncherState } from '../protocol';
import { runAction } from '../runner';
import { call, notify, onCarry, onCommand, onPortalClaim, setData, useLauncher } from '../store';
import { GesturesSheet, type PickerSources } from '../ui/GesturesSheet';
import { TileIcon } from '../ui/TileIcon';
import { Menu, type MenuRequest } from '../ui/Menu';
import { MenuIcon } from '../ui/MenuIcon';
import { SearchPanel } from '../ui/SearchPanel';
import { Notices } from '../ui/Notices';
import { FolderOverlay } from './FolderOverlay';
import { insideOverlay, overlayEdge, overlayGeometry, overlayIndex, overlayRows, type Edge } from './overlayGeometry';
import { FolderTile } from './FolderTile';
import { FolderStyleSheet } from './FolderStyleSheet';
import { GridSettingsSheet } from './GridSettingsSheet';
import { NOTIFICATION_ACCESS_TEXT, USAGE_ACCESS_TEXT, phoneFacts, shortNote, slotsOf } from './dynamic';
import { PresetSheet } from './PresetSheet';
import { RuleSheet } from './RuleSheet';
import { TagsSheet } from './TagsSheet';
import type { Slot } from './FolderTile';
import { WidgetFrame } from '../ui/WidgetFrame';
import { GlanceSheet } from '../ui/GlanceSheet';
import { GlanceView, glanceTap } from '../ui/GlanceView';
import { widgetTileSrc } from '../widget';
import { cellAt, cellBox, dockIcon, dockSlotX, folderBox, folderRadius, iconRadius, metrics, scaledIcon, tileShape, translate, type Box, type Shape } from './metrics';
import { AddPaneSheet } from './AddPaneSheet';
import { usePortals, type PortalPlace } from './portals';
import { PortalTile } from './PortalTile';
import { gridTarget } from './target';

/** A drop target of the grid page: the layout targets, and the two drop zones that act on the app instead. */
type Target = DropTarget | { readonly kind: 'info' } | { readonly kind: 'uninstall' };

/** The open folder that takes the drop (README R24, R58). */
type InFolder = {
  readonly id: string;
  /**
   * The finger was inside the open folder: from then on, a move out of it leaves the folder. A folder that opens under
   * a drag (README R58) can open away from the finger; until the finger comes in, it stays open.
   */
  readonly entered: boolean;
};

type Drag = {
  readonly source: DragSource;
  /** Where the dragged tile sat when it was picked up, and where the finger held it. */
  readonly box: Box;
  readonly offset: Point;
  /** What the ghost shows, at its place when it was picked up (`tileShape`), and where the finger holds it. */
  readonly ghost: Shape;
  readonly ghostOffset: Point;
  /**
   * The open folder that takes the drop: the drag started in it, or it opened under the drag. Null on the grid: an open
   * folder or recent apps fade out, and close when the drag ends.
   */
  readonly inFolder: InFolder | null;
  readonly target: Target | null;
  /** The layout after a drop on `target`; null when the drop is not possible there. */
  readonly preview: Layout | null;
  /** Tiles make room only after the finger rests on a place for a moment, so a passing drag moves nothing. */
  readonly settled: boolean;
};

const EMPTY: ReadonlyArray<GridItem> = [];
/** A claim of a press (`portalClaim`) counts this long after the long press time: the claim comes through the phone. */
const CLAIM_SLACK_MS = 250;
const DWELL_MS = 220;
/** A drag that rests this long at a side edge of the open folder turns its page, and again after each such rest. */
const PAGE_TURN_MS = 500;
const DOUBLE_TAP_MS = 320;
/** What an item does on a trigger without a gesture. */
const OWN_BEHAVIOUR: Record<TileKind, Record<ItemTrigger, string>> = {
  app: { tap: 'Open the app', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  folder: { tap: 'Open the folder', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  dynamic: { tap: 'Open the folder', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  widget: { tap: 'Nothing', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  portal: { tap: 'The pane takes it', longPress: 'Menu', swipeUp: 'The pane takes it', swipeDown: 'The pane takes it' },
  shortcut: { tap: 'Start the shortcut', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  contact: { tap: 'Open the contact', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  link: { tap: 'Open the link', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
  glance: { tap: 'Open the part under the finger', longPress: 'Menu', swipeUp: 'Turn the page', swipeDown: 'Turn the page' },
};

/** The touch area of the resize handle: larger than the arc that shows, and at least 44 pixels. */
const RESIZE_HIT = 52;

/** The name of the recent apps that the action opens (actions.ts, the rule `RECENT_RULE`); a dynamic folder has its own name. */
const RECENTS_ACTION_NAME = 'Recent apps';
const WIDGET_NAME = 'Widget';
const GLANCE_NAME = 'At a Glance';

/** Opens Android's usage access settings for dynamic folders. */
const allowUsageAccess = () => call({ type: 'openUsageAccess' });
const allowNotificationAccess = () => call({ type: 'openNotificationAccess' });

/** Whose gestures the gestures sheet shows. */
type GestureTarget = { readonly kind: 'item'; readonly itemId: string } | { readonly kind: 'dock'; readonly entryId: string } | { readonly kind: 'global' };

/** Whose icon size the icon size bar changes (README R41): a grid app by item id, a dock app by entry id. */
type ScaleTarget = { readonly kind: 'item'; readonly itemId: string } | { readonly kind: 'dock'; readonly entryId: string };

/** The item or the dock entry with new gestures; no `gestures` key when none are left. */
function withGestures<T extends GridItem | DockEntry>(item: T, gestures: ItemGestures | undefined): T {
  const next: { -readonly [K in keyof T]: T[K] } = { ...item };
  delete next.gestures;
  return gestures === undefined ? next : { ...next, gestures };
}

/** A grid item with a new name: a folder or a dynamic folder. */
function renamed(item: GridItem, name: string): GridItem {
  if (!isFolder(item.tile)) {
    throw new TypeError(`A ${item.tile.kind} has no name`);
  }
  return { ...item, tile: { ...item.tile, name } };
}

/**
 * The box of `inner` without the press effect of `element`: the long press ends the press scale with a transition, so
 * the drag measures the tile at its resting size.
 */
function settledRect(element: HTMLElement, inner: Element): Box {
  const transition = element.style.transition;
  element.style.transition = 'none';
  const box = rectOf(inner);
  element.style.transition = transition;
  return box;
}

const REMOVE_WHAT: Record<Exclude<TileKind, IconTile['kind']>, string> = { folder: 'folder', dynamic: 'dynamic folder', widget: 'widget', portal: 'portal', glance: 'At a Glance' };

/** The size of the mini pane that a portal's menu opens (README R57: Medium). */
const PORTAL_MINI = { width: 340, height: 400 } as const;

/** Under the name of an open dynamic folder: why its apps have no manual order (README R85). */
const DYNAMIC_ORDER_HINT = 'Its rule sorts these apps. Long-press one to pin it.';

/** The folder style sheet that is open (README R85): of every folder, of dynamic folders, or of one folder. */
type Styling = { readonly level: 'all' } | { readonly level: 'dynamic' } | { readonly level: 'one'; readonly itemId: string };

const OVERFLOW_LABELS: Record<FolderOverflow, string> = {
  preview: 'Last spot opens folder',
  horizontal: 'Scroll sideways',
  vertical: 'Scroll down',
};

function sameTarget(a: ScaleTarget, b: ScaleTarget): boolean {
  return a.kind === 'item' ? b.kind === 'item' && a.itemId === b.itemId : b.kind === 'dock' && a.entryId === b.entryId;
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
  const result = useData(state);
  const colors = result.kind === 'ok' ? result.colors : 'fixed';
  // Before the first paint: the page never shows Florb's colours first and the wallpaper's a frame later.
  useLayoutEffect(() => applyTheme(state.theme, colors), [state.theme, colors]);
  if (result.kind === 'broken') {
    return (
      <div class="message" style={{ paddingTop: `${state.insets.top + 40}px`, padding: '24px' }} onPointerDown={event => press(event, { onTap: () => call({ type: 'openSettings' }) })}>
        The grid data cannot be read: {result.message}. Restore a backup in the launcher settings, or fix the layout with the remote control.
      </div>
    );
  }
  return <Grid state={state} data={result.data} mode={result.mode} />;
}

/** `data` is the data as the focus mode `mode` shows it (README R81). */
function Grid({ state, data, mode }: { state: LauncherState; data: LauncherData; mode: FocusMode | null }) {
  const size = useWindowSize();
  const m = useMemo(() => metrics(data.grid, size.width, size.height, state.insets), [data.grid, size, state.insets]);
  const apps = useApps(state.apps);
  const items = data.panes[state.paneId]?.items ?? EMPTY;
  const layout: Layout = useMemo(() => ({ items, dock: data.dock }), [items, data.dock]);
  const gridSize = { columns: data.grid.columns, rows: data.grid.rows };
  // The focus modes for the chips of the grid menu. useData read them already, so they parse.
  const focus = useMemo(() => focusOf(state.data), [state.data]);
  const modes = focus.modes;
  // With rules, one chip is Auto; a mode chip shows as picked only when someone picked it by hand.
  const rules = hasRules(focus);
  const modeLocks = useMemo(() => modeLocksGrid(mode, state.paneId), [mode, state.paneId]);
  const locked = data.grid.lockLayout || modeLocks;
  /** What the rules of dynamic folders read (README R70). Usage and notifications stay on the phone. */
  const facts = useMemo(() => phoneFacts({ apps: state.apps, recents: state.recents, notifications: state.notifications }, data), [state.apps, state.recents, state.notifications, data]);
  /** The apps of each dynamic folder of this grid, by item id. They change in place: the tile keeps its cells. */
  const dynamicSlots = useMemo(
    () => new Map(items.flatMap(item => (item.tile.kind === 'dynamic' ? [[item.id, slotsOf(ruleApps(item.tile.rule, facts))] as const] : []))),
    [items, facts],
  );
  const slotsOfDynamic = (itemId: string): ReadonlyArray<Slot> => dynamicSlots.get(itemId) ?? [];
  /** The tiles that a folder shows: its entries, or the apps of its rule now. */
  const folderSlots = (item: GridItem): ReadonlyArray<Slot> => (item.tile.kind === 'dynamic' ? slotsOfDynamic(item.id) : item.tile.kind === 'folder' ? item.tile.tiles : []);
  /** The gestures that an item acts on: a folder shown as its first app adds the tap and the swipe up (README R28). */
  const itemGestures = (item: GridItem): ItemGestures | undefined =>
    isFolder(item.tile) ? shownGestures(item.id, coverApp(item.tile, folderSlots(item)), item.gestures) : item.gestures;

  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; w: number; h: number } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [gesturesFor, setGesturesFor] = useState<GestureTarget | null>(null);
  /** The action "Show recent apps": the rule `RECENT_RULE` full screen, like an open folder. */
  const [recentsOpen, setRecentsOpen] = useState(false);
  /** The style of the open folder; the recent apps of the action take the style of dynamic folders (README R85). */
  const openedTile = openFolder === null ? undefined : items.find(item => item.id === openFolder)?.tile;
  const openStyle = openedTile !== undefined && isFolder(openedTile) ? styleOf(data.grid, openedTile) : resolveFolderStyle(data.grid, 'dynamic', undefined);
  const geometry = useMemo(
    () => overlayGeometry(size.width, size.height, state.insets, data.grid.iconSize, openStyle.columns),
    [size, state.insets, data.grid.iconSize, openStyle.columns],
  );
  /** Grid settings > Folder style…, or long-press a folder > Style…. */
  const [styling, setStyling] = useState<Styling | null>(null);
  /** Grid menu > Add dynamic folder…: the presets (README R70). */
  const [addingDynamic, setAddingDynamic] = useState(false);
  /** Long-press a dynamic folder > Edit rules…: its item id. */
  const [editingRule, setEditingRule] = useState<string | null>(null);
  /** Long-press an At a Glance tile > Settings…: its item id (README R74). */
  const [glanceFor, setGlanceFor] = useState<string | null>(null);
  /** Long-press an app > Tags…: its package name (README R71). */
  const [tagging, setTagging] = useState<string | null>(null);
  /** The name of the open folder is a text field (FolderOverlay.tsx). */
  const [renaming, setRenaming] = useState(false);
  // Back can come before the command handler below subscribes again after a render: it reads the rename from here.
  const renamingNow = useRef(false);
  renamingNow.current = renaming;
  const [searchOpen, setSearchOpen] = useState(false);
  /** The search opens with Search settings (launcher settings' link). Any other search opens without them. */
  const [searchSettings, setSearchSettings] = useState(false);
  useEffect(() => {
    if (!searchOpen) {
      setSearchSettings(false);
    }
  }, [searchOpen]);
  /** Grid menu > Add pane here…: the cell that the long press touched (README R68). */
  const [addingAt, setAddingAt] = useState<{ readonly col: number; readonly row: number } | null>(null);
  /** The page of the open folder or recent apps. It belongs to one overlay: another one opens on its first page. */
  const [overlayPage, setOverlayPage] = useState<{ readonly overlay: string; readonly page: number } | null>(null);
  const overlayKey = recentsOpen ? 'recents' : openFolder;
  const folderPage = overlayPage !== null && overlayPage.overlay === overlayKey ? overlayPage.page : 0;
  // A folder that opens again opens on its first page, like a new FolderOverlay.
  useLayoutEffect(() => setOverlayPage(null), [overlayKey]);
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
  const pageTimer = useRef(0);
  /** Runs out while a drag rests on a folder: the folder opens under it (README R58). */
  const springTimer = useRef(0);
  /** Where the finger of the drag is now: a page turn finds the place under it after the page moves. */
  const dragAt = useRef<Point>({ x: 0, y: 0 });
  const lastTap = useRef(0);
  const tapTimer = useRef(0);

  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  // Press handlers live as long as one press. They read the newest values from here, never from an old render.
  const live = useRef({ m, layout, data, apps, gridSize, geometry, openFolder, folderPage, paneId: state.paneId, dynamicSlots });
  live.current = { m, layout, data, apps, gridSize, geometry, openFolder, folderPage, paneId: state.paneId, dynamicSlots };

  const sheets = sheet || gesturesFor !== null || addingAt !== null || addingDynamic || editingRule !== null || tagging !== null || glanceFor !== null;
  const layer = menu !== null || openFolder !== null || resizing !== null || scaling !== null || sheets || recentsOpen || searchOpen;
  const hold = openFolder !== null || resizing !== null || scaling !== null || sheets || recentsOpen || searchOpen || held || drag !== null;
  useEffect(() => {
    call({ type: 'holdPager', hold });
  }, [hold]);
  useEffect(() => {
    call({ type: 'backLayer', open: layer });
  }, [layer]);

  const closeAll = () => {
    setMenu(null);
    setRenaming(false);
    setOpenFolder(null);
    setResizing(null);
    setScaling(null);
    setSheet(false);
    setGesturesFor(null);
    setRecentsOpen(false);
    setSearchOpen(false);
    setAddingAt(null);
    setAddingDynamic(false);
    setEditingRule(null);
    setTagging(null);
    setGlanceFor(null);
  };

  // --- Actions (actions.ts) -----------------------------------------------------------------------------------

  const gridMenu = (at: Point): MenuRequest => ({
    anchor: { x: at.x, y: at.y, width: 0, height: 0 },
    ...(modes.length === 0
      ? {}
      : {
          // "Auto": the rules pick (README R82). A chip of a mode by hand holds until the rules pick another mode.
          chips: [
            ...(rules ? [{ label: 'Auto', selected: !state.focus.byHand, run: () => call({ type: 'focusAuto' }) }] : []),
            { label: 'No mode', selected: mode === null && (state.focus.byHand || !rules), run: () => call({ type: 'setFocus', mode: null }) },
            ...modes.map(each => ({ label: each.name, selected: mode?.id === each.id && (state.focus.byHand || !rules), run: () => call({ type: 'setFocus', mode: each.id }) })),
          ],
        }),
    note: focusNote(state.focus, mode, modeLocks) ?? undefined,
    entries: [
      ...state.focus.missing.map(access => ({ label: FOCUS_ACCESS_ALLOW[access], icon: 'settings' as const, run: () => call({ type: 'requestPermission', permission: access }) })),
      { label: 'Grid settings', icon: 'grid' as const, run: () => setSheet(true) },
      { label: 'Gestures…', icon: 'gestures' as const, run: () => setGesturesFor({ kind: 'global' }) },
      ...(locked
        ? []
        : [
            { label: 'Add dynamic folder…', icon: 'recents' as const, run: () => setAddingDynamic(true) },
            { label: 'Add pane here…', icon: 'cover' as const, run: () => setAddingAt(cellAt(live.current.m, at.x, at.y)) },
            { label: 'Add At a Glance', icon: 'calendar' as const, run: () => addGlanceRow() },
          ]),
      { label: 'Launcher settings', icon: 'settings' as const, run: () => call({ type: 'openSettings' }) },
      { label: 'Wallpaper', icon: 'wallpaper' as const, run: () => call({ type: 'pickWallpaper' }) },
    ],
  });

  const pageActions = {
    openFolder: (itemId: string) => {
      const folder = live.current.layout.items.find(item => item.id === itemId);
      if (folder === undefined || !isFolder(folder.tile)) {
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

  /** A portal of `paneId` at the cell `at`, or the nearest free place (README R68). */
  function addPortalAt(paneId: string, at: { readonly col: number; readonly row: number }) {
    setAddingAt(null);
    const current = live.current;
    const next = addPortal(current.layout.items, current.gridSize, paneId, at);
    if (next === null) {
      notify('The grid has no free cell. Make room first.');
      return;
    }
    save({ ...current.layout, items: next });
  }

  function addGlanceRow() {
    const current = live.current;
    const next = addGlance(current.layout.items, current.gridSize);
    if (next === null) {
      notify('The grid has no free row. Make room first.');
      return;
    }
    save({ ...current.layout, items: next });
  }

  function addDynamicRow(preset: Preset) {
    setAddingDynamic(false);
    const current = live.current;
    const next = addDynamic(current.layout.items, current.gridSize, preset);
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
    return target.kind === 'dock' ? current.layout.dock.find(entry => entry.id === target.entryId)?.gestures : undefined;
  };

  const saveItemGestures = (target: Exclude<GestureTarget, { kind: 'global' }>, gestures: ItemGestures | undefined) => {
    const current = live.current;
    if (target.kind === 'item') {
      save({ ...current.layout, items: current.layout.items.map(item => (item.id === target.itemId ? withGestures(item, gestures) : item)) });
      return;
    }
    save({ ...current.layout, dock: current.layout.dock.map(entry => (entry.id === target.entryId ? withGestures(entry, gestures) : entry)) });
  };

  useEffect(
    () =>
      onCommand(command => {
        if (command.type === 'run') {
          closeAll();
          runLive.current(command.action);
          return;
        }
        if (command.type === 'swipe') {
          // The launcher sends it only when no layer holds the pager.
          runLive.current(live.current.data.gestures[SWIPE_TRIGGERS[command.direction]]);
          return;
        }
        if (command.type !== 'back') {
          // A drag whose finger the page lost ends here, so its tile never stays hidden.
          cancelPress();
          closeAll();
          if (command.type === 'searchSettings') {
            setSearchSettings(true);
            setSearchOpen(true);
            return;
          }
          const self = state.panes.find(pane => pane.id === state.paneId);
          if (command.type === 'home' && command.again && self?.x === 0 && self.y === 0) {
            runLive.current(live.current.data.gestures.home);
          }
          return;
        }
        // Back closes the top layer only. During a rename it keeps the old name.
        if (renamingNow.current) {
          setRenaming(false);
        } else if (menu !== null) {
          setMenu(null);
        } else if (searchOpen) {
          setSearchOpen(false);
        } else if (addingAt !== null) {
          setAddingAt(null);
        } else if (addingDynamic) {
          setAddingDynamic(false);
        } else if (editingRule !== null) {
          setEditingRule(null);
        } else if (tagging !== null) {
          setTagging(null);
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
    [menu, sheet, resizing, scaling, gesturesFor, recentsOpen, searchOpen, addingAt, addingDynamic, editingRule, tagging, state.panes, state.paneId],
  );

  // The keyboard closed while the name still had the focus: Back closed it, so the old name stays.
  const keyboard = useRef(state.insets.ime);
  useEffect(() => {
    if (keyboard.current > 0 && state.insets.ime === 0 && renaming) {
      setRenaming(false);
    }
    keyboard.current = state.insets.ime;
  }, [state.insets.ime, renaming]);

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

  /** The name of a pane of the layout, for a portal (README R68). */
  const paneName = (paneId: string) => [...state.panes, ...state.offMap].find(pane => pane.id === paneId)?.label ?? 'Pane';
  const labelOf = (packageName: string) => live.current.apps.get(packageName)?.label ?? packageName;
  const badgeOf = (packageNames: ReadonlyArray<string>) => badgeFor(state.notifications, data.grid.notificationDots, packageNames);
  const iconLabel = (tile: IconTile) => (tile.kind === 'app' ? labelOf(tile.packageName) : tile.label);
  const tileName = (tile: Tile): string => {
    switch (tile.kind) {
      case 'app':
        return labelOf(tile.packageName);
      case 'folder':
        return `Folder ${tile.name}`;
      case 'dynamic':
        return tile.name;
      case 'widget':
        return WIDGET_NAME;
      case 'glance':
        return GLANCE_NAME;
      case 'portal':
        return paneName(tile.paneId);
      case 'shortcut':
      case 'contact':
      case 'link':
        return tile.label;
    }
  };

  // --- Drag and drop ------------------------------------------------------------------------------------------

  /**
   * The tile count of the open folder that takes the drop, with the dragged tile in it: the open folder shows them all
   * while the drag is inside. 0 when the drag is not inside an open folder, or the folder is gone.
   */
  const overlayCount = (current: Drag): number => {
    const folderId = current.inFolder?.id;
    const folder = live.current.layout.items.find(item => item.id === folderId);
    if (folder?.tile.kind === 'dynamic') {
      // An open dynamic folder shows its apps; a drop pins the app, at no place (README R70).
      return Math.max(1, live.current.dynamicSlots.get(folder.id)?.length ?? 0);
    }
    if (folder?.tile.kind !== 'folder') {
      return 0;
    }
    const own = current.source.from === 'folder' && current.source.folderId === folder.id;
    return folder.tile.tiles.length + (own ? 0 : 1);
  };

  /** The open folder that takes the drop after a move to `at`: a finger that came in and goes out leaves it. */
  const folderAfterMove = (at: Point, current: Drag): InFolder | null => {
    const inFolder = current.inFolder;
    const count = overlayCount(current);
    if (inFolder === null || count === 0) {
      return null;
    }
    const inside = insideOverlay(live.current.geometry, overlayRows(live.current.geometry, count, live.current.folderPage), at.x, at.y);
    if (inside) {
      return inFolder.entered ? inFolder : { ...inFolder, entered: true };
    }
    return inFolder.entered ? null : inFolder;
  };

  /** Turns the open folder's page while the finger rests at its side edge, one page per `PAGE_TURN_MS`. */
  const watchEdge = () => {
    const current = dragRef.current;
    const count = current === null ? 0 : overlayCount(current);
    const edge: Edge = count <= live.current.geometry.perPage ? 0 : overlayEdge(live.current.geometry, dragAt.current.x, dragAt.current.y);
    if (edge === 0) {
      clearTimeout(pageTimer.current);
      pageTimer.current = 0;
      return;
    }
    if (pageTimer.current !== 0) {
      return;
    }
    pageTimer.current = window.setTimeout(() => {
      pageTimer.current = 0;
      const latest = dragRef.current;
      const { geometry: g, folderPage: page } = live.current;
      if (latest === null || overlayCount(latest) !== count || overlayEdge(g, dragAt.current.x, dragAt.current.y) !== edge) {
        return;
      }
      const next = Math.max(0, Math.min(Math.ceil(count / g.perPage) - 1, page + edge));
      const folderId = live.current.openFolder;
      if (next !== page && folderId !== null) {
        setOverlayPage({ overlay: folderId, page: next });
        // The place under the resting finger is on the new page now. The next render sets the same value here.
        live.current = { ...live.current, folderPage: next };
        retarget(dragAt.current, latest);
      }
      watchEdge();
    }, PAGE_TURN_MS);
  };

  const findTarget = (at: Point, current: Drag): Target | null => {
    const { m: mm, layout: lay, data: d, geometry: g } = live.current;
    const { x, y } = at;
    const packageName = packageOf(current.source);
    const count = overlayCount(current);
    if (current.inFolder !== null && count > 0) {
      // Outside a folder that the finger has not entered yet, the place nearest to the finger.
      return { kind: 'folder', folderId: current.inFolder.id, index: overlayIndex(g, live.current.folderPage, count, x, y) };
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
    return applyDrop(lay, current.source, target, grid, d.grid.columns, d.grid.allowOverlap);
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

  /** True when a drag that rests on the target opens a folder there (README R58). */
  const springs = (target: Target | null): target is Extract<Target, { kind: 'merge' }> => {
    const tile = target?.kind === 'merge' ? live.current.layout.items.find(item => item.id === target.itemId)?.tile : undefined;
    return tile !== undefined && isFolder(tile);
  };

  /** Opens the folder under the resting drag: the drag goes on inside it, on its first page. */
  const springOpen = (folderId: string) => {
    springTimer.current = 0;
    const latest = dragRef.current;
    if (latest === null || latest.target?.kind !== 'merge' || latest.target.itemId !== folderId) {
      return;
    }
    call({ type: 'haptic', kind: 'tick' });
    setMenu(null);
    setRenaming(false);
    setRecentsOpen(false);
    setOpenFolder(folderId);
    setOverlayPage({ overlay: folderId, page: 0 });
    // The next render sets the same values here; the place under the finger is in the open folder now.
    live.current = { ...live.current, openFolder: folderId, folderPage: 0 };
    const opened: Drag = { ...latest, inFolder: { id: folderId, entered: false } };
    retarget(dragAt.current, { ...opened, inFolder: folderAfterMove(dragAt.current, opened) });
  };

  const retarget = (at: Point, current: Drag) => {
    const inFolder = folderAfterMove(at, current);
    const next = inFolder === current.inFolder ? current : { ...current, inFolder };
    const target = findTarget(at, next);
    const changed = targetKey(target) !== targetKey(current.target);
    if (!changed && next === current) {
      return;
    }
    if (changed) {
      // A drag that passes over a folder opens nothing: the time starts again on each new target.
      clearTimeout(springTimer.current);
      springTimer.current = 0;
      if (springs(target)) {
        const folderId = target.itemId;
        springTimer.current = window.setTimeout(() => springOpen(folderId), live.current.data.grid.folderOpenDelay);
      }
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

  /** What the ghost shows at pick-up: the tile's own shape (`tileShape`), measured for icons outside the grid. */
  const ghostShape = (source: DragSource, element: HTMLElement): Shape => {
    const { m: mm, data: d } = live.current;
    if (source.from === 'grid') {
      return tileShape(mm, d.grid, cellBox(mm, source.item), source.item.tile, source.item.iconScale ?? 1);
    }
    const icon = settledRect(element, element.querySelector(ICON_SELECTOR) ?? element);
    return { ...icon, radius: iconRadius(source.entry.tile, d.grid.iconShape, icon.width) };
  };

  const startDrag = (source: DragSource, element: HTMLElement, start: Point, now: Point) => {
    const box = source.from === 'grid' ? cellBox(live.current.m, source.item) : settledRect(element, element);
    beginDrag(source, box, ghostShape(source, element), start, now);
  };

  /** `box`: where the tile sat at pick-up. `ghost`: what the ghost shows there (`tileShape`). */
  const beginDrag = (source: DragSource, box: Box, ghost: Shape, start: Point, now: Point) => {
    const inFolder = source.from === 'folder' && live.current.openFolder === source.folderId ? { id: source.folderId, entered: true } : null;
    const offset = { x: start.x - box.x, y: start.y - box.y };
    const ghostOffset = { x: start.x - ghost.x, y: start.y - ghost.y };
    ghostAt.current = { x: now.x - ghostOffset.x, y: now.y - ghostOffset.y };
    dragAt.current = now;
    setMenu(null);
    const first: Drag = { source, box, offset, ghost, ghostOffset, inFolder, target: null, preview: null, settled: true };
    setDrag(first);
    retarget(now, first);
  };

  const moveDrag = (now: Point) => {
    const current = dragRef.current;
    if (current === null) {
      return;
    }
    ghostAt.current = { x: now.x - current.ghostOffset.x, y: now.y - current.ghostOffset.y };
    dragAt.current = now;
    if (ghostRef.current !== null) {
      ghostRef.current.style.transform = translate(ghostAt.current.x, ghostAt.current.y);
    }
    retarget(now, current);
    watchEdge();
  };

  const endDrag = (now: Point, cancelled: boolean) => {
    const current = dragRef.current;
    clearTimeout(dwellTimer.current);
    clearTimeout(pageTimer.current);
    pageTimer.current = 0;
    clearTimeout(springTimer.current);
    springTimer.current = 0;
    setDrag(null);
    setHeld(false);
    if (current === null) {
      return;
    }
    const inFolder = folderAfterMove(now, current);
    if (inFolder === null) {
      // An open folder that the drag left, or the open recent apps (they take no drop), faded out (`leaving`): they close now.
      setRenaming(false);
      setOpenFolder(null);
      setRecentsOpen(false);
    }
    if (cancelled) {
      return;
    }
    const target = findTarget(now, { ...current, inFolder });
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
    const dynamic = dynamicOf(target);
    if (next === null) {
      if (dynamic !== null) {
        notify(`Only apps pin to ${dynamic.name}. It fills itself by its rules.`);
      }
      return;
    }
    call({ type: 'haptic', kind: 'drop' });
    if (dynamic !== null && packageName !== null && next !== live.current.layout) {
      notify(`Pinned ${labelOf(packageName)} in ${dynamic.name}.`);
    }
    if (current.source.from === 'grid') {
      setLanded(current.source.item.id);
    }
    if (next === live.current.layout) {
      return;
    }
    if (target.kind === 'remove') {
      const carried = iconTileOf(current.source);
      saveWithUndo(next, carried !== null ? iconLabel(carried) : current.source.from === 'grid' ? tileName(current.source.item.tile) : 'tile');
    } else {
      save(next);
    }
  };

  // --- A drag that another page handed over (README R87) ---------------------------------------------------------

  /**
   * An app from the app list: a new tile of one cell, like a drag from a list on this page. The ghost sits centred under
   * the finger, at the size of a grid icon. On a locked grid no drag starts (the app list checks that first).
   */
  const startCarry = (packageName: string, at: Point) => {
    const { m: mm, data: d } = live.current;
    if (locked) {
      return;
    }
    cancelPress();
    closeAll();
    setSearchOpen(false);
    const tile: IconTile = { kind: 'app', packageName };
    const cell = cellBox(mm, { col: 0, row: 0, w: 1, h: 1 });
    const box = { ...cell, x: at.x - cell.width / 2, y: at.y - cell.height / 2 };
    const icon = tileShape(mm, d.grid, box, tile);
    // The icon's centre under the finger: the label line under it moves the icon up in its cell.
    const ghost = { ...icon, x: at.x - icon.width / 2, y: at.y - icon.height / 2 };
    setHeld(true);
    beginDrag({ from: 'list', entry: { id: newId('app'), tile } }, box, ghost, at, at);
  };

  /** The pane in a portal that claimed a press last, and when (`claimPress`). */
  const claim = useRef({ paneId: '', at: 0 });
  useEffect(() => onPortalClaim(paneId => (claim.current = { paneId, at: Date.now() })), []);
  /** True for a portal whose pane claimed the press of this long press. */
  const claimedBy = (item: GridItem) => item.tile.kind === 'portal' && claim.current.paneId === item.tile.paneId && Date.now() - claim.current.at < LONG_PRESS_MS + CLAIM_SLACK_MS;

  const carry = useRef({ startCarry, moveDrag, endDrag });
  carry.current = { startCarry, moveDrag, endDrag };
  useEffect(() => {
    // The phone sends each move of the finger; the drag takes the newest one once per frame, like press.ts.
    let frame = 0;
    let latest: Point = { x: 0, y: 0 };
    const stop = onCarry(event => {
      if (event.phase === 'cancel') {
        cancelAnimationFrame(frame);
        frame = 0;
        carry.current.endDrag(latest, true);
        return;
      }
      latest = { x: event.x, y: event.y };
      if (event.phase === 'start') {
        carry.current.startCarry(event.packageName, latest);
      } else if (event.phase === 'end') {
        cancelAnimationFrame(frame);
        frame = 0;
        carry.current.endDrag(latest, false);
      } else if (frame === 0) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          carry.current.moveDrag(latest);
        });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, []);

  /** The dynamic folder that a drop target puts the tile in, or null. */
  const dynamicOf = (target: Target) => {
    const folderId = target.kind === 'merge' ? target.itemId : target.kind === 'folder' ? target.folderId : null;
    const tile = live.current.layout.items.find(item => item.id === folderId)?.tile;
    return tile?.kind === 'dynamic' ? tile : null;
  };

  // --- Presses ------------------------------------------------------------------------------------------------

  /** A long press: haptic, the pager holds, and the menu shows. Returns whether the tile can drag. */
  const longPress = (request: MenuRequest): boolean => {
    call({ type: 'haptic', kind: 'pick' });
    setHeld(true);
    setMenu(request);
    picturePortals();
    return !locked;
  };

  /**
   * A long press can start a drag, and a drag moves portals (the dragged one, and the ones that make room): pictures of
   * all of them now, so they move as pictures. A moved web page draws again only some frames after its view moves.
   */
  const picturePortals = () => {
    for (const item of live.current.layout.items) {
      if (item.tile.kind === 'portal') {
        portals.picture(item.id);
      }
    }
  };

  const dragHandlers = (source: DragSource, element: HTMLElement) => ({
    onDragStart: (start: Point, now: Point) => startDrag(source, element, start, now),
    onDragMove: moveDrag,
    onDragEnd: endDrag,
    onRelease: () => setHeld(false),
  });

  /** The press handlers of a trigger with a gesture; `own` runs without one. */
  const gestureHandlers = (gestures: ItemGestures | undefined, element: HTMLElement, own: { onTap: () => void; onLongPress: () => boolean }) => {
    const icon = () => element.querySelector(ICON_SELECTOR);
    return {
      onTap: () => (gestures?.tap === undefined ? own.onTap() : run(gestures.tap, icon())),
      onLongPress: () => {
        if (gestures?.longPress === undefined) {
          return own.onLongPress();
        }
        call({ type: 'haptic', kind: 'pick' });
        setHeld(true);
        run(gestures.longPress, icon());
        picturePortals();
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
      return current.layout.dock.find(entry => entry.id === target.entryId)?.iconScale ?? 1;
    }
    return current.layout.items.find(item => item.id === target.itemId)?.iconScale ?? 1;
  };

  /** The scale that shows: the slider's while the bar is open for this app, else the stored one. */
  const shownScale = (target: ScaleTarget): number => {
    if (scaling !== null && sameTarget(scaling.target, target)) {
      return scaling.scale;
    }
    return (target.kind === 'dock' ? data.dock.find(entry => entry.id === target.entryId) : items.find(item => item.id === target.itemId))?.iconScale ?? 1;
  };

  const saveScale = (target: ScaleTarget, value: number) => {
    const scale = roundScale(value);
    const current = live.current;
    if (target.kind === 'item') {
      save({ ...current.layout, items: current.layout.items.map(item => (item.id === target.itemId ? withIconScale(item, scale) : item)) });
      return;
    }
    save({ ...current.layout, dock: current.layout.dock.map(entry => (entry.id === target.entryId ? withIconScale(entry, scale) : entry)) });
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

  /** Opens a tile of one cell: on the grid, in a folder or in the dock. `id`: the item or entry id (a link tile). */
  const openTile = (tile: IconTile, id: string, element: HTMLElement) => openIconTile(live.current.data, tile, id, element);

  /** The menu of a tile of one cell: its own entries first, then the app's entries (apps only). */
  const iconMenu = (tile: IconTile, element: HTMLElement, own: MenuRequest['entries']): MenuRequest =>
    tile.kind === 'app'
      ? {
          anchor: rectOf(element),
          shortcutsOf: tile.packageName,
          entries: [...own, ...(locked ? [] : [{ label: 'Tags…', icon: 'tag' as const, run: () => setTagging(tile.packageName) }]), ...appEntries(tile.packageName)],
        }
      : { anchor: rectOf(element), title: tile.label, entries: own };

  /** The entries of the Android access that a dynamic folder misses. */
  const accessEntries = (rule: AppRule) => {
    const missing = missingAccess(rule, facts);
    return [
      ...(missing.usage ? [{ label: 'Usage access…', icon: 'recents' as const, run: allowUsageAccess }] : []),
      ...(missing.notifications ? [{ label: 'Notification access…', icon: 'info' as const, run: allowNotificationAccess }] : []),
    ];
  };

  const openEntry = { label: 'Open', icon: 'open' as const };

  /** Bring to front and Send to back, with Allow overlap (README R77). A portal is always under the other tiles. */
  const layerEntries = (item: GridItem) =>
    !data.grid.allowOverlap || locked || item.tile.kind === 'portal'
      ? []
      : (['front', 'back'] as const).map(move => ({
          label: move === 'front' ? 'Bring to front' : 'Send to back',
          icon: 'cover' as const,
          run: () => save({ ...live.current.layout, items: layered(live.current.layout.items, item.id, move) }),
        }));

  /** The menu of a long press on a grid item. */
  const itemMenu = (item: GridItem, element: HTMLElement): MenuRequest => {
    const tile = item.tile;
    const gestures = gesturesEntry({ kind: 'item', itemId: item.id });
    const resize = { label: 'Resize', icon: 'resize' as const, run: () => setResizing({ id: item.id, w: item.w, h: item.h }) };
    if (isIconTile(tile)) {
      const scale = tile.kind === 'app' ? [scaleEntry({ kind: 'item', itemId: item.id })] : [];
      return iconMenu(tile, element, [...(locked ? [] : [removeEntry(item, iconLabel(tile)), ...scale]), gestures, ...layerEntries(item)]);
    }
    switch (tile.kind) {
      case 'folder':
      case 'dynamic': {
        // One menu for both kinds (README R85): a dynamic folder adds its rules and the Android access that it needs.
        const dynamic = tile.kind === 'dynamic';
        const first = firstApp(folderSlots(item));
        const saveTile = (change: (folder: AnyFolderTile) => AnyFolderTile) =>
          save({ ...live.current.layout, items: live.current.layout.items.map(other => (other.id === item.id && isFolder(other.tile) ? { ...other, tile: change(other.tile) } : other)) });
        return {
          anchor: rectOf(element),
          title: tile.name,
          entries: [
            { ...openEntry, run: () => setOpenFolder(item.id) },
            ...(dynamic && !locked ? [{ label: 'Edit rules…', icon: 'rules' as const, run: () => setEditingRule(item.id) }] : []),
            gestures,
            ...(dynamic ? accessEntries(tile.rule) : []),
            ...(tile.cover === true
              ? [{ label: 'Show as a folder', icon: 'open' as const, run: () => saveTile(folder => withCover(folder, false)) }]
              : first === null && !dynamic
                ? []
                : [{ label: 'Show as its first app', icon: 'cover' as const, run: () => saveTile(folder => withCover(folder, true)) }]),
            { label: 'Style…', icon: 'changeIcon' as const, run: () => setStyling({ level: 'one', itemId: item.id }) },
            ...(locked
              ? []
              : [
                  resize,
                  ...(item.w * item.h > 1
                    ? FOLDER_OVERFLOWS.map(overflow => ({
                        label: OVERFLOW_LABELS[overflow],
                        ...(tile.overflow === overflow ? { icon: 'check' as const } : {}),
                        run: () => saveTile(folder => ({ ...folder, overflow })),
                      }))
                    : []),
                  removeEntry(item, dynamic ? tile.name : `folder ${tile.name}`),
                ]),
          ],
        };
      }
      case 'widget':
        return { anchor: rectOf(element), title: WIDGET_NAME, entries: [gestures, ...(locked ? [] : [resize, removeEntry(item, WIDGET_NAME)])] };
      case 'glance':
        return {
          anchor: rectOf(element),
          title: GLANCE_NAME,
          entries: [
            { label: 'Settings…', icon: 'settings' as const, run: () => setGlanceFor(item.id) },
            gestures,
            ...(locked ? [] : [resize, removeEntry(item, GLANCE_NAME)]),
          ],
        };
      case 'portal': {
        // The pane takes taps and swipes, so a portal has no gestures.
        const name = paneName(tile.paneId);
        const anchor = rectOf(element);
        return {
          anchor,
          title: name,
          entries: [
            { label: 'Open as a mini pane', icon: 'open' as const, run: () => call({ type: 'openMiniPane', paneId: tile.paneId, width: PORTAL_MINI.width, height: PORTAL_MINI.height, anchor }) },
            ...(locked
              ? []
              : [
                  {
                    label: tile.showName === true ? 'Hide name' : 'Show name',
                    icon: 'cover' as const,
                    run: () => save({ ...live.current.layout, items: live.current.layout.items.map(other => (other.id === item.id ? { ...other, tile: tile.showName === true ? { kind: 'portal' as const, paneId: tile.paneId } : { ...tile, showName: true as const } } : other)) }),
                  },
                  resize,
                  removeEntry(item, name),
                ]),
          ],
        };
      }
    }
  };

  /** A tap on a grid item without a tap gesture. */
  /** `target`: what the finger touched first, for a tile with parts (the At a Glance tile). */
  const itemTap = (item: GridItem, element: HTMLElement, target: EventTarget | null) => {
    const tile = item.tile;
    if (isIconTile(tile)) {
      openTile(tile, item.id, element);
      return;
    }
    switch (tile.kind) {
      case 'folder':
        setOpenFolder(item.id);
        return;
      case 'dynamic': {
        const missing = missingAccess(tile.rule, facts);
        if (missing.usage) {
          allowUsageAccess();
        } else if (missing.notifications) {
          allowNotificationAccess();
        } else {
          setOpenFolder(item.id);
        }
        return;
      }
      case 'glance':
        glanceTap(target, tile, state, rectOf(element));
        return;
      case 'widget':
      case 'portal':
        return;
    }
  };

  const pressItem = (item: GridItem) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    const target = event.target;
    press(event, {
      ...gestureHandlers(itemGestures(item), element, {
        onTap: () => itemTap(item, element, target),
        // A pane in a portal that claimed this press keeps its long press: no menu, no drag of the portal (README R87).
        onLongPress: () => (claimedBy(item) ? false : longPress(itemMenu(item, element))),
      }),
      ...dragHandlers({ from: 'grid', item }, element),
    });
  };

  /** The dynamic folder `folderId` with a new rule. */
  const saveRule = (folderId: string, rule: AppRule | null) => {
    if (rule === null) {
      notify('That list of the folder is full.');
      return;
    }
    save({ ...live.current.layout, items: updateDynamic(live.current.layout.items, folderId, dynamic => ({ ...dynamic, rule })) });
  };

  /**
   * An app of a dynamic folder (`folderId`), or of the recent apps of the action (null). A tap opens the app; a long
   * press shows its menu, with Pin and Leave out in a dynamic folder; a drag carries a copy of the app to the grid, a
   * folder or the dock, like a tile from a folder.
   */
  const pressDynamicApp = (folderId: string | null) => (packageName: string) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    const tile: IconTile = { kind: 'app', packageName };
    const folder = folderId === null ? undefined : live.current.layout.items.find(item => item.id === folderId)?.tile;
    const own =
      folderId === null || folder?.kind !== 'dynamic' || locked
        ? []
        : [
            folder.rule.pinned.includes(packageName)
              ? { label: 'Unpin', icon: 'pin' as const, run: () => saveRule(folderId, { ...folder.rule, pinned: folder.rule.pinned.filter(name => name !== packageName) }) }
              : { label: 'Pin first', icon: 'pin' as const, run: () => saveRule(folderId, withPin(folder.rule, packageName)) },
            { label: 'Leave out of this folder', icon: 'remove' as const, run: () => saveRule(folderId, withExclude(folder.rule, packageName)) },
          ];
    press(event, {
      onTap: () => {
        setRecentsOpen(false);
        setOpenFolder(null);
        launch(live.current.data, packageName, element.querySelector(ICON_SELECTOR));
      },
      onLongPress: () => longPress(iconMenu(tile, element, own)),
      ...dragHandlers({ from: 'list', entry: { id: newId('app'), tile } }, element),
    });
  };

  /** A tile in a folder: on the folder tile of the grid, or in the open folder. */
  const pressFolderEntry = (folderId: string, entry: DockEntry) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    // A tile inside a folder tile on the grid takes the folder's swipes, so the whole folder answers them.
    const folderGestures = live.current.openFolder === folderId ? undefined : live.current.layout.items.find(item => item.id === folderId)?.gestures;
    const { onSwipe } = gestureHandlers(folderGestures === undefined ? undefined : { swipeUp: folderGestures.swipeUp, swipeDown: folderGestures.swipeDown }, element, {
      onTap: () => undefined,
      onLongPress: () => false,
    });
    const remove = {
      label: 'Remove from folder',
      icon: 'remove' as const,
      run: () => saveWithUndo({ ...live.current.layout, items: removeFromFolder(live.current.layout.items, folderId, entry.id) }, iconLabel(entry.tile)),
    };
    press(event, {
      ...(onSwipe === undefined ? {} : { onSwipe }),
      onTap: () => {
        setRenaming(false);
        setOpenFolder(null);
        openTile(entry.tile, entry.id, element);
      },
      onLongPress: () => longPress(iconMenu(entry.tile, element, locked ? [] : [remove])),
      ...dragHandlers({ from: 'folder', folderId, entry }, element),
    });
  };

  const pressDockEntry = (entry: DockEntry) => (event: PointerEvent) => {
    const element = event.currentTarget as HTMLElement;
    const remove = {
      label: 'Remove from dock',
      icon: 'remove' as const,
      run: () => saveWithUndo({ ...live.current.layout, dock: live.current.layout.dock.filter(other => other.id !== entry.id) }, iconLabel(entry.tile)),
    };
    const scale = entry.tile.kind === 'app' ? [scaleEntry({ kind: 'dock', entryId: entry.id })] : [];
    press(event, {
      ...gestureHandlers(entry.gestures, element, {
        onTap: () => openTile(entry.tile, entry.id, element),
        onLongPress: () => longPress(iconMenu(entry.tile, element, [...(locked ? [] : [remove, ...scale]), gesturesEntry({ kind: 'dock', entryId: entry.id })])),
      }),
      ...dragHandlers({ from: 'dock', entry }, element),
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
      const resized = resizeItem(items, resizing.id, resizing.w, resizing.h, gridSize, data.grid.allowOverlap);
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
    return tile !== undefined && isFolder(tile) ? tile.name : null;
  };
  const sources: PickerSources = {
    apps: state.apps,
    panes: state.panes,
    miniPanes: [...state.panes, ...state.offMap].filter(pane => pane.id !== state.paneId),
    folders: items.flatMap(item => (isFolder(item.tile) ? [{ id: item.id, name: item.tile.name }] : [])),
    names: { app: labelOf, folder: folderName, pane: paneId => [...state.panes, ...state.offMap].find(pane => pane.id === paneId)?.label ?? null },
  };

  /** Items of this grid and the dock with gestures of their own, to find and reset them (a long press can hide the menu). */
  const customised = [
    ...items.flatMap(item =>
      item.gestures === undefined ? [] : [{ key: item.id, name: tileName(item.tile), target: { kind: 'item', itemId: item.id } as const }],
    ),
    ...data.dock.flatMap(entry =>
      entry.gestures === undefined ? [] : [{ key: `dock:${entry.id}`, name: `${iconLabel(entry.tile)} (dock)`, target: { kind: 'dock', entryId: entry.id } as const }],
    ),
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
          bottom={state.insets.bottom + state.insets.dots}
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
    const dockEntry = target.kind === 'dock' ? data.dock.find(entry => entry.id === target.entryId) : undefined;
    if (target.kind === 'dock' && dockEntry === undefined) {
      return null;
    }
    const name = item !== undefined ? (item.tile.kind === 'folder' ? item.tile.name : tileName(item.tile)) : dockEntry !== undefined ? iconLabel(dockEntry.tile) : '';
    return (
      <GesturesSheet
        title={`Gestures of ${name}`}
        triggers={ITEM_TRIGGERS}
        bound={gesturesOf(target) ?? {}}
        ownBehaviour={OWN_BEHAVIOUR[item?.tile.kind ?? dockEntry?.tile.kind ?? 'app']}
        sources={sources}
        bottom={state.insets.bottom + state.insets.dots}
        onClose={close}
        onChange={(trigger, action) => saveItemGestures(target, withGesture(gesturesOf(target), trigger, action))}
      />
    );
  };

  // --- Render -------------------------------------------------------------------------------------------------

  const draggedId = drag?.source.from === 'grid' ? drag.source.item.id : null;
  const draggedPackage = drag === null ? null : packageOf(drag.source);
  const draggedEntry = drag === null ? null : entryOf(drag.source);
  const showPreview = drag !== null && drag.settled && drag.preview !== null && drag.target?.kind === 'cell';
  const previewAt = new Map(showPreview && drag?.preview ? drag.preview.items.map(item => [item.id, item]) : []);
  /** Where each portal shows now (README R68): with the drop preview and the resize frame, like the tiles. */
  const portalPlaces: PortalPlace[] = items.flatMap(item => {
    if (item.tile.kind !== 'portal') {
      return [];
    }
    const at = item.id === draggedId ? item : previewAt.get(item.id) ?? item;
    const span = resizing?.id === item.id ? { w: resizing.w, h: resizing.h } : { w: item.w, h: item.h };
    return [{ itemId: item.id, paneId: item.tile.paneId, shape: tileShape(m, data.grid, cellBox(m, { ...at, ...span }), item.tile) }];
  });
  // During a drag every portal may move (the tiles make room), so all show their pictures; a resize moves only its own.
  const movingPortals = new Set(portalPlaces.map(place => place.itemId).filter(itemId => drag !== null || itemId === resizing?.id));
  // Every other tile draws over the portals (README R77): a touch on its cells goes to the page.
  const overPortals = portalPlaces.length === 0 ? [] : items.filter(item => item.tile.kind !== 'portal' && item.id !== draggedId).map(item => {
    const box = cellBox(m, previewAt.get(item.id) ?? item);
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  });
  const portals = usePortals(portalPlaces, movingPortals, overPortals);
  // The dragged dock tile keeps its element until the drag ends: the touch belongs to it (press.ts).
  const previewDock = drag?.preview?.dock ?? layout.dock;
  const dockShown = drag?.source.from === 'dock' && !previewDock.some(entry => entry.id === draggedEntry?.id) ? [...previewDock, drag.source.entry] : previewDock;
  const dockCount = previewDock.length;
  const opened = openFolder === null ? undefined : items.find(item => item.id === openFolder);
  const reordered = (folderId: string) => (drag === null ? null : reorderedTiles(drag, folderId));
  /** The tiles that the folder `folderId` shows: while a drop puts a tile in it, with that tile at its place. */
  const shownTiles = (folderId: string, tiles: ReadonlyArray<DockEntry>) => reordered(folderId) ?? tiles;
  /** The dragged tile in the folder `folderId`: it came from there, or the drop puts it there. Its place shows empty. */
  const hiddenIn = (folderId: string): string | null =>
    draggedEntry !== null && ((drag?.source.from === 'folder' && drag.source.folderId === folderId) || reordered(folderId) !== null) ? draggedEntry.id : null;
  const target = drag?.target ?? null;
  const zoneLabel = drag?.source.from === 'folder' ? 'Remove from folder' : drag?.source.from === 'dock' ? 'Remove from dock' : 'Remove';
  /** The full note of an open dynamic folder: the access that it misses, else that no app matches. */
  const openNote = (rule: AppRule) => {
    const missing = missingAccess(rule, facts);
    if (missing.usage) {
      return { text: USAGE_ACCESS_TEXT, action: { label: 'Allow usage access', run: allowUsageAccess } };
    }
    if (missing.notifications) {
      return { text: NOTIFICATION_ACCESS_TEXT, action: { label: 'Allow notification access', run: allowNotificationAccess } };
    }
    return { text: 'No app matches the rules now.' };
  };

  /** The drop place: the box, the corner and the look of what lands there (`tileShape`). */
  const dropSlot = (shape: Shape, className: string) => (
    <div class={className} style={{ transform: translate(shape.x, shape.y), width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }} />
  );

  /** The open folder or recent apps: the tiles in their order, and while a tile drags inside, the order of the drop. */
  const overlay = (() => {
    const close = () => {
      setRenaming(false);
      setOpenFolder(null);
      setRecentsOpen(false);
    };
    const common = {
      style: openStyle,
      apps,
      leaving: drag !== null && drag.inFolder === null,
      grid: data.grid,
      geometry,
      editing: renaming,
      onEditing: setRenaming,
      onClose: close,
      badgeOf,
      page: folderPage,
      onPage: (page: number) => {
        if (overlayKey !== null) {
          setOverlayPage({ overlay: overlayKey, page });
        }
      },
    };
    if (recentsOpen) {
      const recents = slotsOf(ruleApps(RECENT_RULE, facts));
      return <FolderOverlay key="recents" {...common} name={RECENTS_ACTION_NAME} slots={recents} renamable={false} hidden={null} dropAt={null} note={openNote(RECENT_RULE)} pressSlot={pressDynamicApp(null)} onRename={() => undefined} />;
    }
    if (opened === undefined) {
      return null;
    }
    const rename = (name: string) => save({ ...layout, items: items.map(item => (item.id === opened.id ? renamed(item, name) : item)) });
    if (opened.tile.kind === 'dynamic') {
      return (
        <FolderOverlay
          key={opened.id}
          {...common}
          name={opened.tile.name}
          slots={slotsOfDynamic(opened.id)}
          renamable={!locked}
          hidden={null}
          dropAt={null}
          hint={DYNAMIC_ORDER_HINT}
          note={openNote(opened.tile.rule)}
          pressSlot={pressDynamicApp(opened.id)}
          onRename={rename}
        />
      );
    }
    if (opened.tile.kind !== 'folder') {
      return null;
    }
    const placing = reordered(opened.id);
    const tiles = placing ?? opened.tile.tiles;
    const hidden = hiddenIn(opened.id);
    return (
      <FolderOverlay
        // Another folder that opens under the drag (README R58) is a new view: its first page, no scroll of the last one.
        key={opened.id}
        {...common}
        name={opened.tile.name}
        slots={tiles}
        renamable={!locked}
        hidden={hidden}
        dropAt={placing === null || hidden === null ? null : tiles.findIndex(entry => entry.id === hidden)}
        pressSlot={id => {
          const entry = tiles.find(candidate => candidate.id === id);
          if (entry === undefined) {
            throw new RangeError(`No tile ${id} in the folder`);
          }
          return pressFolderEntry(opened.id, entry);
        }}
        onRename={rename}
      />
    );
  })();

  return (
    <div style={{ position: 'fixed', inset: 0 }} onPointerDown={pressEmpty}>
      {target?.kind === 'merge' &&
        (() => {
          const onto = items.find(item => item.id === target.itemId);
          if (onto === undefined) {
            return null;
          }
          // The folder that the drop makes, or the folder that takes the tile: its box (README R48), behind the tiles, while
          // the target icon shrinks into it (`.merge-target`).
          const box = folderBox(cellBox(m, onto), m, data.grid.showLabels);
          // A folder that takes the tile keeps its corner; a new folder gets the corner of the folder style (README R85).
          const corner = (isFolder(onto.tile) ? styleOf(data.grid, onto.tile) : resolveFolderStyle(data.grid, 'folder', undefined)).corner;
          return dropSlot({ ...box, radius: folderRadius(corner, m.iconSize, box) }, `drop-slot merge${drag?.preview === null ? ' blocked' : ''}`);
        })()}

      {drawOrder(items).map(item => {
        const at = item.id === draggedId ? item : previewAt.get(item.id) ?? item;
        const isResizing = resizing?.id === item.id;
        const w = isResizing ? resizing.w : item.w;
        const h = isResizing ? resizing.h : item.h;
        const box = cellBox(m, { ...at, w, h });
        const tile = item.tile;
        const swipes = boundSwipes(itemGestures(item));
        return (
          <div
            key={item.id}
            // A live portal moves at once: the pane's view behind the page jumps to the new box too.
            class={`item${item.id === draggedId ? ' lifted' : ''}${item.id === landed || (tile.kind === 'portal' && portals.view(item.id).picture === null) ? ' no-anim' : ''}${target?.kind === 'merge' && target.itemId === item.id ? ' merge-target' : ''}`}
            style={{ transform: translate(box.x, box.y), width: `${box.width}px`, height: `${box.height}px` }}
          >
            {isIconTile(tile) ? (
              (() => {
                const icon = scaledIcon(m.iconSize, tile.kind === 'app' ? shownScale({ kind: 'item', itemId: item.id }) : 1, box.width, box.height, data.grid.showLabels);
                return (
                  <div class="tile press" onPointerDown={pressItem(item)} aria-label={iconLabel(tile)} data-florb-swipe={swipes || undefined}>
                    <TileIcon tile={tile} apps={apps} size={icon.size} shape={data.grid.iconShape} privateImages badge={badgeOf(tileApps(tile))} />
                    {icon.label && <div class="label">{iconLabel(tile)}</div>}
                  </div>
                );
              })()
            ) : tile.kind === 'portal' ? (
              <PortalTile
                name={paneName(tile.paneId)}
                showName={tile.showName === true}
                cells={box}
                shape={tileShape(m, data.grid, box, tile)}
                view={portals.view(item.id)}
                onPointerDown={pressItem(item)}
              />
            ) : tile.kind === 'glance' ? (
              <div class="tile glance-tile press" onPointerDown={pressItem(item)} aria-label={GLANCE_NAME} data-florb-swipe={swipes || undefined}>
                <GlanceView tile={tile} width={box.width} height={box.height} state={state} />
              </div>
            ) : tile.kind === 'widget' ? (
              <div class="tile widget press" onPointerDown={pressItem(item)} aria-label={WIDGET_NAME} data-florb-swipe={swipes || undefined}>
                <WidgetFrame src={widgetTileSrc(state.paneId, item.id, tile.widget)} title={WIDGET_NAME} />
              </div>
            ) : (
              (() => {
                // A folder and a dynamic folder draw the same way (README R85); only their tiles and labels differ.
                const dynamic = tile.kind === 'dynamic';
                const entries = tile.kind === 'folder' ? shownTiles(item.id, tile.tiles) : null;
                const note = tile.kind === 'dynamic' ? shortNote(missingAccess(tile.rule, facts)) : undefined;
                return (
                  <FolderTile
                    kind={tile.kind}
                    style={styleOf(data.grid, tile)}
                    name={tile.name}
                    slots={entries ?? slotsOfDynamic(item.id)}
                    overflow={tile.overflow}
                    w={w}
                    h={h}
                    apps={apps}
                    grid={data.grid}
                    iconSize={m.iconSize}
                    cellW={m.cellW}
                    cellH={m.cellH}
                    hidden={dynamic ? null : hiddenIn(item.id)}
                    dropping={!dynamic && reordered(item.id) !== null}
                    cover={coverApp(tile, folderSlots(item))}
                    {...(note === undefined ? {} : { note })}
                    privateImages
                    swipes={swipes}
                    label={dynamic ? (note === undefined ? `Dynamic folder ${tile.name}` : `${tile.name}: allow access`) : `Folder ${tile.name}`}
                    pressFolder={pressItem(item)}
                    pressSlot={
                      entries === null
                        ? pressDynamicApp(item.id)
                        : id => {
                            const entry = entries.find(candidate => candidate.id === id);
                            if (entry === undefined) {
                              throw new RangeError(`No tile ${id} in folder ${item.id}`);
                            }
                            return pressFolderEntry(item.id, entry);
                          }
                    }
                    badgeOf={badgeOf}
                  />
                );
              })()
            )}
          </div>
        );
      })}

      {target?.kind === 'cell' &&
        drag !== null &&
        (() => {
          // The tile that lands, at the drop place: its icon, folder box or cells (README R48).
          const landing: Tile = drag.source.from === 'grid' ? drag.source.item.tile : drag.source.entry.tile;
          const scale = drag.source.from === 'grid' ? drag.source.item.iconScale ?? 1 : drag.source.entry.iconScale ?? 1;
          const shape = tileShape(m, data.grid, cellBox(m, { col: target.col, row: target.row, ...sizeOf(drag.source) }), landing, scale);
          return dropSlot(shape, `drop-slot${drag.preview === null ? ' blocked' : ''}`);
        })()}
      {data.grid.dockEnabled && (
        <div class="dock" style={{ top: `${m.dockTop}px`, height: `${m.dockH}px` }}>
          {dockShown.map((entry, index) => (
            <div
              key={entry.id}
              class="dock-slot"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                height: '100%',
                width: `${m.cellW}px`,
                transform: translate(dockSlotX(m, dockCount, Math.min(index, dockCount)), 0),
                opacity: entry.id === draggedEntry?.id ? 0 : 1,
              }}
            >
              <div class="press" onPointerDown={pressDockEntry(entry)} aria-label={iconLabel(entry.tile)} data-florb-swipe={boundSwipes(entry.gestures) || undefined}>
                <TileIcon
                  tile={entry.tile}
                  apps={apps}
                  size={scaledIcon(m.iconSize, entry.tile.kind === 'app' ? shownScale({ kind: 'dock', entryId: entry.id }) : 1, m.cellW, m.dockH, false).size}
                  shape={data.grid.iconShape}
                  privateImages
                  badge={badgeOf(tileApps(entry.tile))}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {target?.kind === 'dock' &&
        drag?.preview != null &&
        draggedEntry !== null &&
        (() => {
          const index = drag.preview.dock.findIndex(entry => entry.id === draggedEntry.id);
          if (index < 0) {
            return null;
          }
          const icon = dockIcon(m, dockSlotX(m, dockCount, index), draggedEntry.iconScale ?? 1);
          return dropSlot({ ...icon, radius: iconRadius(draggedEntry.tile, data.grid.iconShape, icon.width) }, 'drop-slot');
        })()}

      {resizing !== null &&
        (() => {
          const item = items.find(candidate => candidate.id === resizing.id);
          if (item === undefined) {
            return null;
          }
          // The frame follows what the tile shows (`tileShape`): the folder box, or the widget's cells. The handle's arc
          // sits just outside the frame's bottom-right corner; its touch area is RESIZE_HIT pixels square around that
          // corner, kept on the screen.
          const frame = tileShape(m, data.grid, cellBox(m, { ...item, w: resizing.w, h: resizing.h }), item.tile);
          const handleX = Math.min(frame.x + frame.width - RESIZE_HIT / 2, m.width - RESIZE_HIT);
          const handleY = Math.min(frame.y + frame.height - RESIZE_HIT / 2, m.dockTop - RESIZE_HIT);
          return (
            <>
              <div class="resize-frame" style={{ transform: translate(frame.x, frame.y), width: `${frame.width}px`, height: `${frame.height}px`, borderRadius: `${frame.radius}px` }} />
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

      {overlay}

      {drag !== null && drag.inFolder === null && (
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
        // The ghost has the shape of the tile that it carries (`tileShape`): an icon, a folder box or a widget's cells.
        <div ref={ghostRef} class="ghost" style={{ width: `${drag.ghost.width}px`, height: `${drag.ghost.height}px` }}>
          {drag.source.from === 'grid' && drag.source.item.tile.kind === 'portal' ? (
            <div class="ghost-lift portal-ghost" style={{ width: '100%', height: '100%', borderRadius: `${drag.ghost.radius}px` }}>
              {(() => {
                const picture = portals.view(drag.source.item.id).picture;
                return picture === null ? null : <img src={picture} alt="" />;
              })()}
            </div>
          ) : draggedEntry !== null ? (
            <div class="ghost-lift">
              <TileIcon tile={draggedEntry.tile} apps={apps} size={drag.ghost.width} shape={data.grid.iconShape} privateImages />
            </div>
          ) : (
            <div class={`ghost-lift folder-box${drag.source.from === 'grid' && drag.source.item.tile.kind === 'widget' ? ' widget-ghost' : ''}`} style={{ width: '100%', height: '100%', borderRadius: `${drag.ghost.radius}px` }} />
          )}
        </div>
      )}

      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {sheet && (
        <GridSettingsSheet
          data={data}
          bottom={state.insets.bottom + state.insets.dots}
          onClose={() => setSheet(false)}
          onGestures={() => {
            setSheet(false);
            setGesturesFor({ kind: 'global' });
          }}
          onFolderStyle={level => {
            setSheet(false);
            setStyling(level === 'all' ? { level: 'all' } : { level: 'dynamic' });
          }}
        />
      )}
      {styling !== null &&
        (() => {
          const grid = data.grid;
          const bottom = state.insets.bottom + state.insets.dots;
          const close = () => setStyling(null);
          if (styling.level === 'all') {
            return (
              <FolderStyleSheet
                level="all"
                style={grid.folderStyle}
                base={resolveFolderStyle({ ...grid, folderStyle: {}, dynamicStyle: {} }, 'folder', undefined)}
                bottom={bottom}
                onChange={(folderStyle: FolderStyle) => saveGridSettings(live.current.data, { ...live.current.data.grid, folderStyle })}
                onClose={close}
              />
            );
          }
          if (styling.level === 'dynamic') {
            return (
              <FolderStyleSheet
                level="dynamic"
                style={grid.dynamicStyle}
                base={resolveFolderStyle({ ...grid, dynamicStyle: {} }, 'dynamic', undefined)}
                bottom={bottom}
                onChange={(dynamicStyle: FolderStyle) => saveGridSettings(live.current.data, { ...live.current.data.grid, dynamicStyle })}
                onClose={close}
              />
            );
          }
          const itemId = styling.itemId;
          const item = items.find(candidate => candidate.id === itemId);
          if (item === undefined || !isFolder(item.tile)) {
            return null;
          }
          return (
            <FolderStyleSheet
              level="one"
              style={item.tile.style ?? {}}
              base={resolveFolderStyle(grid, item.tile.kind, undefined)}
              bottom={bottom}
              onChange={(style: FolderStyle) =>
                save({ ...live.current.layout, items: live.current.layout.items.map(other => (other.id === itemId && isFolder(other.tile) ? { ...other, tile: withOwnStyle(other.tile, style) } : other)) })
              }
              onClose={close}
            />
          );
        })()}
      {gesturesFor !== null && renderGestures(gesturesFor)}
      {addingDynamic && <PresetSheet tags={allTags(data.tags)} bottom={state.insets.bottom + state.insets.dots} onPick={addDynamicRow} onClose={() => setAddingDynamic(false)} />}
      {editingRule !== null &&
        (() => {
          const item = items.find(candidate => candidate.id === editingRule);
          if (item?.tile.kind !== 'dynamic') {
            return null;
          }
          return (
            <RuleSheet
              name={item.tile.name}
              rule={item.tile.rule}
              facts={facts}
              apps={apps}
              grid={data.grid}
              bottom={state.insets.bottom + state.insets.dots}
              onChange={rule => saveRule(item.id, rule)}
              onClose={() => setEditingRule(null)}
            />
          );
        })()}
      {glanceFor !== null &&
        (() => {
          const item = layout.items.find(candidate => candidate.id === glanceFor);
          if (item === undefined || item.tile.kind !== 'glance') {
            return null;
          }
          return (
            <GlanceSheet
              tile={item.tile}
              apps={state.apps}
              bottom={state.insets.bottom + state.insets.dots}
              locationAllowed={state.access.location}
              onChange={(tile: GlanceTile) => save({ ...live.current.layout, items: live.current.layout.items.map(other => (other.id === glanceFor ? { ...other, tile } : other)) })}
              onClose={() => setGlanceFor(null)}
            />
          );
        })()}
      {tagging !== null && (
        <TagsSheet
          label={labelOf(tagging)}
          own={data.tags[tagging] ?? []}
          tags={data.tags}
          bottom={state.insets.bottom + state.insets.dots}
          onChange={list => setData({ [KEYS.tags]: toJson(withAppTags(live.current.data.tags, tagging, list)) })}
          onClose={() => setTagging(null)}
        />
      )}
      {addingAt !== null && (
        <AddPaneSheet
          panes={state.panes}
          offMap={state.offMap}
          selfId={state.paneId}
          size={portalSize(gridSize)}
          bottom={state.insets.bottom + state.insets.dots}
          onClose={() => setAddingAt(null)}
          onPick={paneId => addPortalAt(paneId, addingAt)}
          onCreate={pane => {
            const at = addingAt;
            setAddingAt(null);
            call({ type: 'addPane', pane: pane as unknown as Json }).then(added => {
              if (added === true) {
                addPortalAt(pane.id, at);
              }
            });
          }}
        />
      )}
      {searchOpen && (
        <SearchPanel
          state={state}
          data={data}
          overlay
          settingsAtStart={searchSettings}
          onDone={() => {
            setSearchOpen(false);
            setSearchSettings(false);
          }}
        />
      )}
      <Notices above={m.dockH} />
    </div>
  );
}
