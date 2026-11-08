/**
 * The action system: triggers (a tap, a swipe, Home) bound to actions. One `Action` type and one runner
 * (`runner.ts`) serve every trigger: app icons, folders, dock apps, the empty grid area, and Home.
 *
 * Storage, in the data of the launcher origin (model.ts):
 * - `GridItem.gestures`: the gestures of one tile on a grid.
 * - `DockEntry.gestures`: the gestures of one dock tile.
 * - `gestures`: the global gestures (`GlobalGestures`).
 *
 * A trigger that an item does not bind keeps the item's own behaviour: a tap opens the app or the folder, a long press
 * shows the menu, a swipe moves the pager.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { MINI_PANE_SIZE, isPackageName, type SwipeDirection } from './protocol';

/** Actions without options, with their names. A new action without options is one entry here. */
export const SIMPLE_ACTIONS = {
  none: 'Nothing',
  drawer: 'Open the app list',
  notifications: 'Expand notifications',
  lock: 'Lock the screen',
  settings: 'Launcher settings',
  gridMenu: 'Grid menu',
  recents: 'Show recent apps',
  search: 'Search',
  /** The app before the one in front (README R60); needs Usage access. */
  lastApp: 'Open the last app',
} as const;
export type SimpleActionKind = keyof typeof SIMPLE_ACTIONS;

export type Action =
  | { readonly kind: SimpleActionKind }
  | { readonly kind: 'app'; readonly packageName: string }
  /** `label` is the shortcut's name when it was picked, for the settings. */
  | { readonly kind: 'shortcut'; readonly packageName: string; readonly shortcutId: string; readonly label: string }
  /** A folder on the same grid pane, by item id. */
  | { readonly kind: 'folder'; readonly itemId: string }
  /** The pane at this map position. */
  | { readonly kind: 'pane'; readonly x: number; readonly y: number }
  /** The pane `paneId`, on the map or off it, in a floating card of at most `width` × `height` dp (README R57). */
  | { readonly kind: 'miniPane'; readonly paneId: string; readonly width: number; readonly height: number };

export type ActionKind = Action['kind'];

export const ITEM_TRIGGERS = ['tap', 'longPress', 'swipeUp', 'swipeDown'] as const;
export type ItemTrigger = (typeof ITEM_TRIGGERS)[number];
/** A missing trigger keeps the item's own behaviour. */
export type ItemGestures = Readonly<Partial<Record<ItemTrigger, Action>>>;

/**
 * `tap` and `doubleTap` on an empty grid area. The swipes come from the launcher when the pane has no pane in that
 * direction (a pane there wins). `home`: the Home button while Home is on screen.
 */
export const GLOBAL_TRIGGERS = ['tap', 'doubleTap', 'swipeUp', 'swipeDown', 'swipeLeft', 'swipeRight', 'home'] as const;
export type GlobalTrigger = (typeof GLOBAL_TRIGGERS)[number];
export type GlobalGestures = Readonly<Record<GlobalTrigger, Action>>;

export const TRIGGER_LABELS: Readonly<Record<ItemTrigger | GlobalTrigger, string>> = {
  tap: 'Tap',
  doubleTap: 'Double-tap',
  longPress: 'Long press',
  swipeUp: 'Swipe up',
  swipeDown: 'Swipe down',
  swipeLeft: 'Swipe left',
  swipeRight: 'Swipe right',
  home: 'Home button on Home',
};

const NONE: Action = { kind: 'none' };

/**
 * A layout without `gestures`: a swipe down where no pane is above expands the notifications; search opens with a
 * swipe up where no pane is below, and with Home while Home is on screen; nothing else.
 */
export const DEFAULT_GLOBAL_GESTURES: GlobalGestures = {
  tap: NONE,
  doubleTap: NONE,
  swipeUp: { kind: 'search' },
  swipeDown: { kind: 'notifications' },
  swipeLeft: NONE,
  swipeRight: NONE,
  home: { kind: 'search' },
};

/** The global trigger of a `swipe` event of the launcher (protocol.ts). */
export const SWIPE_TRIGGERS: Readonly<Record<SwipeDirection, GlobalTrigger>> = {
  up: 'swipeUp',
  down: 'swipeDown',
  left: 'swipeLeft',
  right: 'swipeRight',
};

/**
 * The folder cover preset (as in Action Launcher): a tap opens the first app, a swipe up opens the folder. A folder
 * whose tap opens an app shows that app's icon (FolderTile.tsx).
 */
export function coverGestures(itemId: string, firstApp: string, current: ItemGestures | undefined): ItemGestures {
  return { ...current, tap: { kind: 'app', packageName: firstApp }, swipeUp: { kind: 'folder', itemId } };
}

/** The app that a folder shows as its cover, or null when it shows as a folder. */
export function coverApp(gestures: ItemGestures | undefined): string | null {
  const tap = gestures?.tap;
  return tap?.kind === 'app' ? tap.packageName : null;
}

/** Swipe directions that an item binds: the page takes those swipes from the pager (data-florb-swipe). */
export function boundSwipes(gestures: ItemGestures | undefined): string {
  return [gestures?.swipeUp && 'up', gestures?.swipeDown && 'down'].filter(Boolean).join(' ');
}

