// Converts a layout of 2.5 to the shape of 2.6. `bin/florb-remote.mjs convert-2.6` runs it against the sync server.
// The app has no code for the old shape: a 2.6 phone shows the grid data of a 2.5 layout as broken.
//
// - A folder holds tiles with ids: `apps: ["<package>"]` becomes `tiles: [{id, tile: {kind: "app", packageName}}]`.
// - The dock holds tiles with ids: `dock: ["<package>"]` becomes `[{id, tile, gestures?, iconScale?}]`. The keys
//   `dockGestures` and `dockIconScales` (by package name) move into those entries and go away.
// - A recent apps tile has a name: `{kind: "recents"}` becomes `{kind: "recents", name: "Recent"}`.
// - The `reflow` key (README R42) gets the same changes, so a return to the old column or row count still works.
//
// Ids are stable: a folder tile is `<folder id>:<package>` and a dock tile `dock:<package>` (both held an app once).

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

const RECENTS_NAME = 'Recent';

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function appTile(packageName, what) {
  if (typeof packageName !== 'string') {
    throw new Error(`${what} is not a package name`);
  }
  return { kind: 'app', packageName };
}

/** One grid item in the 2.6 shape. Items that are new already stay as they are. */
function convertItem(item, what) {
  const tile = item.tile;
  if (tile?.kind === 'folder' && Array.isArray(tile.apps)) {
    const { apps, ...rest } = tile;
    return { ...item, tile: { ...rest, tiles: apps.map((name, index) => ({ id: `${item.id}:${name}`, tile: appTile(name, `${what}.tile.apps[${index}]`) })) } };
  }
  if (tile?.kind === 'recents' && typeof tile.name !== 'string') {
    return { ...item, tile: { ...tile, name: RECENTS_NAME } };
  }
  return item;
}

function convertItems(items, what) {
  if (!Array.isArray(items)) {
    throw new Error(`${what} is not a list`);
  }
  return items.map((item, index) => convertItem(item, `${what}[${index}]`));
}

/** The dock in the 2.6 shape. `gestures` and `scales` are the old keys by package name. */
function convertDock(dock, gestures, scales, what) {
  if (!Array.isArray(dock)) {
    throw new Error(`${what} is not a list`);
  }
  return dock.map((entry, index) => {
    if (isObject(entry)) {
      return entry;
    }
    const name = entry;
    return {
      id: `dock:${name}`,
      tile: appTile(name, `${what}[${index}]`),
      ...(gestures?.[name] === undefined ? {} : { gestures: gestures[name] }),
      ...(scales?.[name] === undefined ? {} : { iconScale: scales[name] }),
    };
  });
}

/** True when the launcher data has any part in the 2.5 shape. */
function hasOld(data) {
  const itemsOld = items => Array.isArray(items) && items.some(item => (item?.tile?.kind === 'folder' && Array.isArray(item.tile.apps)) || (item?.tile?.kind === 'recents' && typeof item.tile.name !== 'string'));
  const dockOld = dock => Array.isArray(dock) && dock.some(entry => typeof entry === 'string');
  return (
    'dockGestures' in data ||
    'dockIconScales' in data ||
    dockOld(data.dock) ||
    Object.entries(data).some(([key, value]) => key.startsWith('pane:') && itemsOld(value?.items)) ||
    (isObject(data.reflow) && (dockOld(data.reflow.dock) || Object.values(data.reflow.panes ?? {}).some(itemsOld)))
  );
}

/**
 * Returns the layout with the launcher data in the 2.6 shape. Throws for anything that is not a version 2 layout.
 * Returns the same object when there is nothing to convert.
 */
export function convert26(config) {
  if (!isObject(config) || config.version !== 2) {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN];
  if (!isObject(data) || !hasOld(data)) {
    return config;
  }
  const { dockGestures, dockIconScales, ...next } = data;
  for (const [key, value] of Object.entries(next)) {
    if (key.startsWith('pane:')) {
      next[key] = { ...value, items: convertItems(value.items, key) };
    }
  }
  if (next.dock !== undefined) {
    next.dock = convertDock(next.dock, dockGestures, dockIconScales, 'dock');
  }
  if (isObject(next.reflow)) {
    const panes = Object.fromEntries(Object.entries(next.reflow.panes ?? {}).map(([paneId, items]) => [paneId, convertItems(items, `reflow.panes.${paneId}`)]));
    next.reflow = { ...next.reflow, panes, dock: convertDock(next.reflow.dock, dockGestures, dockIconScales, 'reflow.dock') };
  }
  return { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: next } };
}
