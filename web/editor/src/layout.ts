/**
 * Changes to the layout document (src/config.ts). Every function returns a new `Config`; the editor saves it through
 * the server, which checks it with `validateConfig` (RC2). The grid rules come from web/launcher/src, so the editor
 * moves tiles exactly like the phone.
 */
import { isHomePane, launcherPaneKind, mapPanes, type Config, type MapCell, type PaneSpec } from '../../../src/config';
import { gridSettingsEntries } from '../../launcher/src/reflow';
import {
  InvalidDataError,
  KEYS,
  parseLauncherData,
  toJson,
  type DockEntry,
  type GridItem,
  type GridSettings,
  type LauncherData,
} from '../../launcher/src/model';
import { LAUNCHER_ORIGIN, type Json } from '../../launcher/src/protocol';
import { parseSearchSettings, SEARCH_SETTINGS_KEY, toStored, type SearchSettings } from '../../launcher/src/search/settings';
import { focusOf } from '../../launcher/src/focus';

/** One undoable change of the draft: the new layout, or null for no change. */
export type Edit = (change: (config: Config) => Config | null) => void;

/** Host names from a comma separated text. */
export function hostList(text: string): string[] {
  return [...new Set(text.split(',').map(host => host.trim().toLowerCase()).filter(host => host !== ''))];
}

/** The cells of the map and the cells next to them, top left first: where a pane can go. */
export function candidateCells(config: Config): MapCell[] {
  const cells = new Map<string, MapCell>();
  for (const { at } of mapPanes(config)) {
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cell = { x: at.x + dx, y: at.y + dy };
      cells.set(`${cell.x},${cell.y}`, cell);
    }
  }
  return [...cells.values()].sort((a, b) => b.y - a.y || a.x - b.x);
}

export type DataResult = { readonly kind: 'ok'; readonly data: LauncherData } | { readonly kind: 'broken'; readonly message: string };

/**
 * The data of the bundled launcher panes: grids, dock, grid settings. Broken data is a result, so the page can say so.
 * The focus modes count too: the phone's pages do not open with modes that do not read (README R81).
 */
export function launcherData(config: Config): DataResult {
  try {
    const stored = config.appData[LAUNCHER_ORIGIN] ?? {};
    focusOf(stored);
    return { kind: 'ok', data: parseLauncherData(stored) };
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

/** New tiles of a grid pane, and of the dock. The other fields of the stored pane stay, also ones of a newer Florb. */
export function setGridPane(config: Config, paneId: string, items: ReadonlyArray<GridItem>, dock?: ReadonlyArray<DockEntry>): Config {
  const stored = config.appData[LAUNCHER_ORIGIN]?.[KEYS.pane(paneId)] as object | undefined;
  return setLauncherKeys(config, { [KEYS.pane(paneId)]: toJson({ ...stored, items }), ...(dock === undefined ? {} : { [KEYS.dock]: toJson(dock) }) });
}

/** New grid settings, with the same rule as the phone (`gridSettingsEntries`). */
export function setGridSettings(config: Config, data: LauncherData, grid: GridSettings): Config {
  const home = config.panes.find(isHomePane)?.id ?? null;
  return setLauncherKeys(config, gridSettingsEntries(data, grid, home));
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

export type SearchSettingsRead = { readonly kind: 'ok'; readonly settings: SearchSettings } | { readonly kind: 'broken'; readonly message: string };

/** The stored search settings of a layout. Settings that the phone cannot read are a result, so the page can say so. */
export function readSearchSettings(config: Config): SearchSettingsRead {
  try {
    return { kind: 'ok', settings: parseSearchSettings(config.appData[LAUNCHER_ORIGIN]?.[SEARCH_SETTINGS_KEY]) };
  } catch (problem) {
    if (problem instanceof TypeError) {
      return { kind: 'broken', message: problem.message };
    }
    throw problem;
  }
}

/**
 * The layout with new search settings. It stores the short form and reads it back with the phone's parser, so a bug
 * here throws instead of writing settings that the phone would refuse (and show as the defaults).
 */
export function withSearchSettings(config: Config, settings: SearchSettings): Config {
  const stored = toStored(settings);
  parseSearchSettings(stored);
  return setLauncherKeys(config, { [SEARCH_SETTINGS_KEY]: stored });
}
