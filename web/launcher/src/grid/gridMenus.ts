/** The menus of the grid page: of a tile on the grid, in a folder, in the dock, and of an empty place. */
import { appEntries, tileName } from '../data';
import { rectOf } from '../dom';
import { FOCUS_ACCESS_ALLOW, focusNote, focusOf, hasRules, type FocusMode } from '../focus';
import { layered, removeFromFolder, removeItem, withIconScale } from '../grid';
import type { Layout } from '../drop';
import { FOLDER_OVERFLOWS, isFolder, isIconTile, type AnyFolderTile, type DockEntry, type FolderOverflow, type GridItem, type IconTile, type LauncherData, type Tile } from '../model';
import type { Point } from '../press';
import type { AppEntry, LauncherState } from '../protocol';
import type { RuleFacts } from '../rules/match';
import { withExclude, withPin, type AppRule } from '../rules/rule';
import { call } from '../store';
import type { MenuEntry, MenuRequest } from '../ui/Menu';
import { folderEntries } from './folderMenu';
import type { Slot } from './FolderTile';
import type { TileSheetKind } from './TileSheet';
import { cellAt } from './metrics';
import type { GridNow } from './gridNow';

/** A grid tile by item id, or a dock tile by entry id: whose gestures or icon size changes (README R27, R41). */
export type TileRef = { readonly kind: 'item'; readonly itemId: string } | { readonly kind: 'dock'; readonly entryId: string };

/** The one sheet that is open over the grid. */
export type GridSheet =
  | { readonly kind: 'settings' }
  | { readonly kind: 'presets' }
  /** Add pane here…: the cell that the long press touched (README R68). */
  | { readonly kind: 'pane'; readonly col: number; readonly row: number }
  /** The tags of one app (README R71). */
  | { readonly kind: 'tags'; readonly packageName: string }
  /** The gestures of one tile, or with null those of the page. */
  | { readonly kind: 'gestures'; readonly of: TileRef | null }
  /** The style of every folder or of dynamic folders (README R85). */
  | { readonly kind: 'folderStyle'; readonly level: 'all' | 'dynamic' }
  | { readonly kind: TileSheetKind; readonly itemId: string };

/** What changes one tile over the grid, with the grid in sight: the resize frame (README R7) or the icon size bar (R41). */
export type GridTool = { readonly kind: 'resize'; readonly itemId: string; readonly w: number; readonly h: number } | { readonly kind: 'scale'; readonly of: TileRef; readonly scale: number };

const OVERFLOW_LABELS: Record<FolderOverflow, string> = {
  preview: 'Last spot opens folder',
  horizontal: 'Scroll sideways',
  vertical: 'Scroll down',
};

/** The size of the mini pane that a portal's menu opens (README R57: Medium). */
export const PORTAL_MINI = { width: 340, height: 400 } as const;

export type MenuContext = {
  readonly state: LauncherState;
  readonly data: LauncherData;
  readonly mode: FocusMode | null;
  readonly apps: ReadonlyMap<string, AppEntry>;
  readonly facts: RuleFacts;
  readonly live: { current: GridNow };
  /** The focus mode, not Lock layout, locks the grid (README R81). */
  readonly modeLocks: boolean;
  readonly slotsOf: (item: GridItem) => ReadonlyArray<Slot>;
  readonly openFolder: (itemId: string) => void;
  readonly openSheet: (sheet: GridSheet) => void;
  readonly openTool: (tool: GridTool) => void;
  readonly addGlance: () => void;
  readonly save: (next: Layout) => void;
  readonly saveWithUndo: (next: Layout, what: string) => void;
  readonly saveRule: (folderId: string, rule: AppRule | null) => void;
};

/** `layout` with another tile at the item `itemId`. */
export function withTile(layout: Layout, itemId: string, change: (tile: Tile) => Tile): Layout {
  return { ...layout, items: layout.items.map(item => (item.id === itemId ? { ...item, tile: change(item.tile) } : item)) };
}

/** `layout` with a change of one grid item or dock entry. */
export function withRef(layout: Layout, ref: TileRef, change: <T extends GridItem | DockEntry>(entry: T) => T): Layout {
  return ref.kind === 'item'
    ? { ...layout, items: layout.items.map(item => (item.id === ref.itemId ? change(item) : item)) }
    : { ...layout, dock: layout.dock.map(entry => (entry.id === ref.entryId ? change(entry) : entry)) };
}

export function findRef(layout: Layout, ref: TileRef): GridItem | DockEntry | undefined {
  return ref.kind === 'item' ? layout.items.find(item => item.id === ref.itemId) : layout.dock.find(entry => entry.id === ref.entryId);
}

export const scaled = (layout: Layout, ref: TileRef, scale: number): Layout => withRef(layout, ref, entry => withIconScale(entry, scale));

