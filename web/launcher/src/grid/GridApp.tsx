/**
 * The app grid page: the tiles, the dock and what opens over them. The parts: gridMenus.ts (menus), useGridDrag.ts and
 * DragLayer.tsx (drags), ResizeFrame.tsx, FolderTile.tsx and FolderOverlay.tsx (folders), portals.ts, and one file per
 * sheet. Drops and moves are the pure rules of drop.ts and grid.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { boundSwipes, type ItemGestures } from '../actions';
import { badgeFor } from '../badges';
import { ICON_SELECTOR, appName, launch, modeLocksGrid, openIconTile, saveGridSettings, savePane, tileName, useApps } from '../data';
import { rectOf, useWindowSize } from '../dom';
import { entryOf, reorderedTiles, type DragSource, type Layout } from '../drop';
import type { FocusMode } from '../focus';
import { coverApp, resolveFolderStyle, shownGestures, styleOf } from '../folderStyle';
import { addDynamic, addGlance, addPortal, drawOrder, portalSize, resizeItem, tileApps, updateDynamic } from '../grid';
import { KEYS, isFolder, isIconTile, newId, toJson, type DockEntry, type GridItem, type IconTile, type LauncherData } from '../model';
import { LONG_PRESS_MS, press, type Point } from '../press';
import type { LauncherState } from '../protocol';
import { missingAccess, ruleApps } from '../rules/match';
import { RECENT_RULE } from '../rules/presets';
import type { AppRule } from '../rules/rule';
import { allTags, withAppTags } from '../rules/tags';
import { runAction, type PageActions } from '../runner';
import { call, notify, onPortalClaim, setData } from '../store';
import { GlanceView, glanceTap } from '../ui/GlanceView';
import { layersOpen } from '../ui/layers';
import { Menu, type MenuRequest } from '../ui/Menu';
import { Notices } from '../ui/Notices';
import { Page, usePageCommands } from '../ui/Page';
import { SearchPanel } from '../ui/SearchPanel';
import { TileIcon } from '../ui/TileIcon';
import { WidgetFrame } from '../ui/WidgetFrame';
import { widgetTileSrc } from '../widget';
import { AddPaneSheet } from './AddPaneSheet';
import { DropPlace, DropZones, Ghost } from './DragLayer';
import { DYNAMIC_ORDER_HINT, phoneFacts, shortNote, slotsOf } from './dynamic';
import { askAccess, openNote } from './folderMenu';
import { FolderOverlay } from './FolderOverlay';
import { FolderStyleSheet } from './FolderStyleSheet';
import { FolderTile, type Slot } from './FolderTile';
import { GridGestures } from './GridGestures';
import { gridMenus, scaled, withTile, type GridSheet, type GridTool, type TileRef } from './gridMenus';
import type { GridNow, Overlay } from './gridNow';
import { GridSettingsSheet } from './GridSettingsSheet';
import { IconScaleBar, roundScale } from './IconScaleBar';
import { cellBox, dockSlotX, labelFit, metrics, scaledIcon, tileShape, translate } from './metrics';
import { overlayGeometry } from './overlayGeometry';
import { usePortals, type PortalPlace } from './portals';
import { PortalTile } from './PortalTile';
import { PresetSheet } from './PresetSheet';
import { ResizeFrame } from './ResizeFrame';
import { TagsSheet } from './TagsSheet';
import { TileSheet } from './TileSheet';
import { useGridDrag } from './useGridDrag';

const EMPTY: ReadonlyArray<GridItem> = [];
const NO_SLOTS: ReadonlyArray<Slot> = [];
/** A claim of a press (`portalClaim`) counts this long after the long press time: the claim comes through the phone. */
const CLAIM_SLACK_MS = 250;
const DOUBLE_TAP_MS = 320;

export function GridApp() {
  return <Page>{(state, { data, mode }) => <Grid state={state} data={data} mode={mode} />}</Page>;
}

