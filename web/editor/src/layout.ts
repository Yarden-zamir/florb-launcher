/**
 * Changes to the layout document (src/config.ts). Every function returns a new `Config`; the editor saves it through
 * the server, which checks it with `validateConfig` (RC2). The grid rules come from web/launcher/src, so the editor
 * moves tiles exactly like the phone.
 */
import { isHomePane, launcherPaneKind, paneAt, type Config, type MapCell, type PaneSpec } from '../../../src/config';
import { gridSettingsEntries } from '../../launcher/src/reflow';
import {
  InvalidDataError,
  KEYS,
  parseLauncherData,
  toJson,
  type DockEntry,
  type GridPaneData,
  type GridSettings,
  type LauncherData,
} from '../../launcher/src/model';
import { LAUNCHER_ORIGIN, type Json } from '../../launcher/src/protocol';
import { parseSearchSettings, SEARCH_SETTINGS_KEY, toStored, type OrderedGroup, type SearchSettings } from '../../launcher/src/searchSettings';
import { focusOf } from '../../launcher/src/focus';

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

export function setGridPane(config: Config, paneId: string, pane: GridPaneData, dock?: ReadonlyArray<DockEntry>): Config {
  return setLauncherKeys(config, { [KEYS.pane(paneId)]: toJson(pane), ...(dock === undefined ? {} : { [KEYS.dock]: toJson(dock) }) });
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

/**
 * Moves a pane to a cell, or off the map with `to` null (README R56). A pane in that cell takes the old place (off the
 * map when the moved pane was off the map), so Home (0, 0) always has a pane. Returns null when nothing moves or the
 * move would leave 0, 0 empty.
 */
export function movePane(config: Config, paneId: string, to: MapCell | null): Config | null {
  const pane = config.panes.find(candidate => candidate.id === paneId);
  const same = (a: MapCell | null, b: MapCell | null) => (a === null || b === null ? a === b : a.x === b.x && a.y === b.y);
  if (pane === undefined || same(pane.at, to)) {
    return null;
  }
  const other = to === null ? undefined : paneAt(config, to);
  if (other === undefined && isHomePane(pane)) {
    return null;
  }
  return {
    ...config,
    panes: config.panes.map(candidate =>
      candidate.id === paneId ? { ...candidate, at: to } : candidate.id === other?.id ? { ...candidate, at: pane.at } : candidate,
    ),
  };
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

/** `order` with `group` one place up (`by` -1) or down (`by` 1). */
export function moveGroup(order: ReadonlyArray<OrderedGroup>, group: OrderedGroup, by: -1 | 1): OrderedGroup[] {
  const from = order.indexOf(group);
  const to = from + by;
  if (from === -1 || to < 0 || to >= order.length) {
    return [...order];
  }
  const next = [...order];
  next[from] = next[to];
  next[to] = group;
  return next;
}
