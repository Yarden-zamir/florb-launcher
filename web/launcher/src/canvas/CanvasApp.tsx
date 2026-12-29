/**
 * The canvas pane (README R75): tiles anywhere, at any size, turned and in layers. It shows the same tiles as an app
 * grid with the same views (TileIcon, FolderTile, WidgetFrame, PortalTile, GlanceView) and the same menus and sheets.
 * Long-press a tile for its menu; keep holding and move to drag it. "Size and turn" shows a frame with a size handle
 * and a turn handle. Long-press an empty place to add a tile there. `canvas.ts` has the rules.
 */
import { useMemo, useRef, useState } from 'preact/hooks';
import { badgeFor } from '../badges';
import { added, canTurn, canvasIcon, DEFAULT_TEXT, folderCells, layered, moved, removed, replaced, resized, rotationOf, turned, type LayerMove } from '../canvas';
import { appEntries, openIconTile, tileName, useApps } from '../data';
import { rectOf, useWindowSize } from '../dom';
import { coverApp, resolveFolderStyle, styleOf } from '../folderStyle';
import { DEFAULT_GLANCE } from '../glance';
import { drawOrder, tileApps } from '../grid';
import { AddPaneSheet } from '../grid/AddPaneSheet';
import { phoneFacts, shortNote, slotsOf } from '../grid/dynamic';
import { askAccess, folderEntries } from '../grid/folderMenu';
import { FolderOverlay } from '../grid/FolderOverlay';
import { FolderTile } from '../grid/FolderTile';
import { PORTAL_MINI } from '../grid/gridMenus';
import { overlayGeometry } from '../grid/overlayGeometry';
import { usePortals, type PortalPlace } from '../grid/portals';
import { PortalTile } from '../grid/PortalTile';
import { PresetSheet } from '../grid/PresetSheet';
import { TileSheet, type TileSheetKind } from '../grid/TileSheet';
import { EMPTY_CANVAS, KEYS, NAME_LIMIT, isFolder, isIconTile, newId, toJson, type AnyFolderTile, type CanvasData, type CanvasItem, type CanvasTile, type DockEntry, type LauncherData, type TextTile, type Tile } from '../model';
import { followPointer, press, type Point } from '../press';
import type { Bounds, LauncherState } from '../protocol';
import { missingAccess, ruleApps } from '../rules/match';
import type { Preset } from '../rules/presets';
import { allTags } from '../rules/tags';
import { call, notify, setData } from '../store';
import { AppList } from '../ui/AppList';
import { GlanceView, glanceTap } from '../ui/GlanceView';
import { useLayer } from '../ui/layers';
import { Menu, type MenuEntry, type MenuRequest } from '../ui/Menu';
import { Notices } from '../ui/Notices';
import { Page, usePageCommands } from '../ui/Page';
import { SearchPanel } from '../ui/SearchPanel';
import { Choice, Sheet, Stepper, Toggle } from '../ui/Sheet';
import { TileIcon } from '../ui/TileIcon';
import { WidgetFrame } from '../ui/WidgetFrame';
import { EXAMPLE_WIDGET, widgetTileSrc } from '../widget';

/** The corner of a portal on a canvas, like a widget's (README R59). */
const PORTAL_RADIUS = 16;
const ALIGN_NAMES = { start: 'Left', center: 'Centre', end: 'Right' } as const;
const JUSTIFY = { start: 'flex-start', center: 'center', end: 'flex-end' } as const;

/** The upright box around an item that may be turned. */
function aroundBox(item: CanvasItem): Bounds {
  const angle = (rotationOf(item) * Math.PI) / 180;
  const width = Math.abs(item.w * Math.cos(angle)) + Math.abs(item.h * Math.sin(angle));
  const height = Math.abs(item.w * Math.sin(angle)) + Math.abs(item.h * Math.cos(angle));
  return { x: item.x + item.w / 2 - width / 2, y: item.y + item.h / 2 - height / 2, width, height };
}