/** `data` is the data as the focus mode `mode` shows it (README R81). */
function Grid({ state, data, mode }: { state: LauncherState; data: LauncherData; mode: FocusMode | null }) {
  const size = useWindowSize();
  const grid = data.grid;
  const m = useMemo(() => metrics(grid, size.width, size.height, state.insets), [grid, size, state.insets]);
  const apps = useApps(state.apps);
  const items = data.panes[state.paneId]?.items ?? EMPTY;
  const layout: Layout = useMemo(() => ({ items, dock: data.dock }), [items, data.dock]);
  const modeLocks = useMemo(() => modeLocksGrid(mode, state.paneId), [mode, state.paneId]);
  const locked = grid.lockLayout || modeLocks;
  /** What the rules of dynamic folders read (README R70). Usage and notifications stay on the phone. */
  const facts = useMemo(() => phoneFacts({ apps: state.apps, recents: state.recents, notifications: state.notifications }, data), [state.apps, state.recents, state.notifications, data]);
  /** They change in place: the tile keeps its cells. */
  const dynamicSlots = useMemo(
    () => new Map(items.flatMap(item => (item.tile.kind === 'dynamic' ? [[item.id, slotsOf(ruleApps(item.tile.rule, facts))] as const] : []))),
    [items, facts],
  );
  /** The tiles that a folder shows: its entries, or the apps of its rule now. */
  const folderSlots = (item: GridItem): ReadonlyArray<Slot> => (item.tile.kind === 'folder' ? item.tile.tiles : dynamicSlots.get(item.id) ?? NO_SLOTS);
  /** The gestures that an item acts on: a folder shown as its first app adds the tap and the swipe up (README R28). */
  const itemGestures = (item: GridItem): ItemGestures | undefined => (isFolder(item.tile) ? shownGestures(item.id, coverApp(item.tile, folderSlots(item)), item.gestures) : item.gestures);
  const badgeOf = (packageNames: ReadonlyArray<string>) => badgeFor(state.notifications, grid.notificationDots, packageNames);

  // --- What is open -------------------------------------------------------------------------------------------------

  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [sheet, setSheet] = useState<GridSheet | null>(null);
  const [tool, setTool] = useState<GridTool | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  /** `settings`: the search opens with Search settings (launcher settings' link). */
  const [search, setSearch] = useState<{ readonly settings: boolean } | null>(null);
  const closeAll = () => {
    setMenu(null);
    setSheet(null);
    setTool(null);
    setOverlay(null);
    setSearch(null);
  };
  const closeSheet = () => setSheet(null);
  const openFolder = (folderId: string) => setOverlay({ folderId, page: 0 });

  const opened = items.find(item => item.id === overlay?.folderId);
  // The recent apps of the action take the style of dynamic folders (README R85).
  const openStyle = opened !== undefined && isFolder(opened.tile) ? styleOf(grid, opened.tile) : resolveFolderStyle(grid, 'dynamic', undefined);
  const geometry = useMemo(() => overlayGeometry(size.width, size.height, state.insets, grid.iconSize, openStyle.columns), [size, state.insets, grid.iconSize, openStyle.columns]);

  const live = useRef({} as GridNow);
  live.current = { m, data, layout, gridSize: grid, apps, geometry, overlay, dynamicSlots, locked };

  // --- Changes of the layout ----------------------------------------------------------------------------------------

  const save = (next: Layout) => savePane(live.current.data, state.paneId, next.items, next.dock === live.current.layout.dock ? undefined : next.dock);
  const saveWithUndo = (next: Layout, what: string) => {
    const before = live.current.layout;
    save(next);
    notify(`Removed ${what}`, { label: 'Undo', run: () => save(before) }, 5000);
  };
  /** Adds a tile with `add`; when the grid has no room for it, says so. */
  const addItem = (room: 'cell' | 'row', add: (now: GridNow) => GridItem[] | null) => {
    const next = add(live.current);
    if (next === null) {
      notify(`The grid has no free ${room}. Make room first.`);
    } else {
      save({ ...live.current.layout, items: next });
    }
  };
  const saveRule = (folderId: string, rule: AppRule | null) => {
    if (rule === null) {
      notify('That list of the folder is full.');
      return;
    }
    save({ ...live.current.layout, items: updateDynamic(live.current.layout.items, folderId, dynamic => ({ ...dynamic, rule })) });
  };

  const menus = gridMenus({
    state,
    data,
    mode,
    apps,
    facts,
    live,
    modeLocks,
    slotsOf: folderSlots,
    openFolder,
    openSheet: setSheet,
    openTool: setTool,
    addGlance: () => addItem('row', now => addGlance(now.layout.items, now.gridSize)),
    save,
    saveWithUndo,
    saveRule,
  });
  const { drag, landed, ghostRef, handlers: dragHandlers } = useGridDrag({ live, setOverlay, closeAll, closeMenu: () => setMenu(null), save, saveWithUndo });

  // --- Actions (actions.ts) -----------------------------------------------------------------------------------------

  const pageActions: PageActions = {
    openFolder: itemId => {
      const folder = live.current.layout.items.find(item => item.id === itemId);
      if (folder === undefined || !isFolder(folder.tile)) {
        notify('That folder is not on this grid any more. Change the gesture.');
        return;
      }
      setMenu(null);
      openFolder(itemId);
    },
    openGridMenu: () => setMenu(menus.gridMenu({ x: innerWidth / 2, y: innerHeight / 2 })),
    openRecents: () => {
      setMenu(null);
      setOverlay({ folderId: null, page: 0 });
    },
    openSearch: () => {
      closeAll();
      setSearch({ settings: false });
    },
  };
  usePageCommands(data, pageActions, closeAll, command => {
    if (command.type === 'searchSettings') {
      setSearch({ settings: true });
    } else if (command.type === 'home' && command.again && state.panes.some(pane => pane.id === state.paneId && pane.x === 0 && pane.y === 0)) {
      runAction(data.gestures.home, data, pageActions);
    }
  });

  // --- Presses ------------------------------------------------------------------------------------------------------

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

  /** The pane in a portal that claimed a press last, and when (`claimPress`). */
  const claim = useRef({ paneId: '', at: 0 });
  useEffect(() => onPortalClaim(paneId => (claim.current = { paneId, at: Date.now() })), []);
  /** A pane in a portal that claimed this press keeps it: no menu, no drag of the portal (README R87). */
  const claimed = (source: DragSource) =>
    source.from === 'grid' && source.item.tile.kind === 'portal' && claim.current.paneId === source.item.tile.paneId && Date.now() - claim.current.at < LONG_PRESS_MS + CLAIM_SLACK_MS;

  /** A press on a tile: its gestures first, else `onTap` and the menu; keep holding and move to drag `source`. */
  const pressTile =
    (source: DragSource, gestures: ItemGestures | undefined, onTap: (element: HTMLElement, touched: EventTarget | null) => void, menuOf: (element: HTMLElement) => MenuRequest) =>
    (event: PointerEvent) => {
      const element = event.currentTarget as HTMLElement;
      const touched = event.target;
      const run = (action: ItemGestures['tap']) => action !== undefined && runAction(action, live.current.data, pageActions, element.querySelector(ICON_SELECTOR));
      press(event, {
        onTap: () => (gestures?.tap === undefined ? onTap(element, touched) : run(gestures.tap)),
        onLongPress: () => {
          if (gestures?.longPress === undefined && claimed(source)) {
            return null;
          }
          call({ type: 'haptic', kind: 'pick' });
          if (gestures?.longPress === undefined) {
            setMenu(menuOf(element));
          } else {
            run(gestures.longPress);
          }
          picturePortals();
          return !live.current.locked;
        },
        ...(boundSwipes(gestures) === '' ? {} : { onSwipe: direction => run(direction === 'up' ? gestures?.swipeUp : gestures?.swipeDown) }),
        ...dragHandlers(source, element),
      });
    };

  const openTile = (tile: IconTile, id: string, element: HTMLElement) => openIconTile(live.current.data, tile, id, element);

  /** `touched`: what the finger touched first, for a tile with parts (the At a Glance tile). */
  const tapItem = (item: GridItem, element: HTMLElement, touched: EventTarget | null) => {
    const tile = item.tile;
    if (isIconTile(tile)) {
      openTile(tile, item.id, element);
    } else if (tile.kind === 'folder' || (tile.kind === 'dynamic' && !askAccess(tile.rule, facts))) {
      openFolder(item.id);
    } else if (tile.kind === 'glance') {
      glanceTap(touched, tile, state, rectOf(element));
    }
  };

  const pressItem = (item: GridItem) =>
    pressTile(
      { from: 'grid', item },
      itemGestures(item),
      (element, touched) => tapItem(item, element, touched),
      element => menus.itemMenu(item, element),
    );

  const pressDockEntry = (entry: DockEntry) =>
    pressTile(
      { from: 'dock', entry },
      entry.gestures,
      element => openTile(entry.tile, entry.id, element),
      element => menus.dockMenu(entry, element),
    );

  /**
   * A tile in a folder: on the folder tile of the grid, or in the open folder. A tile of a dynamic folder (or of the
   * recent apps of the action, `folderId` null) is an app: a drag carries a copy of it to the grid, a folder or the dock.
   */
  const pressSlot = (folderId: string | null, slots: ReadonlyArray<Slot>) => (id: string) => {
    const slot = slots.find(candidate => candidate.id === id);
    if (slot === undefined) {
      throw new RangeError(`No tile ${id} in the folder`);
    }
    const folder = items.find(item => item.id === folderId);
    if (folder?.tile.kind !== 'folder') {
      const packageName = slot.id;
      return pressTile(
        { from: 'list', entry: { id: newId('app'), tile: { kind: 'app', packageName } } },
        undefined,
        element => {
          setOverlay(null);
          launch(live.current.data, packageName, element.querySelector(ICON_SELECTOR));
        },
        element => menus.dynamicAppMenu(folderId, packageName, element),
      );
    }
    // On the grid a tile inside a folder tile takes the folder's swipes, so the whole folder answers them.
    const { swipeUp, swipeDown } = (overlay?.folderId === folder.id ? undefined : folder.gestures) ?? {};
    return pressTile(
      { from: 'folder', folderId: folder.id, entry: slot },
      { ...(swipeUp === undefined ? {} : { swipeUp }), ...(swipeDown === undefined ? {} : { swipeDown }) },
      element => {
        setOverlay(null);
        openTile(slot.tile, slot.id, element);
      },
      element => menus.folderEntryMenu(folder.id, slot, element),
    );
  };

  const lastTap = useRef(0);
  const tapTimer = useRef(0);
  const tapEmpty = () => {
    if (layersOpen()) {
      closeAll();
      return;
    }
    const run = (trigger: 'tap' | 'doubleTap') => runAction(live.current.data.gestures[trigger], live.current.data, pageActions);
    const { tap, doubleTap } = live.current.data.gestures;
    const again = Date.now() - lastTap.current < DOUBLE_TAP_MS;
    lastTap.current = again ? 0 : Date.now();
    clearTimeout(tapTimer.current);
    if (doubleTap.kind === 'none') {
      run('tap');
    } else if (again) {
      run('doubleTap');
    } else if (tap.kind !== 'none') {
      // A single tap waits for a second one only when it has an action of its own.
      tapTimer.current = window.setTimeout(() => run('tap'), DOUBLE_TAP_MS);
    }
  };
  const pressEmpty = (event: PointerEvent) =>
    press(event, {
      onTap: tapEmpty,
      onLongPress: (at: Point) => {
        call({ type: 'haptic', kind: 'pick' });
        setMenu(menus.gridMenu(at));
        return false;
      },
    });

  // --- Where everything shows ---------------------------------------------------------------------------------------

  const resizing = tool?.kind === 'resize' ? tool : null;
  const draggedId = drag?.source.from === 'grid' ? drag.source.item.id : null;
  const draggedEntry = drag === null ? null : entryOf(drag.source);
  const previewAt = new Map(drag !== null && drag.settled && drag.target?.kind === 'cell' ? drag.preview?.items.map(item => [item.id, item]) : []);
  /** The cells of a tile now, with the drop preview and the resize frame. */
  const cellsOf = (item: GridItem) => {
    const at = item.id === draggedId ? item : previewAt.get(item.id) ?? item;
    const { w, h } = resizing?.itemId === item.id ? resizing : item;
    return { col: at.col, row: at.row, w, h };
  };
  const portalPlaces = items.flatMap((item): PortalPlace[] =>
    item.tile.kind === 'portal' ? [{ itemId: item.id, paneId: item.tile.paneId, shape: tileShape(m, grid, cellBox(m, cellsOf(item)), item.tile) }] : [],
  );
  // During a drag every portal may move (the tiles make room), so all show their pictures; a resize moves only its own.
  const movingPortals = new Set(portalPlaces.map(place => place.itemId).filter(itemId => drag !== null || itemId === resizing?.itemId));
  // Every other tile draws over the portals (README R77): a touch on its cells goes to the page.
  const overPortals = portalPlaces.length === 0 ? [] : items.filter(item => item.tile.kind !== 'portal' && item.id !== draggedId).map(item => cellBox(m, cellsOf(item)));
  const portals = usePortals(portalPlaces, movingPortals, overPortals);

  /** The tiles of a folder in the order of the drop, while a drop puts a tile in it; else null. */
  const reordered = (folderId: string) => (drag === null ? null : reorderedTiles(drag, folderId));
  /** The dragged tile in the folder `folderId`: it came from there, or the drop puts it there. Its place shows empty. */
  const hiddenIn = (folderId: string): string | null =>
    draggedEntry !== null && ((drag?.source.from === 'folder' && drag.source.folderId === folderId) || reordered(folderId) !== null) ? draggedEntry.id : null;

  /** The size of an app's icon and whether its name shows: the scale of the size bar while it is open for this app. */
  const iconOf = (tile: IconTile, ref: TileRef, scale: number | undefined, width: number, height: number, labels: boolean) => {
    const shown = tool?.kind === 'scale' && JSON.stringify(tool.of) === JSON.stringify(ref) ? tool.scale : scale;
    return scaledIcon(m.iconSize, tile.kind === 'app' ? shown ?? 1 : 1, width, height, labels);
  };

  const tileView = (item: GridItem) => {
    const { tile } = item;
    const cells = cellsOf(item);
    const box = cellBox(m, cells);
    const name = tileName(tile, state, apps);
    const swipes = boundSwipes(itemGestures(item));
    const common = { onPointerDown: pressItem(item), 'aria-label': name, 'data-florb-swipe': swipes || undefined };
    if (isIconTile(tile)) {
      const icon = iconOf(tile, { kind: 'item', itemId: item.id }, item.iconScale, box.width, box.height, grid.showLabels);
      return (
        <div class="tile press" role="button" tabIndex={0} {...common}>
          <TileIcon tile={tile} apps={apps} size={icon.size} shape={grid.iconShape} privateImages badge={badgeOf(tileApps(tile))} />
          {icon.label && (
            <div class="label" dir="auto">
              {name}
            </div>
          )}
        </div>
      );
    }
    switch (tile.kind) {
      case 'portal':
        return <PortalTile name={name} showName={tile.showName === true} cells={box} shape={tileShape(m, grid, box, tile)} view={portals.view(item.id)} onPointerDown={common.onPointerDown} />;
      case 'glance':
        return (
          <div class="tile glance-tile press" role="group" {...common}>
            <GlanceView tile={tile} width={box.width} height={box.height} state={state} />
          </div>
        );
      case 'widget':
        return (
          <div class="tile widget press" role="group" {...common}>
            <WidgetFrame src={widgetTileSrc(state.paneId, item.id, tile.widget)} title={name} />
          </div>
        );
      case 'folder':
      case 'dynamic': {
        // A folder and a dynamic folder draw the same way (README R85); only their tiles and labels differ.
        const slots = reordered(item.id) ?? folderSlots(item);
        const note = tile.kind === 'dynamic' ? shortNote(missingAccess(tile.rule, facts)) : undefined;
        return (
          <FolderTile
            kind={tile.kind}
            style={styleOf(grid, tile)}
            name={tile.name}
            slots={slots}
            overflow={tile.overflow}
            w={cells.w}
            h={cells.h}
            apps={apps}
            grid={grid}
            iconSize={m.iconSize}
            cellW={m.cellW}
            cellH={m.cellH}
            hidden={tile.kind === 'dynamic' ? null : hiddenIn(item.id)}
            dropping={reordered(item.id) !== null}
            cover={coverApp(tile, folderSlots(item))}
            {...(note === undefined ? {} : { note })}
            privateImages
            swipes={swipes}
            label={tile.kind === 'folder' ? name : note === undefined ? `Dynamic folder ${name}` : `${name}: allow access`}
            pressFolder={common.onPointerDown}
            pressSlot={pressSlot(item.id, slots)}
            badgeOf={badgeOf}
          />
        );
      }
    }
  };

  // The dragged dock tile keeps its element until the drag ends: the touch belongs to it (press.ts).
  const previewDock = drag?.preview?.dock ?? layout.dock;
  const dockShown = drag?.source.from === 'dock' && !previewDock.some(entry => entry.id === draggedEntry?.id) ? [...previewDock, drag.source.entry] : previewDock;

  const overlayView = () => {
    if (overlay === null || (overlay.folderId !== null && (opened === undefined || !isFolder(opened.tile)))) {
      return null;
    }
    const tile = opened !== undefined && isFolder(opened.tile) ? opened.tile : null;
    const rule = tile === null ? RECENT_RULE : tile.kind === 'dynamic' ? tile.rule : null;
    // While a tile drags inside, the order of the drop.
    const placing = opened === undefined ? null : reordered(opened.id);
    const slots = placing ?? (opened === undefined ? slotsOf(ruleApps(RECENT_RULE, facts)) : folderSlots(opened));
    const hidden = tile?.kind === 'folder' && opened !== undefined ? hiddenIn(opened.id) : null;
    return (
      <FolderOverlay
        // Another folder that opens under the drag (README R58) is a new view: no scroll or name field of the last one.
        key={overlay.folderId ?? 'recents'}
        style={openStyle}
        {...(tile?.kind === 'dynamic' ? { hint: DYNAMIC_ORDER_HINT } : {})}
        name={tile?.name ?? 'Recent apps'}
        slots={slots}
        apps={apps}
        grid={grid}
        geometry={geometry}
        renamable={tile !== null && !locked}
        hidden={hidden}
        dropAt={placing === null || hidden === null ? null : placing.findIndex(entry => entry.id === hidden)}
        leaving={drag !== null && drag.inFolder === null}
        {...(rule === null ? {} : { note: openNote(missingAccess(rule, facts)) })}
        page={overlay.page}
        onPage={page => setOverlay(current => current && { ...current, page })}
        pressSlot={pressSlot(overlay.folderId, slots)}
        onClose={() => setOverlay(null)}
        onRename={name => opened !== undefined && save(withTile(live.current.layout, opened.id, now => (isFolder(now) ? { ...now, name } : now)))}
        badgeOf={badgeOf}
      />
    );
  };

  const toolView = () => {
    if (tool === null) {
      return null;
    }
    if (tool.kind === 'scale') {
      const ref = tool.of;
      const row = ref.kind === 'item' ? items.find(item => item.id === ref.itemId)?.row : undefined;
      return (
        <IconScaleBar
          scale={tool.scale}
          // Away from the app: at the bottom for an app in the top half of the grid, else at the top (a dock app).
          at={row !== undefined && row < grid.rows / 2 ? { bottom: m.height - m.dockTop + 8 } : { top: state.insets.top + 8 }}
          onInput={scale => setTool({ ...tool, scale })}
          onCommit={scale => save(scaled(live.current.layout, tool.of, roundScale(scale)))}
          onDone={() => setTool(null)}
        />
      );
    }
    const item = items.find(candidate => candidate.id === tool.itemId);
    return item === undefined ? null : (
      <ResizeFrame
        m={m}
        shape={tileShape(m, grid, cellBox(m, cellsOf(item)), item.tile)}
        w={tool.w}
        h={tool.h}
        top={state.insets.top}
        onSize={(w, h) => setTool({ ...tool, w, h })}
        onEnd={(w, h, lifted) => {
          const resized = lifted ? resizeItem(live.current.layout.items, item.id, w, h, live.current.gridSize, grid.allowOverlap) : null;
          if (resized !== null) {
            save({ ...live.current.layout, items: resized });
          } else {
            // The new size covers another tile or leaves the grid, or the touch was lost: back to the stored size.
            setTool(current => (current?.kind === 'resize' ? { ...current, w: item.w, h: item.h } : current));
          }
        }}
        onDone={() => setTool(null)}
      />
    );
  };

  const sheetView = () => {
    if (sheet === null) {
      return null;
    }
    switch (sheet.kind) {
      case 'settings':
        return <GridSettingsSheet data={data} onClose={closeSheet} onGestures={() => setSheet({ kind: 'gestures', of: null })} onFolderStyle={level => setSheet({ kind: 'folderStyle', level })} />;
      case 'folderStyle': {
        const [key, kind] = sheet.level === 'all' ? (['folderStyle', 'folder'] as const) : (['dynamicStyle', 'dynamic'] as const);
        const base = resolveFolderStyle({ ...grid, ...(sheet.level === 'all' ? { folderStyle: {} } : {}), dynamicStyle: {} }, kind, undefined);
        return <FolderStyleSheet level={sheet.level} style={grid[key]} base={base} onChange={style => saveGridSettings(live.current.data, { ...live.current.data.grid, [key]: style })} onClose={closeSheet} />;
      }
      case 'gestures':
        return <GridGestures of={sheet.of} state={state} data={data} layout={layout} apps={apps} save={save} onOpen={of => setSheet({ kind: 'gestures', of })} onClose={closeSheet} />;
      case 'presets':
        return (
          <PresetSheet
            tags={allTags(data.tags)}
            onPick={preset => {
              closeSheet();
              addItem('row', now => addDynamic(now.layout.items, now.gridSize, preset));
            }}
            onClose={closeSheet}
          />
        );
      case 'pane':
        return <AddPaneSheet state={state} size={portalSize(grid)} onPick={paneId => addItem('cell', now => addPortal(now.layout.items, now.gridSize, paneId, sheet))} onClose={closeSheet} />;
      case 'tags':
        return (
          <TagsSheet
            label={appName(apps, sheet.packageName)}
            own={data.tags[sheet.packageName] ?? []}
            tags={data.tags}
            onChange={list => setData({ [KEYS.tags]: toJson(withAppTags(live.current.data.tags, sheet.packageName, list)) })}
            onClose={closeSheet}
          />
        );
      default: {
        const { kind, itemId } = sheet;
        const tile = items.find(item => item.id === itemId)?.tile;
        return <TileSheet kind={kind} tile={tile} state={state} data={data} apps={apps} facts={facts} onChange={next => save(withTile(live.current.layout, itemId, () => next))} onClose={closeSheet} />;
      }
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, '--label-fit': labelFit(m) }} onPointerDown={pressEmpty}>
      {drag?.target?.kind === 'merge' && <DropPlace drag={drag} now={live.current} />}
      {drawOrder(items).map(item => {
        const box = cellBox(m, cellsOf(item));
        // A live portal moves at once: the pane's view behind the page jumps to the new box too.
        const still = item.id === landed || (item.tile.kind === 'portal' && portals.view(item.id).picture === null);
        const target = drag?.target?.kind === 'merge' && drag.target.itemId === item.id;
        return (
          <div
            key={item.id}
            class={`item${item.id === draggedId ? ' lifted' : ''}${still ? ' no-anim' : ''}${target ? ' merge-target' : ''}`}
            style={{ transform: translate(box.x, box.y), width: `${box.width}px`, height: `${box.height}px` }}
          >
            {tileView(item)}
          </div>
        );
      })}
      {drag?.target?.kind === 'cell' && <DropPlace drag={drag} now={live.current} />}
      {grid.dockEnabled && (
        <div class="dock" style={{ top: `${m.dockTop}px`, height: `${m.dockH}px` }}>
          {dockShown.map((entry, index) => (
            <div
              key={entry.id}
              class="dock-slot"
              style={{ width: `${m.cellW}px`, transform: translate(dockSlotX(m, previewDock.length, Math.min(index, previewDock.length)), 0), opacity: entry.id === draggedEntry?.id ? 0 : 1 }}
            >
              <div class="press" role="button" tabIndex={0} onPointerDown={pressDockEntry(entry)} aria-label={tileName(entry.tile, state, apps)} data-florb-swipe={boundSwipes(entry.gestures) || undefined}>
                <TileIcon
                  tile={entry.tile}
                  apps={apps}
                  size={iconOf(entry.tile, { kind: 'dock', entryId: entry.id }, entry.iconScale, m.cellW, m.dockH, false).size}
                  shape={grid.iconShape}
                  privateImages
                  badge={badgeOf(tileApps(entry.tile))}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {drag?.target?.kind === 'dock' && <DropPlace drag={drag} now={live.current} />}
      {toolView()}
      {overlayView()}
      {drag !== null && drag.inFolder === null && <DropZones drag={drag} height={m.zoneH} />}
      {drag !== null && <Ghost drag={drag} apps={apps} grid={grid} picture={draggedId === null ? null : portals.view(draggedId).picture} boxRef={ghostRef} />}
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {sheetView()}
      {search !== null && <SearchPanel state={state} data={data} overlay settingsAtStart={search.settings} onDone={() => setSearch(null)} />}
      <Notices above={m.dockH} />
    </div>
  );
}
