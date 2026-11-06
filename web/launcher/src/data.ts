/** The stored data of the launcher pages as typed values, and the actions that both pages use. */
import { useMemo } from 'preact/hooks';
import { InvalidActionError } from './actions';
import { addApp, fitToSize, packagesOn } from './grid';
import { InvalidDataError, KEYS, parseLauncherData, toJson, type GridPaneData, type GridSettings, type LauncherData } from './model';
import type { AppEntry, Json, LauncherState } from './protocol';
import { call, getState, notify, setData } from './store';

export type DataResult = { readonly kind: 'ok'; readonly data: LauncherData } | { readonly kind: 'broken'; readonly message: string };

/** Parses the stored data once per change. Broken data is a result, so the page can offer a reset. */
export function useData(data: LauncherState['data']): DataResult {
  return useMemo(() => {
    try {
      return { kind: 'ok', data: parseLauncherData(data) };
    } catch (problem) {
      if (problem instanceof InvalidDataError || problem instanceof InvalidActionError) {
        return { kind: 'broken', message: problem.message };
      }
      throw problem;
    }
  }, [data]);
}

export function useApps(apps: LauncherState['apps']): ReadonlyMap<string, AppEntry> {
  return useMemo(() => new Map(apps.map(app => [app.packageName, app])), [apps]);
}

export function savePane(paneId: string, pane: GridPaneData, dock?: ReadonlyArray<string>): void {
  const entries: Record<string, Json> = { [KEYS.pane(paneId)]: toJson(pane) };
  if (dock !== undefined) {
    entries[KEYS.dock] = toJson(dock);
  }
  setData(entries);
}

/** New grid settings. A smaller grid moves the tiles of every grid pane that no longer fit, and shortens the dock. */
export function saveGridSettings(data: LauncherData, grid: GridSettings): void {
  const entries: Record<string, Json> = { [KEYS.grid]: toJson(grid) };
  if (grid.columns !== data.grid.columns || grid.rows !== data.grid.rows) {
    const size = { columns: grid.columns, rows: grid.rows };
    for (const [paneId, pane] of Object.entries(data.panes)) {
      entries[KEYS.pane(paneId)] = toJson({ items: fitToSize(pane.items, size) });
    }
    entries[KEYS.dock] = toJson(data.dock.slice(0, grid.columns));
  }
  setData(entries);
}

/** Marks an app as not new any more. */
export function markKnown(data: LauncherData, packageName: string): void {
  if (data.known !== null && !data.known.includes(packageName)) {
    const installed = new Set(getState().apps.map(app => app.packageName));
    setData({ [KEYS.known]: toJson([...data.known.filter(name => installed.has(name)), packageName]) });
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

/** The id of the Home pane when it is a grid of this origin. */
export function homePaneId(state: LauncherState): string | null {
  return state.panes.find(pane => pane.x === 0 && pane.y === 0 && pane.sameOrigin)?.id ?? null;
}

export function addToHome(state: LauncherState, data: LauncherData, packageName: string): void {
  const home = homePaneId(state);
  if (home === null) {
    notify('Home is not an app grid.');
    return;
  }
  const items = data.panes[home]?.items ?? [];
  if (packagesOn(items).has(packageName) || data.dock.includes(packageName)) {
    notify('This app is on Home already.');
    return;
  }
  const next = addApp(items, packageName, data.grid);
  if (next === null) {
    notify('Home is full. Make room, or add a pane in the launcher settings.');
    return;
  }
  savePane(home, { items: next });
  notify('Added to Home.');
}

/** Menu entries that every app has, after its own entries. */
export function appEntries(packageName: string) {
  return [
    { label: 'Change icon…', run: () => call({ type: 'changeIcon', packageName }) },
    { label: 'App info', run: () => call({ type: 'appInfo', packageName }) },
    { label: 'Uninstall', run: () => call({ type: 'uninstall', packageName }), danger: true },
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