export function CanvasApp() {
  return <Page>{(state, { data }) => <Canvas state={state} data={data} />}</Page>;
}

/** A change of one item's box that shows while the finger moves; it is stored when the finger lifts. */
type Live = { readonly id: string; readonly item: CanvasItem };

type SheetState =
  | { readonly kind: 'apps'; readonly at: Point; readonly folderId: string | null }
  | { readonly kind: 'presets'; readonly at: Point }
  | { readonly kind: 'pane'; readonly at: Point }
  | { readonly kind: 'text'; readonly itemId: string }
  | { readonly kind: TileSheetKind; readonly itemId: string };

function Canvas({ state, data }: { state: LauncherState; data: LauncherData }) {
  const size = useWindowSize();
  const apps = useApps(state.apps);
  const canvas = data.canvases[state.paneId] ?? EMPTY_CANVAS;
  const locked = data.grid.lockLayout;
  const facts = useMemo(() => phoneFacts({ apps: state.apps, recents: state.recents, notifications: state.notifications }, data), [state.apps, state.recents, state.notifications, data]);

  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  /** The tiles that a folder shows: its entries, or the apps of its rule now. */
  const slotsIn = (tile: AnyFolderTile): ReadonlyArray<DockEntry> => (tile.kind === 'folder' ? tile.tiles : slotsOf(ruleApps(tile.rule, facts)));
  const openedTile = openFolder === null ? undefined : canvas.items.find(item => item.id === openFolder)?.tile;
  // The open folder's style (README R85): its columns set the geometry.
  const openStyle = openedTile !== undefined && isFolder(openedTile) ? styleOf(data.grid, openedTile) : resolveFolderStyle(data.grid, 'folder', undefined);
  const geometry = useMemo(
    () => overlayGeometry(size.width, size.height, state.insets, data.grid.iconSize, openStyle.columns),
    [size, state.insets, data.grid.iconSize, openStyle.columns],
  );
  const [folderPage, setFolderPage] = useState(0);
  const openFolderOf = (itemId: string) => {
    setFolderPage(0);
    setOpenFolder(itemId);
  };
  const [searchOpen, setSearchOpen] = useState(false);

  // Press handlers live as long as one press: they read the newest canvas from here.
  const current = useRef({ canvas, data });
  current.current = { canvas, data };

  const save = (next: CanvasData) => setData({ [KEYS.canvas(state.paneId)]: toJson(next) });
  const saveItems = (items: ReadonlyArray<CanvasItem>) => save({ ...current.current.canvas, items });
  const itemOf = (id: string) => current.current.canvas.items.find(item => item.id === id);

  const closeAll = () => {
    setMenu(null);
    setEditing(null);
    setSheet(null);
    setOpenFolder(null);
    setSearchOpen(false);
  };
  const openSearch = () => {
    closeAll();
    setSearchOpen(true);
  };
  usePageCommands(data, { openSearch }, closeAll);
  useLayer(() => setEditing(null), { open: editing !== null });

  const add = (tile: CanvasTile, at: Point): string | null => {
    const next = added(current.current.canvas, tile, at, size.width);
    if (next === null) {
      notify('The canvas is full: remove a tile first.');
      return null;
    }
    save(next);
    return next.items[next.items.length - 1].id;
  };

  const remove = (item: CanvasItem) => {
    const before = current.current.canvas.items;
    saveItems(removed(before, item.id));
    notify('Removed', { label: 'Undo', run: () => saveItems(before) });
  };

  // --- Portals ---------------------------------------------------------------------------------------------------
  const shown = (item: CanvasItem) => (live?.id === item.id ? live.item : item);
  const places: PortalPlace[] = canvas.items.flatMap(item => {
    const box = shown(item);
    return item.tile.kind === 'portal' ? [{ itemId: item.id, paneId: item.tile.paneId, shape: { x: box.x, y: box.y, width: box.w, height: box.h, radius: PORTAL_RADIUS } }] : [];
  });
  // Tiles draw over the portals; a turned tile reports the box around it, so a touch near its corners goes to the page.
  const overPortals = canvas.items.filter(item => item.tile.kind !== 'portal').map(item => aroundBox(shown(item)));
  const portals = usePortals(places, new Set(live === null ? [] : [live.id]), overPortals);
  const nameOf = (tile: Tile) => tileName(tile, state, apps);

  // --- Menus -------------------------------------------------------------------------------------------------------
  const layerEntries = (item: CanvasItem): MenuEntry[] => {
    const move = (to: LayerMove) => () => saveItems(layered(current.current.canvas.items, item.id, to));
    return [
      { label: canTurn(item.tile) ? 'Size and turn' : 'Size', icon: 'resize', run: () => setEditing(item.id) },
      { label: 'Bring to front', icon: 'cover', run: move('front') },
      { label: 'Bring forward', run: move('forward') },
      { label: 'Send backward', run: move('backward') },
      { label: 'Send to back', run: move('back') },
      ...(rotationOf(item) === 0 ? [] : [{ label: 'Turn upright', run: () => saveItems(replaced(current.current.canvas.items, turned(item, 0, false))) }]),
      { label: 'Remove', icon: 'remove', danger: true, run: () => remove(item) },
    ];
  };

  const itemMenu = (item: CanvasItem, element: HTMLElement): MenuRequest => {
    const tile = item.tile;
    const anchor = rectOf(element);
    const edit = locked ? [] : layerEntries(item);
    switch (tile.kind) {
      case 'app':
        return { anchor, shortcutsOf: tile.packageName, entries: [...edit, ...appEntries(tile.packageName)] };
      case 'shortcut':
      case 'contact':
      case 'link':
      case 'unknown':
        return { anchor, title: tile.label, entries: edit };
      case 'text':
        return { anchor, title: 'Text', entries: [...(locked ? [] : [{ label: 'Edit text…', icon: 'settings' as const, run: () => setSheet({ kind: 'text', itemId: item.id }) }]), ...edit] };
      case 'glance':
        return { anchor, title: 'At a Glance', entries: [{ label: 'Settings…', icon: 'settings', run: () => setSheet({ kind: 'glance', itemId: item.id }) }, ...edit] };
      case 'folder':
      case 'dynamic': {
        // One menu for both kinds (README R85).
        const saveTile = (change: (folder: AnyFolderTile) => AnyFolderTile) => saveItems(replaced(current.current.canvas.items, { ...item, tile: change(tile) }));
        return {
          anchor,
          title: tile.name,
          entries: [
            ...folderEntries({
              tile,
              slots: slotsIn(tile),
              facts,
              locked,
              own: locked || tile.kind === 'dynamic' ? [] : [{ label: 'Add app…', icon: 'grid', run: () => setSheet({ kind: 'apps', at: { x: 0, y: 0 }, folderId: item.id }) }],
              onOpen: () => openFolderOf(item.id),
              onRules: () => setSheet({ kind: 'rules', itemId: item.id }),
              onStyle: () => setSheet({ kind: 'style', itemId: item.id }),
              change: saveTile,
            }),
            ...edit,
          ],
        };
      }
      case 'portal':
        return {
          anchor,
          title: nameOf(tile),
          entries: [{ label: 'Open as a mini pane', icon: 'open', run: () => call({ type: 'openMiniPane', paneId: tile.paneId, ...PORTAL_MINI, anchor }) }, ...edit],
        };
      case 'widget':
        return { anchor, title: 'Widget', entries: edit };
    }
  };

  const emptyMenu = (at: Point): MenuRequest => ({
    anchor: { x: at.x, y: at.y, width: 0, height: 0 },
    entries: [
      ...(locked
        ? []
        : [
            { label: 'Add app…', icon: 'grid' as const, run: () => setSheet({ kind: 'apps', at, folderId: null }) },
            {
              label: 'Add text',
              icon: 'settings' as const,
              run: () => {
                const id = add(DEFAULT_TEXT, at);
                if (id !== null) {
                  setSheet({ kind: 'text', itemId: id });
                }
              },
            },
            { label: 'Add folder', icon: 'open' as const, run: () => add({ kind: 'folder', name: 'Folder', tiles: [], overflow: 'preview' }, at) },
            { label: 'Add dynamic folder…', icon: 'recents' as const, run: () => setSheet({ kind: 'presets', at }) },
            { label: 'Add At a Glance', icon: 'calendar' as const, run: () => add(DEFAULT_GLANCE, at) },
            { label: 'Add widget', icon: 'cover' as const, run: () => add({ kind: 'widget', widget: EXAMPLE_WIDGET }, at) },
            { label: 'Add pane here…', icon: 'cover' as const, run: () => setSheet({ kind: 'pane', at }) },
            { label: canvas.snap ? 'Snap to grid: on' : 'Snap to grid: off', icon: 'grid' as const, run: () => save({ ...current.current.canvas, snap: !current.current.canvas.snap }) },
          ]),
      { label: 'Launcher settings', icon: 'settings', run: () => call({ type: 'openSettings' }) },
      { label: 'Wallpaper', icon: 'wallpaper', run: () => call({ type: 'pickWallpaper' }) },
    ],
  });

  // --- Presses -----------------------------------------------------------------------------------------------------
  const tapItem = (item: CanvasItem, element: HTMLElement, target: EventTarget | null) => {
    const tile = item.tile;
    if (isIconTile(tile)) {
      openIconTile(current.current.data, tile, item.id, element);
      return;
    }
    // A folder shown as its first app opens that app; Open in its menu opens the folder (README R28, R85).
    const cover = isFolder(tile) ? coverApp(tile, slotsIn(tile)) : null;
    if (cover !== null) {
      openIconTile(current.current.data, { kind: 'app', packageName: cover }, item.id, element);
      return;
    }
    switch (tile.kind) {
      case 'folder':
      case 'dynamic':
        if (tile.kind === 'folder' || !askAccess(tile.rule, facts)) {
          openFolderOf(item.id);
        }
        return;
      case 'glance':
        glanceTap(target, tile, state, rectOf(element));
        return;
      case 'text':
      case 'widget':
      case 'portal':
        return;
    }
  };

  const pressItem = (item: CanvasItem) => (event: PointerEvent) => {
    if (editing !== null) {
      // While a frame shows, a press on another tile only ends the frame.
      event.stopPropagation();
      if (editing !== item.id) {
        setEditing(null);
      }
      return;
    }
    const element = event.currentTarget as HTMLElement;
    const target = event.target;
    let from: Point = { x: 0, y: 0 };
    press(event, {
      onTap: () => tapItem(item, element, target),
      onLongPress: () => {
        call({ type: 'haptic', kind: 'pick' });
        if (item.tile.kind === 'portal') {
          portals.picture(item.id);
        }
        setMenu(itemMenu(item, element));
        return !locked;
      },
      onDragStart: start => {
        setMenu(null);
        from = start;
      },
      onDragMove: now => {
        const base = itemOf(item.id);
        if (base !== undefined) {
          setLive({ id: item.id, item: moved(base, base.x + now.x - from.x, base.y + now.y - from.y, current.current.canvas.snap) });
        }
      },
      onDragEnd: (now, cancelled) => {
        const base = itemOf(item.id);
        setLive(null);
        if (base !== undefined && !cancelled) {
          saveItems(replaced(current.current.canvas.items, moved(base, base.x + now.x - from.x, base.y + now.y - from.y, current.current.canvas.snap)));
          call({ type: 'haptic', kind: 'drop' });
        }
      },
    });
  };

  const pressEmpty = (event: PointerEvent) => {
    if (editing !== null) {
      setEditing(null);
      return;
    }
    press(event, {
      onLongPress: at => {
        call({ type: 'haptic', kind: 'pick' });
        setMenu(emptyMenu(at));
        return false;
      },
    });
  };

  /** A handle of the frame: it follows the finger at once, with no long press, and stores the box when it lifts. */
  const pressHandle = (item: CanvasItem, kind: 'size' | 'turn') => (event: PointerEvent) => {
    event.stopPropagation();
    const base = item;
    const cx = base.x + base.w / 2;
    const cy = base.y + base.h / 2;
    const start = { x: event.clientX, y: event.clientY };
    const angle = (rotationOf(base) * Math.PI) / 180;
    const snap = current.current.canvas.snap;
    const boxAt = (x: number, y: number): CanvasItem => {
      if (kind === 'turn') {
        return turned(base, (Math.atan2(y - cy, x - cx) * 180) / Math.PI + 90, snap);
      }
      // The size grows on both sides around the centre, so the corner stays under the finger at any turn.
      const dx = x - start.x;
      const dy = y - start.y;
      const local = { x: dx * Math.cos(angle) + dy * Math.sin(angle), y: -dx * Math.sin(angle) + dy * Math.cos(angle) };
      const next = resized(base, base.w + 2 * local.x, base.h + 2 * local.y, snap);
      return moved(next, cx - next.w / 2, cy - next.h / 2, false);
    };
    let next = base;
    followPointer(
      event,
      now => {
        next = boxAt(now.x, now.y);
        setLive({ id: base.id, item: next });
      },
      lifted => {
        setLive(null);
        if (lifted) {
          saveItems(replaced(current.current.canvas.items, next));
        }
      },
    );
  };

  // --- Views -------------------------------------------------------------------------------------------------------
  const badgeOf = (packageNames: ReadonlyArray<string>) => badgeFor(state.notifications, data.grid.notificationDots, packageNames);

  const tileView = (item: CanvasItem) => {
    const tile = item.tile;
    const box = shown(item);
    if (isIconTile(tile)) {
      const icon = canvasIcon(box, data.grid.showLabels);
      const name = nameOf(tile);
      return (
        <div class="tile press" role="button" tabIndex={0} aria-label={name}>
          <TileIcon tile={tile} apps={apps} size={icon.size} shape={data.grid.iconShape} privateImages badge={badgeOf(tileApps(tile))} />
          {icon.label && (
            <div class="label" dir="auto">
              {name}
            </div>
          )}
        </div>
      );
    }
    switch (tile.kind) {
      case 'text':
        return (
          <div class="canvas-text" dir="auto" style={{ fontSize: `${tile.size}px`, fontWeight: tile.bold ? 700 : 400, textAlign: tile.align, justifyContent: JUSTIFY[tile.align] }}>
            {tile.text}
          </div>
        );
      case 'glance':
        return (
          <div class="tile glance-tile press" role="group" aria-label={nameOf(tile)}>
            <GlanceView tile={tile} width={box.w} height={box.h} state={state} />
          </div>
        );
      case 'widget':
        return (
          <div class="tile widget press" role="group" aria-label={nameOf(tile)}>
            <WidgetFrame src={widgetTileSrc(state.paneId, item.id, tile.widget)} title={nameOf(tile)} />
          </div>
        );
      case 'portal': {
        const cells = { x: box.x, y: box.y, width: box.w, height: box.h };
        return <PortalTile name={nameOf(tile)} showName={false} cells={cells} shape={{ ...cells, radius: PORTAL_RADIUS }} view={portals.view(item.id)} onPointerDown={() => undefined} />;
      }
      case 'folder':
      case 'dynamic': {
        const cells = folderCells(box);
        const slots = slotsIn(tile);
        const note = tile.kind === 'dynamic' ? shortNote(missingAccess(tile.rule, facts)) : undefined;
        return (
          <FolderTile
            kind={tile.kind}
            style={styleOf(data.grid, tile)}
            name={tile.name}
            slots={slots}
            overflow={tile.overflow}
            w={cells.w}
            h={cells.h}
            apps={apps}
            grid={data.grid}
            iconSize={Math.max(20, Math.min(data.grid.iconSize, cells.cellW - 12, cells.cellH - 28))}
            cellW={cells.cellW}
            cellH={cells.cellH}
            hidden={null}
            dropping={false}
            cover={coverApp(tile, slots)}
            {...(note === undefined ? {} : { note })}
            privateImages
            swipes=""
            label={tile.kind === 'folder' ? nameOf(tile) : `Dynamic folder ${tile.name}`}
            pressFolder={() => undefined}
            pressSlot={() => () => undefined}
            badgeOf={badgeOf}
          />
        );
      }
    }
  };

  const frame = (() => {
    const item = editing === null ? undefined : canvas.items.find(candidate => candidate.id === editing);
    if (item === undefined) {
      return null;
    }
    const box = shown(item);
    return (
      <div class="canvas-frame" style={{ transform: `translate(${box.x}px, ${box.y}px) rotate(${rotationOf(box)}deg)`, width: `${box.w}px`, height: `${box.h}px` }}>
        <div class="canvas-size" onPointerDown={pressHandle(item, 'size')} aria-label="Size" />
        {canTurn(item.tile) && <div class="canvas-turn" onPointerDown={pressHandle(item, 'turn')} aria-label="Turn" />}
      </div>
    );
  })();

  const folderView = (() => {
    const item = openFolder === null ? undefined : canvas.items.find(candidate => candidate.id === openFolder);
    if (item === undefined || (item.tile.kind !== 'folder' && item.tile.kind !== 'dynamic')) {
      return null;
    }
    const tile = item.tile;
    const rename = (name: string) => {
      const clean = name.trim().slice(0, NAME_LIMIT);
      if (clean !== '' && !locked) {
        saveItems(replaced(current.current.canvas.items, { ...item, tile: { ...tile, name: clean } }));
      }
    };
    const entries = slotsIn(tile);
    const pressSlot = (id: string) => (event: PointerEvent) => {
      const element = event.currentTarget as HTMLElement;
      const entry = entries.find(candidate => candidate.id === id);
      if (entry === undefined) {
        throw new RangeError(`No tile ${id} in folder ${item.id}`);
      }
      press(event, {
        onTap: () => {
          setOpenFolder(null);
          openIconTile(current.current.data, entry.tile, entry.id, element);
        },
        onLongPress: () => {
          if (tile.kind === 'folder' && !locked) {
            setMenu({
              anchor: rectOf(element),
              entries: [{ label: 'Remove from folder', icon: 'remove', danger: true, run: () => saveItems(replaced(current.current.canvas.items, { ...item, tile: { ...tile, tiles: tile.tiles.filter(other => other.id !== id) } })) }],
            });
          }
          return false;
        },
      });
    };
    return (
      <FolderOverlay
        key={item.id}
        style={openStyle}
        {...(tile.kind === 'dynamic' ? { hint: 'Its rule sorts these apps.' } : {})}
        name={tile.name}
        slots={entries}
        apps={apps}
        grid={data.grid}
        geometry={geometry}
        renamable={!locked}
        hidden={null}
        dropAt={null}
        leaving={false}
        page={folderPage}
        onPage={setFolderPage}
        pressSlot={pressSlot}
        onClose={() => setOpenFolder(null)}
        onRename={rename}
        badgeOf={badgeOf}
      />
    );
  })();

  const sheetView = (() => {
    if (sheet === null) {
      return null;
    }
    const close = () => setSheet(null);
    switch (sheet.kind) {
      case 'apps':
        return (
          <AppList
            title={sheet.folderId === null ? 'Add app' : 'Add app to the folder'}
            apps={state.apps.filter(app => !app.hidden)}
            onClose={close}
            onPick={app => {
              close();
              const tile = { kind: 'app', packageName: app.packageName } as const;
              const folder = sheet.folderId === null ? undefined : itemOf(sheet.folderId);
              if (folder?.tile.kind === 'folder') {
                saveItems(replaced(current.current.canvas.items, { ...folder, tile: { ...folder.tile, tiles: [...folder.tile.tiles, { id: newId('app'), tile }] } }));
              } else {
                add(tile, sheet.at);
              }
            }}
          />
        );
      case 'presets':
        return (
          <PresetSheet
            tags={allTags(data.tags)}
            onClose={close}
            onPick={(preset: Preset) => {
              close();
              add({ kind: 'dynamic', name: preset.name, rule: preset.rule, overflow: 'preview' }, sheet.at);
            }}
          />
        );
      case 'pane':
        return (
          <AddPaneSheet
            state={state}
            size={{ w: 4, h: 2 }}
            onClose={close}
            onPick={paneId => add({ kind: 'portal', paneId }, sheet.at)}
          />
        );
      case 'text': {
        const item = itemOf(sheet.itemId);
        if (item?.tile.kind !== 'text') {
          return null;
        }
        return <TextSheet tile={item.tile} onClose={close} onChange={tile => saveItems(replaced(current.current.canvas.items, { ...item, tile }))} />;
      }
      default: {
        const { kind, itemId } = sheet;
        const item = itemOf(itemId);
        return <TileSheet kind={kind} tile={item?.tile} state={state} data={data} apps={apps} facts={facts} onChange={tile => item !== undefined && saveItems(replaced(current.current.canvas.items, { ...item, tile }))} onClose={close} />;
      }
    }
  })();

  return (
    <div class="canvas" style={{ position: 'fixed', inset: 0 }} onPointerDown={pressEmpty}>
      {drawOrder(canvas.items).map(item => {
        const box = shown(item);
        return (
          <div
            key={item.id}
            class={`canvas-item${live?.id === item.id ? ' lifted' : ''}`}
            style={{ transform: `translate(${box.x}px, ${box.y}px) rotate(${rotationOf(box)}deg)`, width: `${box.w}px`, height: `${box.h}px` }}
            onPointerDown={pressItem(item)}
          >
            {tileView(item)}
          </div>
        );
      })}
      {frame}
      {folderView}
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
      {sheetView}
      {searchOpen && <SearchPanel state={state} data={data} overlay onDone={() => setSearchOpen(false)} />}
      <Notices />
    </div>
  );
}

