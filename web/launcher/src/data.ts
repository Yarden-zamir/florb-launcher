/** The stored data of the launcher pages as typed values, and the actions that both pages use. */
import { useMemo } from 'preact/hooks';
import { InvalidActionError } from './actions';
import { addTile } from './grid';
import { gridSettingsEntries } from './reflow';
import { activeMode, changedKeys, focusOf, hiddenByMode, modeColors, withMode, withoutHidden, type FocusMode } from './focus';
import { InvalidDataError, KEYS, contactRequest, parseLauncherData, toJson, type ColorSource, type DockEntry, type GridItem, type GridSettings, type IconTile, type LauncherData, type Tile } from './model';
import { parseShortcutStart, type AppEntry, type Json, type LauncherState } from './protocol';
import { call, getState, notify, setData } from './store';

/**
 * `data`: the launcher data as the page shows it, in the focus mode that is on (focus.ts, README R81). `mode`: that
 * mode, or null. `colors`: the colours of the page in that mode.
 */
export type DataResult =
  | { readonly kind: 'ok'; readonly data: LauncherData; readonly mode: FocusMode | null; readonly colors: ColorSource }
  | { readonly kind: 'broken'; readonly message: string };

/** Parses the stored data once per change. Broken data is a result, so the page can offer a reset. */
export function useData({ data, focus }: Pick<LauncherState, 'data' | 'focus'>): DataResult {
  return useMemo(() => {
    try {
      const stored = parseLauncherData(data);
      const mode = activeMode(focusOf(data), focus);
      return { kind: 'ok', data: withMode(stored, mode), mode, colors: modeColors(stored, mode) };
    } catch (problem) {
      if (problem instanceof InvalidDataError || problem instanceof InvalidActionError) {
        return { kind: 'broken', message: problem.message };
      }
      throw problem;
    }
  }, [data, focus]);
}

/**
 * The state with the apps that the app list and search show: with the apps of the unlocked private space (README R90),
 * and without the apps that the focus mode hides (README R81). The same state when there are none of both. Broken launcher data hides nothing; `useData` reports it.
 */
export function useShownApps(state: LauncherState): LauncherState {
  return useMemo(() => {
    const all = (state.privateApps ?? []).length === 0 ? state : { ...state, apps: [...state.apps, ...(state.privateApps ?? [])] };
    let hidden: ReadonlySet<string>;
    try {
      hidden = hiddenByMode(activeMode(focusOf(state.data), state.focus), state.focus, Date.now());
    } catch (problem) {
      if (problem instanceof InvalidDataError) {
        return all;
      }
      throw problem;
    }
    return hidden.size === 0 ? all : { ...all, apps: withoutHidden(all.apps, hidden) };
  }, [state]);
}

export function useApps(apps: LauncherState['apps']): ReadonlyMap<string, AppEntry> {
  return useMemo(() => new Map(apps.map(app => [app.packageName, app])), [apps]);
}

export function savePane(data: LauncherData, paneId: string, items: ReadonlyArray<GridItem>, dock?: ReadonlyArray<DockEntry>): void {
  const entries: Record<string, Json> = { [KEYS.pane(paneId)]: toJson({ ...data.panes[paneId], items }) };
  if (dock !== undefined) {
    entries[KEYS.dock] = toJson(dock);
  }
  setData(entries);
}

/** New grid settings (`gridSettingsEntries`). */
export function saveGridSettings(data: LauncherData, grid: GridSettings): void {
  setData(gridSettingsEntries(data, grid, homePaneId(getState())));
}

/** Marks an app as not new any more. */
export function markKnown(data: LauncherData, packageName: string): void {
  if (data.known !== null && !data.known.includes(packageName)) {
    const installed = new Set(getState().apps.map(app => app.packageName));
    // An app of the private space is not in the list, and nothing about it is stored.
    if (installed.has(packageName)) {
      setData({ [KEYS.known]: toJson([...data.known.filter(name => installed.has(name)), packageName]) });
    }
  }
}

export function launch(data: LauncherData, packageName: string, element: Element | null): void {
  const rect = element?.getBoundingClientRect();
  call({
    type: 'launch',
    packageName,
    ...(rect === undefined ? {} : { bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } }),
  });
  markKnown(data, packageName);
}

/** The icon element of a tile view: the badge box when there is one, else the image or the letter. */
export const ICON_SELECTOR = '.icon-box, .icon, .icon-letter';

/** A tap on a tile of one cell (`itemId` on a grid, in a folder, in the dock or on a canvas). */
export function openIconTile(data: LauncherData, tile: IconTile, itemId: string, element: Element): void {
  switch (tile.kind) {
    case 'app':
      launch(data, tile.packageName, element.querySelector(ICON_SELECTOR));
      return;
    case 'shortcut':
      startShortcut(tile.packageName, tile.shortcutId);
      return;
    case 'contact':
      call(contactRequest(tile));
      return;
    case 'link':
      call({ type: 'openLinkTile', itemId });
      return;
    case 'unknown':
      notify('A newer Florb made this tile. Update Florb to use it.');
      return;
  }
}

