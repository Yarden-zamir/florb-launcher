// Converts the recent apps tiles of a layout to dynamic folders (README R70). `bin/florb-remote.mjs
// convert-dynamic-folders` runs it against the sync server. The app has no code for the old tile: a phone with dynamic
// folders reads a recent apps tile as broken grid data.
//
// `{kind: "recents", name}` becomes `{kind: "dynamic", name, rule: RECENT_RULE, overflow: "preview"}`: the apps opened
// in the last 3 days, newest first, at most 20, with the last spot for the rest, as before. The item keeps its id, place,
// size and gestures. The `reflow` key (README R42) gets the same change.

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

/** The same rule as `RECENT_RULE` of web/launcher/src/rules/presets.ts; `__tests__/rules.test.ts` checks it. */
export const RECENT_RULE = {
  match: 'all',
  conditions: [{ kind: 'used', days: 3 }],
  exclude: [],
  pinned: [],
  hidden: false,
  sort: { by: 'recent' },
  limit: 20,
};

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRecents(item) {
  return item?.tile?.kind === 'recents';
}

function convertItems(items, what) {
  if (!Array.isArray(items)) {
    throw new Error(`${what} is not a list`);
  }
  return items.map((item, index) => {
    if (!isRecents(item)) {
      return item;
    }
    if (typeof item.tile.name !== 'string') {
      throw new Error(`${what}[${index}] is a recent apps tile without a name: run convert-2.6 first`);
    }
    return { ...item, tile: { kind: 'dynamic', name: item.tile.name, rule: RECENT_RULE, overflow: 'preview' } };
  });
}

/**
 * The layout with each recent apps tile as a dynamic folder. Throws for anything that is not a version 2 layout.
 * Returns the same object when there is nothing to convert.
 */
export function convertDynamicFolders(config) {
  if (!isObject(config) || config.version !== 2) {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN];
  if (!isObject(data)) {
    return config;
  }
  const panes = Object.entries(data).filter(([key, value]) => key.startsWith('pane:') && Array.isArray(value?.items) && value.items.some(isRecents));
  const reflowPanes = isObject(data.reflow) && isObject(data.reflow.panes) ? Object.entries(data.reflow.panes).filter(([, items]) => Array.isArray(items) && items.some(isRecents)) : [];
  if (panes.length === 0 && reflowPanes.length === 0) {
    return config;
  }
  const next = { ...data };
  for (const [key, value] of panes) {
    next[key] = { ...value, items: convertItems(value.items, key) };
  }
  if (reflowPanes.length > 0) {
    next.reflow = { ...data.reflow, panes: { ...data.reflow.panes, ...Object.fromEntries(reflowPanes.map(([paneId, items]) => [paneId, convertItems(items, `reflow.panes.${paneId}`)])) } };
  }
  return { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: next } };
}