// --- Names ----------------------------------------------------------------------------------------------------------

export type NameLookup = {
  readonly app: (packageName: string) => string;
  readonly folder: (itemId: string) => string | null;
  /** The name of a pane of the layout, or null when it is gone. */
  readonly pane: (paneId: string) => string | null;
};

/** The sizes that the action picker offers for a mini pane, in dp. A size larger than the screen shrinks to fit. */
export const MINI_PANE_SIZES = [
  { label: 'Small', width: 280, height: 220 },
  { label: 'Medium', width: 340, height: 400 },
  { label: 'Tall', width: 360, height: 600 },
  { label: 'As large as the screen allows', width: MINI_PANE_SIZE.max, height: MINI_PANE_SIZE.max },
] as const;

export function actionLabel(action: Action, names: NameLookup): string {
  switch (action.kind) {
    case 'app':
      return `Open ${names.app(action.packageName)}`;
    case 'shortcut':
      return `${names.app(action.packageName)}: ${action.label}`;
    case 'folder': {
      const name = names.folder(action.itemId);
      return name === null ? 'Open a removed folder' : `Open folder ${name}`;
    }
    case 'pane':
      return `Go to the pane at ${action.x}, ${action.y}`;
    case 'miniPane': {
      const name = names.pane(action.paneId);
      return name === null ? 'Open a removed pane as a mini pane' : `Open ${name} as a mini pane`;
    }
    default:
      return SIMPLE_ACTIONS[action.kind];
  }
}

// --- Parsing --------------------------------------------------------------------------------------------------------

export class InvalidActionError extends Error {}

function fail(message: string): never {
  throw new InvalidActionError(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, limit: number, what: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit) {
    fail(`${what} is not text of 1 to ${limit} characters`);
  }
  return value;
}

function coordinate(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > MAP_LIMIT) {
    fail(`${what} is not a whole number between -${MAP_LIMIT} and ${MAP_LIMIT}`);
  }
  return value;
}

function packageName(value: unknown, what: string): string {
  if (!isPackageName(value)) {
    fail(`${what} is not a package name`);
  }
  return value;
}

function miniSize(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MINI_PANE_SIZE.min || value > MINI_PANE_SIZE.max) {
    fail(`${what} is not a whole number of dp between ${MINI_PANE_SIZE.min} and ${MINI_PANE_SIZE.max}`);
  }
  return value;
}

/** Map positions of actions. The same limit as `BridgeMessages.MAP_LIMIT`. */
export const MAP_LIMIT = 1000;
/** Characters of a pane id. The same limit as `BridgeMessages.PANE_ID_LIMIT`. */
export const PANE_ID_LIMIT = 100;

export function parseAction(value: unknown, what: string): Action {
  if (!isObject(value) || typeof value.kind !== 'string') {
    fail(`${what} is not an action`);
  }
  const kind = value.kind;
  if (Object.hasOwn(SIMPLE_ACTIONS, kind)) {
    return { kind: kind as SimpleActionKind };
  }
  switch (kind) {
    case 'app':
      return { kind, packageName: packageName(value.packageName, `${what}.packageName`) };
    case 'shortcut':
      return {
        kind,
        packageName: packageName(value.packageName, `${what}.packageName`),
        shortcutId: text(value.shortcutId, 500, `${what}.shortcutId`),
        label: text(value.label, 100, `${what}.label`),
      };
    case 'folder':
      return { kind, itemId: text(value.itemId, 100, `${what}.itemId`) };
    case 'pane':
      return { kind, x: coordinate(value.x, `${what}.x`), y: coordinate(value.y, `${what}.y`) };
    case 'miniPane':
      return {
        kind,
        paneId: text(value.paneId, PANE_ID_LIMIT, `${what}.paneId`),
        width: miniSize(value.width, `${what}.width`),
        height: miniSize(value.height, `${what}.height`),
      };
    default:
      fail(`${what}.kind is unknown`);
  }
}

export function parseItemGestures(value: unknown, what: string): ItemGestures {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const result: Partial<Record<ItemTrigger, Action>> = {};
  for (const [trigger, action] of Object.entries(value)) {
    if (!(ITEM_TRIGGERS as ReadonlyArray<string>).includes(trigger)) {
      fail(`${what}.${trigger.slice(0, 40)} is not a trigger`);
    }
    result[trigger as ItemTrigger] = parseAction(action, `${what}.${trigger}`);
  }
  return result;
}

/** Every trigger must be there: a missing one is a broken write, not a default. */
export function parseGlobalGestures(value: unknown, what = 'gestures'): GlobalGestures {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  return Object.fromEntries(GLOBAL_TRIGGERS.map(trigger => [trigger, parseAction(value[trigger], `${what}.${trigger}`)])) as GlobalGestures;
}

/** The gestures without `trigger`; undefined when none are left, so the item stores nothing. */
export function withGesture(gestures: ItemGestures | undefined, trigger: ItemTrigger, action: Action | null): ItemGestures | undefined {
  const next: Partial<Record<ItemTrigger, Action>> = { ...gestures };
  if (action === null) {
    delete next[trigger];
  } else {
    next[trigger] = action;
  }
  return Object.keys(next).length === 0 ? undefined : next;
}
