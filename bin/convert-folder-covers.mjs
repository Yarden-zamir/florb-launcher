// Converts the folder covers of a layout of 3.9 or earlier to the `cover` flag of a folder (README R28, R85).
// `bin/florb-remote.mjs convert-folder-covers` runs it against the sync server. The app has no code for the old form.
//
// Before, "Show as its first app" stored two gestures on the grid item: `tap` opens the first app, and `swipeUp` opens
// the folder itself. Now the folder holds `cover: true`, and the launcher computes those two gestures, so a dynamic
// folder can follow its first app too.
//
// - A folder item with exactly that pair (its tap opens the first app of the folder) gets `cover: true` and loses the
//   two gestures. Its other gestures stay.
// - A folder whose tap opens another app keeps its gestures: its tap still opens that app, but its box now shows the
//   folder, not that app.
// - Grid panes (`pane:<id>`) and the kept layout of the last grid size change (`reflow`) convert. Canvas folders never
//   had a cover.

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstApp(tiles) {
  return (Array.isArray(tiles) ? tiles : []).find(entry => entry?.tile?.kind === 'app')?.tile.packageName ?? null;
}

/** The item with `cover: true`, or the same item when it is not a folder with the old cover gestures. */
function convertItem(item) {
  const tile = item?.tile;
  const gestures = item?.gestures;
  if (!isObject(tile) || tile.kind !== 'folder' || !isObject(gestures)) {
    return item;
  }
  const { tap, swipeUp, ...rest } = gestures;
  const first = firstApp(tile.tiles);
  if (tap?.kind !== 'app' || tap.packageName !== first || swipeUp?.kind !== 'folder' || swipeUp.itemId !== item.id) {
    return item;
  }
  const converted = { ...item, tile: { ...tile, cover: true } };
  delete converted.gestures;
  return Object.keys(rest).length === 0 ? converted : { ...converted, gestures: rest };
}

function convertItems(items) {
  if (!Array.isArray(items)) {
    return items;
  }
  const next = items.map(convertItem);
  return next.some((item, index) => item !== items[index]) ? next : items;
}

/**
 * The layout with each old folder cover as `cover: true`. Throws for anything that is not a version 2 layout. Returns
 * the same object when there is nothing to convert.
 */
export function convertFolderCovers(config) {
  if (!isObject(config) || config.version !== 2 || !Array.isArray(config.panes)) {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN];
  if (!isObject(data)) {
    return config;
  }
  const next = { ...data };
  let changed = false;
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('pane:') && isObject(value)) {
      const items = convertItems(value.items);
      if (items !== value.items) {
        next[key] = { ...value, items };
        changed = true;
      }
    }
  }
  const reflow = data.reflow;
  if (isObject(reflow) && isObject(reflow.panes)) {
    const panes = Object.fromEntries(Object.entries(reflow.panes).map(([paneId, items]) => [paneId, convertItems(items)]));
    if (Object.entries(panes).some(([paneId, items]) => items !== reflow.panes[paneId])) {
      next.reflow = { ...reflow, panes };
      changed = true;
    }
  }
  return changed ? { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: next } } : config;
}