/** Edit a text label: the words, the size, bold and the alignment. Each change is stored at once. */
function TextSheet({ tile, onChange, onClose }: { tile: TextTile; onChange: (tile: TextTile) => void; onClose: () => void }) {
  const [text, setText] = useState(tile.text);
  const commit = () => {
    const clean = text.trim();
    if (clean !== '' && clean !== tile.text) {
      onChange({ ...tile, text: clean.slice(0, 500) });
    }
  };
  return (
    <Sheet title="Text" onClose={onClose}>
      <div class="row wrap">
        <input
          class="picker-filter"
          aria-label="Text"
          value={text}
          maxLength={500}
          onFocus={() => call({ type: 'showKeyboard' })}
          onInput={event => setText(event.currentTarget.value)}
          onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
          onBlur={commit}
        />
      </div>
      <Stepper label="Size" value={tile.size} range={[10, 120]} step={2} onChange={size => onChange({ ...tile, size })} />
      <Toggle label="Bold" value={tile.bold} onChange={bold => onChange({ ...tile, bold })} />
      <Choice
        label="Align"
        options={Object.values(ALIGN_NAMES)}
        value={ALIGN_NAMES[tile.align]}
        onChange={name => onChange({ ...tile, align: (Object.keys(ALIGN_NAMES) as TextTile['align'][]).find(align => ALIGN_NAMES[align] === name) ?? tile.align })}
      />
    </Sheet>
  );
}