/** The id of the Home pane when it is an app grid of this origin. */
export function homePaneId(state: LauncherState): string | null {
  return state.panes.find(pane => pane.x === 0 && pane.y === 0 && pane.sameOrigin && pane.kind === 'grid')?.id ?? null;
}

/**
 * True when the grid `paneId` takes no moves now: Lock layout, or a focus mode that shows the grid's tiles or the dock
 * in another way (README R81). A change would store the mode's tiles.
 */
export function gridLocked(data: LauncherData, mode: FocusMode | null, paneId: string): boolean {
  return data.grid.lockLayout || modeLocksGrid(mode, paneId);
}

/** True when `mode` shows the tiles of the grid `paneId` or the dock in another way, so it locks them. */
export function modeLocksGrid(mode: FocusMode | null, paneId: string): boolean {
  const changed = changedKeys(mode);
  return changed.has(KEYS.pane(paneId)) || changed.has(KEYS.dock);
}

/**
 * A drag of an app from a list onto Home (README R87): the phone shows Home, and the app follows the finger there. When
 * Home is no app grid or is locked, no drag starts, and the app goes where Add to Home puts it, with its notice.
 */
export function carryToHome(state: LauncherState, data: LauncherData, mode: FocusMode | null, packageName: string): void {
  const home = homePaneId(state);
  if (home === null || home === state.paneId || gridLocked(data, mode, home)) {
    addToHome(state, data, { kind: 'app', packageName });
    return;
  }
  call({ type: 'carryToHome', packageName });
}

/** Adds the tile at the first free cell of Home: an app, or a search result (README R47). */
export function addToHome(state: LauncherState, data: LauncherData, tile: IconTile): void {
  const home = homePaneId(state);
  if (home === null) {
    notify('Home is not an app grid.');
    return;
  }
  // Always a new copy: the same app can be on Home any number of times (README R43).
  const items = data.panes[home]?.items ?? [];
  const next = addTile(items, tile, data.grid);
  if (next === null) {
    notify('Home is full. Make room, or add a pane in the launcher settings.');
    return;
  }
  savePane(data, home, next);
  notify('Added to Home.');
}

/**
 * Starts an app shortcut (README R63). When the phone opened the contact or the app instead, a notice says why; when
 * the cause is that Florb is not the default Home app, the notice has a button to that setting.
 */
export function startShortcut(packageName: string, shortcutId: string): void {
  call({ type: 'startShortcut', packageName, shortcutId }).then(reply => {
    if (reply === null) {
      // `call` showed the problem.
      return;
    }
    const { opened, notHome } = parseShortcutStart(reply);
    if (opened === 'shortcut') {
      return;
    }
    const instead = opened === 'contact' ? 'The contact opened instead.' : 'The app opened instead.';
    if (notHome) {
      notify(`Florb is not your default Home app, so Android does not let it start shortcuts. ${instead}`, { label: 'Home app', run: () => call({ type: 'openHomeSettings' }) }, 8000);
    } else {
      notify(`The shortcut did not start. ${instead}`);
    }
  });
}

/** Menu entries that every app has, after its own entries. */
export function appEntries(packageName: string, isPrivate = false) {
  return [
    // The layout stores a picked icon, and nothing about an app of the private space.
    ...(isPrivate ? [] : [{ label: 'Change icon…', icon: 'changeIcon' as const, run: () => call({ type: 'changeIcon', packageName }) }]),
    { label: 'App info', icon: 'info' as const, run: () => call({ type: 'appInfo', packageName }) },
    { label: 'Uninstall', icon: 'uninstall' as const, run: () => call({ type: 'uninstall', packageName }), danger: true },
  ];
}

/** Double-tap to lock. When the accessibility service is off, offers its settings. */
export function lockScreen(): void {
  call({ type: 'lockScreen' }).then(locked => {
    if (locked === false) {
      notify('Turn on "Florb Launcher double-tap to lock" in the accessibility settings.', {
        label: 'Open',
        run: () => call({ type: 'openAccessibilitySettings' }),
      }, 7000);
    }
  });
}

// --- Names --------------------------------------------------------------------------------------------------------

export function appName(apps: ReadonlyMap<string, AppEntry>, packageName: string): string {
  return apps.get(packageName)?.label ?? packageName;
}

/** The name of a pane of the layout, on the map or off it; null when the layout does not have it. */
export function paneName({ panes, offMap }: Pick<LauncherState, 'panes' | 'offMap'>, paneId: string): string | null {
  return [...panes, ...offMap].find(pane => pane.id === paneId)?.label ?? null;
}

/** The name of a tile for people, also for TalkBack. */
export function tileName(tile: Tile, state: Pick<LauncherState, 'panes' | 'offMap'>, apps: ReadonlyMap<string, AppEntry>): string {
  switch (tile.kind) {
    case 'app':
      return appName(apps, tile.packageName);
    case 'folder':
      return `Folder ${tile.name}`;
    case 'dynamic':
      return tile.name;
    case 'widget':
      return 'Widget';
    case 'glance':
      return 'At a Glance';
    case 'portal':
      return paneName(state, tile.paneId) ?? 'Pane';
    case 'shortcut':
    case 'contact':
    case 'link':
    case 'unknown':
      return tile.label;
  }
}
