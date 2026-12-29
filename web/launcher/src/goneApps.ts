/**
 * Tiles of uninstalled apps (README R86). When an app leaves the phone, its tiles leave the layout: the app tiles and
 * the shortcut tiles of that app, on every grid, in folders, in the dock, on canvases, in the docks and the swaps of
 * focus modes, and in the reflow base. A grid folder with one tile left becomes that tile (README R24).
 *
 * Per-app settings that show nothing by themselves stay, so a reinstall brings them back: tags, names, picked icons,
 * hidden apps, the pins and the excludes of dynamic folders, the apps that a mode hides, gestures that open the app.
 *
 * React Native runs it (src/goneApps.ts) after the phone confirmed that the packages do not exist. Plain TypeScript.
 */
import { parseFocus, toFocusJson, type FocusData } from './focus';
import { removeFromFolder } from './grid';
import {
  CANVAS_KEY_PREFIX,
  InvalidDataError,
  KEYS,
  PANE_KEY_PREFIX,
  parseCanvas,
  parseDock,
  parseGridPane,
  parseReflowBase,
  toJson,
  type CanvasData,
  type DockEntry,
  type GridItem,
  type IconTile,
  type ReflowBase,
  type TextTile,
  type Tile,
} from './model';
import type { Json } from './protocol';
import { sameJson } from './reflow';

/** True for a tile of one cell that stays. */
type Keep = (tile: IconTile) => boolean;

/** The app that a tile of one cell belongs to: an app tile and a shortcut tile belong to their package. */
export function appOfTile(tile: IconTile): string | null {
  switch (tile.kind) {
    case 'app':
    case 'shortcut':
      return tile.packageName;
    case 'contact':
    case 'link':
    case 'unknown':
      return null;
  }
}

/** True for a tile that stays on a grid or a canvas. Only tiles of one cell can go; a folder changes on its own. */
function keepsTile(tile: Tile | TextTile, keep: Keep): boolean {
  switch (tile.kind) {
    case 'app':
    case 'shortcut':
    case 'contact':
    case 'link':
    case 'unknown':
      return keep(tile);
    case 'folder':
    case 'dynamic':
    case 'widget':
    case 'portal':
    case 'glance':
    case 'text':
      return true;
  }
}

function stripEntries(entries: ReadonlyArray<DockEntry>, keep: Keep): DockEntry[] {
  return entries.filter(entry => keep(entry.tile));
}

/** A grid takes the tiles out of its folders as a drag out does (`removeFromFolder`), then drops its own tiles. */
function stripItems(items: ReadonlyArray<GridItem>, keep: Keep): GridItem[] {
  let next: GridItem[] = [...items];
  for (const item of items) {
    if (item.tile.kind === 'folder') {
      for (const entry of item.tile.tiles) {
        if (!keep(entry.tile)) {
          next = removeFromFolder(next, item.id, entry.id);
        }
      }
    }
  }
  return next.filter(item => keepsTile(item.tile, keep));
}

/** A canvas folder keeps its other tiles, as "Remove from folder" on a canvas does. */
function stripCanvas(canvas: CanvasData, keep: Keep): CanvasData {
  const items = canvas.items.flatMap(item => {
    if (item.tile.kind === 'folder') {
      return [{ ...item, tile: { ...item.tile, tiles: stripEntries(item.tile.tiles, keep) } }];
    }
    return keepsTile(item.tile, keep) ? [item] : [];
  });
  return { ...canvas, items };
}

/** A mode's dock loses the tiles; a swap to a tile that goes ends, so the layout's own tile shows again. */
function stripFocus(focus: FocusData, keep: Keep): FocusData {
  const modes = focus.modes.map(mode => ({
    ...mode,
    grids: Object.fromEntries(
      Object.entries(mode.grids).map(([paneId, grid]) => [paneId, { ...grid, swap: Object.fromEntries(Object.entries(grid.swap).filter(([, tile]) => keep(tile))) }]),
    ),
    ...(mode.dock === undefined ? {} : { dock: stripEntries(mode.dock, keep) }),
  }));
  return { ...focus, modes };
}

