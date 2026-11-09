// Converts the "Go to a pane" actions of a layout of 3.9 or earlier from a map cell to a pane id (README R84).
// `bin/florb-remote.mjs convert-pane-ids` runs it against the sync server. The app has no code for the old form: a phone
// with pane ids reads a cell action as broken grid data, and refuses a cell address.
//
// - The gesture action `{kind: "pane", x, y}` becomes `{kind: "pane", paneId}` of the pane at that cell, anywhere in
//   the launcher data (grid items, folders, the dock, the global gestures, canvas tiles, the reflow key, focus docks).
//   A cell without a pane did nothing but show a toast, so its action becomes `{kind: "none"}`.
// - The address `florb://action/pane?x=&y=` of an automation (README R83) becomes `florb://action/pane?pane=<id>`. An
//   automation that goes to a cell without a pane stops the conversion: change it in the layout editor first.
//
// Shortcuts and links in other apps keep the old address. They show a toast on the phone; make them again.

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

const OLD_ADDRESS = 'florb://action/pane?';

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCellAction(value) {
  return isObject(value) && value.kind === 'pane' && Number.isInteger(value.x) && Number.isInteger(value.y);
}

/** The x and y of an old address, or null for any other text. */
function addressCell(text) {
  if (typeof text !== 'string' || !text.startsWith(OLD_ADDRESS)) {
    return null;
  }
  const query = new URLSearchParams(text.slice(OLD_ADDRESS.length));
  if (query.has('pane')) {
    return null;
  }
  const [x, y] = [Number(query.get('x')), Number(query.get('y'))];
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new Error(`${text} is not a Florb action address`);
  }
  return { x, y };
}

/**
 * The layout with each "Go to a pane" action naming a pane id. Throws for anything that is not a version 2 layout, and
 * for an automation that goes to a cell without a pane. Returns the same object when there is nothing to convert.
 */
export function convertPaneIds(config) {
  if (!isObject(config) || config.version !== 2 || !Array.isArray(config.panes)) {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN];
  if (!isObject(data)) {
    return config;
  }
  const byCell = new Map(config.panes.filter(pane => isObject(pane.at)).map(pane => [`${pane.at.x},${pane.at.y}`, pane.id]));
  let changed = false;
  const walk = (value, where) => {
    if (isCellAction(value)) {
      changed = true;
      const paneId = byCell.get(`${value.x},${value.y}`);
      return paneId === undefined ? { kind: 'none' } : { kind: 'pane', paneId };
    }
    const cell = addressCell(value);
    if (cell !== null) {
      const paneId = byCell.get(`${cell.x},${cell.y}`);
      if (paneId === undefined) {
        throw new Error(`${where} goes to ${cell.x}, ${cell.y}, which has no pane: change it in the layout editor first`);
      }
      changed = true;
      return `florb://action/pane?pane=${encodeURIComponent(paneId)}`;
    }
    if (Array.isArray(value)) {
      return value.map((entry, index) => walk(entry, `${where}[${index}]`));
    }
    if (isObject(value)) {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry, `${where}.${key}`)]));
    }
    return value;
  };
  const next = walk(data, LAUNCHER_ORIGIN);
  return changed ? { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: next } } : config;
}