export function gridMenus(context: MenuContext) {
  const { state, data, mode, apps, facts, live, modeLocks, slotsOf, openSheet, openTool, save, saveWithUndo, saveRule } = context;
  const { locked } = live.current;
  const layoutNow = () => live.current.layout;
  const nameOf = (tile: Tile) => tileName(tile, state, apps);
  /** Entries that change the layout: none on a locked grid. */
  const edits = (entries: ReadonlyArray<MenuEntry>): ReadonlyArray<MenuEntry> => (locked ? [] : entries);

  const gestures = (of: TileRef): MenuEntry => ({ label: 'Gestures…', icon: 'gestures', run: () => openSheet({ kind: 'gestures', of }) });
  const iconSize = (of: TileRef): MenuEntry => ({ label: 'Icon size…', icon: 'iconSize', run: () => openTool({ kind: 'scale', of, scale: findRef(layoutNow(), of)?.iconScale ?? 1 }) });
  /** `kind`: what the entry says that it removes; `what`: what the notice says. */
  const remove = (item: GridItem, kind: string, what: string): MenuEntry => ({
    label: kind === '' ? 'Remove' : `Remove ${kind}`,
    danger: kind !== '',
    icon: 'remove',
    run: () => saveWithUndo({ ...layoutNow(), items: removeItem(layoutNow().items, item.id) }, what),
  });

  /** The menu of a tile of one cell: its own entries first, then the app's entries (apps only). */
  const iconMenu = (tile: IconTile, element: HTMLElement, own: ReadonlyArray<MenuEntry>): MenuRequest =>
    tile.kind === 'app'
      ? {
          anchor: rectOf(element),
          shortcutsOf: tile.packageName,
          entries: [...own, ...edits([{ label: 'Tags…', icon: 'tag', run: () => openSheet({ kind: 'tags', packageName: tile.packageName }) }]), ...appEntries(tile.packageName)],
        }
      : { anchor: rectOf(element), title: tile.label, entries: own };

  /** Bring to front and Send to back, with Allow overlap (README R77). A portal is always under the other tiles. */
  const layerEntries = (item: GridItem): ReadonlyArray<MenuEntry> =>
    data.grid.allowOverlap
      ? edits(
          (['front', 'back'] as const).map(move => ({
            label: move === 'front' ? 'Bring to front' : 'Send to back',
            icon: 'cover',
            run: () => save({ ...layoutNow(), items: layered(layoutNow().items, item.id, move) }),
          })),
        )
      : [];

  /** The menu of a long press on a grid item. */
  const itemMenu = (item: GridItem, element: HTMLElement): MenuRequest => {
    const tile = item.tile;
    const ref: TileRef = { kind: 'item', itemId: item.id };
    const anchor = rectOf(element);
    const resize: MenuEntry = { label: 'Resize', icon: 'resize', run: () => openTool({ kind: 'resize', itemId: item.id, w: item.w, h: item.h }) };
    if (isIconTile(tile)) {
      return iconMenu(tile, element, [...edits([remove(item, '', nameOf(tile)), ...(tile.kind === 'app' ? [iconSize(ref)] : [])]), gestures(ref), ...layerEntries(item)]);
    }
    switch (tile.kind) {
      case 'folder':
      case 'dynamic': {
        const change = (to: (folder: AnyFolderTile) => AnyFolderTile) => save(withTile(layoutNow(), item.id, now => (isFolder(now) ? to(now) : now)));
        return {
          anchor,
          title: tile.name,
          entries: [
            ...folderEntries({
              tile,
              slots: slotsOf(item),
              facts,
              locked,
              own: [gestures(ref)],
              onOpen: () => context.openFolder(item.id),
              onRules: () => openSheet({ kind: 'rules', itemId: item.id }),
              onStyle: () => openSheet({ kind: 'style', itemId: item.id }),
              change,
            }),
            ...edits([
              resize,
              ...(item.w * item.h > 1
                ? FOLDER_OVERFLOWS.map(overflow => ({
                    label: OVERFLOW_LABELS[overflow],
                    ...(tile.overflow === overflow ? { icon: 'check' as const } : {}),
                    run: () => change(folder => ({ ...folder, overflow })),
                  }))
                : []),
              tile.kind === 'dynamic' ? remove(item, 'dynamic folder', tile.name) : remove(item, 'folder', `folder ${tile.name}`),
            ]),
          ],
        };
      }
      case 'widget':
        return { anchor, title: nameOf(tile), entries: [gestures(ref), ...edits([resize, remove(item, 'widget', nameOf(tile))])] };
      case 'glance':
        return {
          anchor,
          title: nameOf(tile),
          entries: [{ label: 'Settings…', icon: 'settings', run: () => openSheet({ kind: 'glance', itemId: item.id }) }, gestures(ref), ...edits([resize, remove(item, 'At a Glance', nameOf(tile))])],
        };
      case 'portal':
        // The pane takes taps and swipes, so a portal has no gestures.
        return {
          anchor,
          title: nameOf(tile),
          entries: [
            { label: 'Open as a mini pane', icon: 'open', run: () => call({ type: 'openMiniPane', paneId: tile.paneId, ...PORTAL_MINI, anchor }) },
            ...edits([
              {
                label: tile.showName === true ? 'Hide name' : 'Show name',
                icon: 'cover',
                run: () => {
                  const { showName, ...unnamed } = tile;
                  save(withTile(layoutNow(), item.id, () => (showName === true ? unnamed : { ...tile, showName: true })));
                },
              },
              resize,
              remove(item, 'portal', nameOf(tile)),
            ]),
          ],
        };
    }
  };

  /**
   * The menu of an app of the dynamic folder `folderId`, with Pin and Leave out, or of the recent apps of the action (null).
   */
  const dynamicAppMenu = (folderId: string | null, packageName: string, element: HTMLElement): MenuRequest => {
    const folder = folderId === null ? undefined : layoutNow().items.find(item => item.id === folderId)?.tile;
    if (folderId === null || folder?.kind !== 'dynamic') {
      return iconMenu({ kind: 'app', packageName }, element, []);
    }
    const { rule } = folder;
    return iconMenu(
      { kind: 'app', packageName },
      element,
      edits([
        rule.pinned.includes(packageName)
          ? { label: 'Unpin', icon: 'pin', run: () => saveRule(folderId, { ...rule, pinned: rule.pinned.filter(name => name !== packageName) }) }
          : { label: 'Pin first', icon: 'pin', run: () => saveRule(folderId, withPin(rule, packageName)) },
        { label: 'Leave out of this folder', icon: 'remove', run: () => saveRule(folderId, withExclude(rule, packageName)) },
      ]),
    );
  };

  const folderEntryMenu = (folderId: string, entry: DockEntry, element: HTMLElement): MenuRequest =>
    iconMenu(
      entry.tile,
      element,
      edits([{ label: 'Remove from folder', icon: 'remove', run: () => saveWithUndo({ ...layoutNow(), items: removeFromFolder(layoutNow().items, folderId, entry.id) }, nameOf(entry.tile)) }]),
    );

  const dockMenu = (entry: DockEntry, element: HTMLElement): MenuRequest => {
    const ref: TileRef = { kind: 'dock', entryId: entry.id };
    return iconMenu(entry.tile, element, [
      ...edits([
        { label: 'Remove from dock', icon: 'remove', run: () => saveWithUndo({ ...layoutNow(), dock: layoutNow().dock.filter(other => other.id !== entry.id) }, nameOf(entry.tile)) },
        ...(entry.tile.kind === 'app' ? [iconSize(ref)] : []),
      ]),
      gestures(ref),
    ]);
  };

  /** The menu of an empty place: the focus modes, the grid's settings, and what can go there. */
  const gridMenu = (at: Point): MenuRequest => {
    // useData read the focus modes already, so they parse.
    const focus = focusOf(state.data);
    // With rules, one chip is Auto; a mode chip shows as picked only when someone picked it by hand (README R82).
    const rules = hasRules(focus);
    const picked = state.focus.byHand || !rules;
    return {
      anchor: { x: at.x, y: at.y, width: 0, height: 0 },
      ...(focus.modes.length === 0
        ? {}
        : {
            chips: [
              ...(rules ? [{ label: 'Auto', selected: !state.focus.byHand, run: () => call({ type: 'focusAuto' }) }] : []),
              { label: 'No mode', selected: mode === null && picked, run: () => call({ type: 'setFocus', mode: null }) },
              ...focus.modes.map(each => ({ label: each.name, selected: mode?.id === each.id && picked, run: () => call({ type: 'setFocus', mode: each.id }) })),
            ],
          }),
      note: focusNote(state.focus, mode, modeLocks) ?? undefined,
      entries: [
        ...state.focus.missing.map((access): MenuEntry => ({ label: FOCUS_ACCESS_ALLOW[access], icon: 'settings', run: () => call({ type: 'requestPermission', permission: access }) })),
        { label: 'Grid settings', icon: 'grid', run: () => openSheet({ kind: 'settings' }) },
        { label: 'Gestures…', icon: 'gestures', run: () => openSheet({ kind: 'gestures', of: null }) },
        ...edits([
          { label: 'Add dynamic folder…', icon: 'recents', run: () => openSheet({ kind: 'presets' }) },
          { label: 'Add pane here…', icon: 'cover', run: () => openSheet({ kind: 'pane', ...cellAt(live.current.m, at.x, at.y) }) },
          { label: 'Add At a Glance', icon: 'calendar', run: context.addGlance },
        ]),
        { label: 'Launcher settings', icon: 'settings', run: () => call({ type: 'openSettings' }) },
        { label: 'Wallpaper', icon: 'wallpaper', run: () => call({ type: 'pickWallpaper' }) },
      ],
    };
  };

  return { gridMenu, itemMenu, dynamicAppMenu, folderEntryMenu, dockMenu };
}
