/**
 * Changes to the layout document (src/config.ts). Every function returns a new `Config`; the editor saves it through
 * the server, which checks it with `validateConfig` (RC2). The grid rules come from web/launcher/src, so the editor
 * moves tiles exactly like the phone.
 */
import { httpsOrigin, launcherPaneKind, type Config, type MapCell, type PaneSpec } from '../../../src/config';
import { fitToSize } from '../../launcher/src/grid';
import {
  InvalidDataError,
  KEYS,
  parseLauncherData,
  toJson,
  type GridPaneData,
  type GridSettings,
  type LauncherData,
} from '../../launcher/src/model';
import { LAUNCHER_ORIGIN, type Json, type MapPane } from '../../launcher/src/protocol';

export type DataResult = { readonly kind: 'ok'; readonly data: LauncherData } | { readonly kind: 'broken'; readonly message: string };

/** The data of the bundled launcher panes: grids, dock, grid settings. Broken data is a result, so the page can say so. */
export function launcherData(config: Config): DataResult {
  try {
    return { kind: 'ok', data: parseLauncherData(config.appData[LAUNCHER_ORIGIN] ?? {}) };
  } catch (problem) {
    if (problem instanceof InvalidDataError) {
      return { kind: 'broken', message: problem.message };
    }
    throw problem;
  }
}

/** Sets keys of the launcher data. `null` removes the key, like `setData` on the phone. */
export function setLauncherKeys(config: Config, entries: Readonly<Record<string, Json | null>>): Config {
  const data: Record<string, Json> = { ...(config.appData[LAUNCHER_ORIGIN] ?? {}) };
  for (const [key, value] of Object.entries(entries)) {
    if (value === null) {
      delete data[key];
    } else {
      data[key] = value;
    }
  }
  return { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: data } };
}

export function setGridPane(config: Config, paneId: string, pane: GridPaneData, dock?: ReadonlyArray<string>): Config {
  return setLauncherKeys(config, { [KEYS.pane(paneId)]: toJson(pane), ...(dock === undefined ? {} : { [KEYS.dock]: toJson(dock) }) });
}

/**
 * New grid settings. A smaller grid moves the tiles of every grid pane that no longer fit, and shortens the dock.
 * Same rule as `saveGridSettings` in web/launcher/src/data.ts, which writes through the bridge and so cannot run here.
 * Revisit when data.ts exports the pure part: then call it instead.
 */
export function setGridSettings(config: Config, data: LauncherData, grid: GridSettings): Config {
  const entries: Record<string, Json> = { [KEYS.grid]: toJson(grid) };
  if (grid.columns !== data.grid.columns || grid.rows !== data.grid.rows) {
    const size = { columns: grid.columns, rows: grid.rows };
    for (const [paneId, pane] of Object.entries(data.panes)) {
      entries[KEYS.pane(paneId)] = toJson({ items: fitToSize(pane.items, size) });
    }
    entries[KEYS.dock] = toJson(data.dock.slice(0, grid.columns));
  }
  return setLauncherKeys(config, entries);
}

export function putPane(config: Config, pane: PaneSpec): Config {
  const exists = config.panes.some(candidate => candidate.id === pane.id);
  return { ...config, panes: exists ? config.panes.map(candidate => (candidate.id === pane.id ? pane : candidate)) : [...config.panes, pane] };
}

/** Removes a pane. A grid pane also loses its tiles (`pane:<id>`), so no data stays behind without a pane. */
export function removePane(config: Config, paneId: string): Config {
  const pane = config.panes.find(candidate => candidate.id === paneId);
  const next = { ...config, panes: config.panes.filter(candidate => candidate.id !== paneId) };
  return pane !== undefined && launcherPaneKind(pane) === 'grid' ? setLauncherKeys(next, { [KEYS.pane(paneId)]: null }) : next;
}

/**
 * Moves a pane to a cell. A pane in that cell takes the old place, so Home (0, 0) always has a pane. Returns null when
 * the move would leave 0, 0 empty.
 */
export function movePane(config: Config, paneId: string, to: MapCell): Config | null {
  const pane = config.panes.find(candidate => candidate.id === paneId);
  if (pane === undefined || (pane.at.x === to.x && pane.at.y === to.y)) {
    return null;
  }
  const other = config.panes.find(candidate => candidate.at.x === to.x && candidate.at.y === to.y);
  if (other === undefined && pane.at.x === 0 && pane.at.y === 0) {
    return null;
  }
  return {
    ...config,
    panes: config.panes.map(candidate =>
      candidate.id === paneId ? { ...candidate, at: to } : candidate.id === other?.id ? { ...candidate, at: pane.at } : candidate,
    ),
  };
}

/** The page map as the launcher pages see it (`LauncherState.panes`), for the page dots. */
export function mapPanes(config: Config): MapPane[] {
  return config.panes.map(pane => ({ id: pane.id, x: pane.at.x, y: pane.at.y, sameOrigin: httpsOrigin(pane.url) === LAUNCHER_ORIGIN }));
}