function stripReflow(base: ReflowBase, keep: Keep): ReflowBase {
  return {
    ...base,
    panes: Object.fromEntries(Object.entries(base.panes).map(([paneId, items]) => [paneId, stripItems(items, keep)])),
    dock: stripEntries(base.dock, keep),
  };
}

type KeyName = keyof typeof KEYS;

/**
 * The tiles of one cell in each key of the launcher data (model.ts). Null: the key holds no tile. A new key in `KEYS`
 * does not compile until it has an entry here.
 */
const STRIP: { readonly [K in KeyName]: ((value: Json, keep: Keep) => Json) | null } = {
  grid: null,
  drawer: null,
  // Package names only: an entry of an app that is not installed changes nothing.
  known: null,
  // Actions that open an app are settings: a tap on an app that is gone shows a notice.
  gestures: null,
  tags: null,
  dock: (value, keep) => toJson(stripEntries(parseDock(value), keep)),
  pane: (value, keep) => {
    const pane = parseGridPane(value);
    return toJson({ ...pane, items: stripItems(pane.items, keep) });
  },
  canvas: (value, keep) => toJson(stripCanvas(parseCanvas(value), keep)),
  reflow: (value, keep) => toJson(stripReflow(parseReflowBase(value), keep)),
  focus: (value, keep) => toFocusJson(stripFocus(parseFocus(value), keep)),
};

/** The kind of a stored key, or null for a key that is not launcher data of model.ts (`searchSettings`, …). */
function keyName(key: string): KeyName | null {
  if (key.startsWith(PANE_KEY_PREFIX)) {
    return 'pane';
  }
  if (key.startsWith(CANVAS_KEY_PREFIX)) {
    return 'canvas';
  }
  return (Object.keys(KEYS) as KeyName[]).find(name => KEYS[name] === key) ?? null;
}

/** The key's value with only the tiles that `keep` keeps, or null when the key holds no tile or does not read. */
function stripKey(key: string, value: Json, keep: Keep): Json | null {
  const name = keyName(key);
  const strip = name === null ? null : STRIP[name];
  if (strip === null) {
    return null;
  }
  try {
    return strip(value, keep);
  } catch (problem) {
    // Broken data stays as it is: the page shows it as broken and offers a reset.
    if (problem instanceof InvalidDataError) {
      return null;
    }
    throw problem;
  }
}

/** The apps that tiles of the launcher data belong to (`appOfTile`), in every place that `withoutApps` looks. */
export function layoutApps(data: Readonly<Record<string, Json>>): Set<string> {
  const apps = new Set<string>();
  const record: Keep = tile => {
    const app = appOfTile(tile);
    if (app !== null) {
      apps.add(app);
    }
    return true;
  };
  for (const [key, value] of Object.entries(data)) {
    stripKey(key, value, record);
  }
  return apps;
}

/** The keys that change, with their stored values before and the values after. Each key is a whole value. */
export type DataChange = { readonly before: Readonly<Record<string, Json>>; readonly after: Readonly<Record<string, Json>> };

/** The launcher data without the tiles of the apps `gone`: only the keys that change, or null when none does. */
export function withoutApps(data: Readonly<Record<string, Json>>, gone: ReadonlySet<string>): DataChange | null {
  const before: Record<string, Json> = {};
  const after: Record<string, Json> = {};
  const keep: Keep = tile => {
    const app = appOfTile(tile);
    return app === null || !gone.has(app);
  };
  for (const [key, value] of Object.entries(data)) {
    const stripped = stripKey(key, value, keep);
    // Against the value as the model reads it, so a key in another key order or with defaults left out changes nothing.
    if (stripped !== null && !sameJson(stripped, stripKey(key, value, () => true))) {
      before[key] = value;
      after[key] = stripped;
    }
  }
  return Object.keys(after).length === 0 ? null : { before, after };
}
