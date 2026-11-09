import { convert19 } from '../bin/convert-1.9.mjs';
import {
  DEFAULT_GLOBAL_GESTURES,
  SWIPE_TRIGGERS,
  GLOBAL_TRIGGERS,
  InvalidActionError,
  boundSwipes,
  coverApp,
  coverGestures,
  parseAction,
  parseGlobalGestures,
  parseItemGestures,
  withGesture,
  type Action,
} from '../web/launcher/src/actions';
import { dropOnItem, removeFromFolder } from '../web/launcher/src/grid';
import { parseLauncherData, type GridItem } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

describe('actions', () => {
  it('reads every kind of action', () => {
    const actions: Action[] = [
      { kind: 'none' },
      { kind: 'drawer' },
      { kind: 'notifications' },
      { kind: 'lock' },
      { kind: 'settings' },
      { kind: 'gridMenu' },
      { kind: 'recents' },
      { kind: 'app', packageName: 'com.android.chrome' },
      { kind: 'shortcut', packageName: 'com.whatsapp', shortcutId: 'chat-1', label: 'Mom' },
      { kind: 'folder', itemId: 'folder-1' },
      { kind: 'pane', paneId: 'calendar' },
      { kind: 'miniPane', paneId: 'calendar', width: 340, height: 400 },
    ];
    for (const action of actions) {
      expect(parseAction(JSON.parse(JSON.stringify(action)), 'a')).toEqual(action);
    }
  });

  it('refuses unknown kinds, bad package names, bad sizes and cells instead of panes', () => {
    for (const bad of [
      { kind: 'evaluate' },
      { kind: 'app', packageName: 'intent://x' },
      { kind: 'shortcut', packageName: 'com.a', shortcutId: '', label: 'x' },
      // A map cell is not a pane: the action names the pane, so it follows a moved pane (README R84).
      { kind: 'pane', x: 1, y: 0 },
      { kind: 'pane', paneId: '' },
      { kind: 'folder' },
      { kind: 'miniPane', paneId: 'calendar', width: 119, height: 400 },
      { kind: 'miniPane', paneId: 'calendar', width: 340, height: 1201 },
      { kind: 'miniPane', paneId: 'calendar', width: 340.5, height: 400 },
      { kind: 'miniPane', paneId: '', width: 340, height: 400 },
      { kind: 'miniPane', width: 340, height: 400 },
      'lock',
      null,
    ]) {
      expect(() => parseAction(bad, 'a')).toThrow(InvalidActionError);
    }
  });

  it('needs every global trigger, and allows any subset of item triggers', () => {
    expect(parseGlobalGestures(DEFAULT_GLOBAL_GESTURES)).toEqual(DEFAULT_GLOBAL_GESTURES);
    const missing: Record<string, Action> = { ...DEFAULT_GLOBAL_GESTURES };
    delete missing.home;
    expect(() => parseGlobalGestures(missing)).toThrow('gestures.home');
    expect(parseItemGestures({ swipeUp: { kind: 'lock' } }, 'g')).toEqual({ swipeUp: { kind: 'lock' } });
    expect(() => parseItemGestures({ wiggle: { kind: 'lock' } }, 'g')).toThrow('not a trigger');
    expect(GLOBAL_TRIGGERS).toContain('home');
  });

  it('keeps the old behaviour without stored gestures: a swipe down expands the notifications', () => {
    const data = parseLauncherData({});
    expect(data.gestures.swipeDown).toEqual({ kind: 'notifications' });
    expect(data.gestures.doubleTap).toEqual({ kind: 'none' });
    expect(data.dock).toEqual([]);
  });

  it('reads item gestures on grid items and in the dock, and refuses broken ones', () => {
    const item = { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.a' }, gestures: { swipeUp: { kind: 'drawer' } } };
    const data = parseLauncherData({ 'pane:home': { items: [item] }, dock: [{ id: 'd', tile: { kind: 'app', packageName: 'com.b' }, gestures: { tap: { kind: 'lock' } } }] });
    expect(data.panes.home.items[0].gestures).toEqual({ swipeUp: { kind: 'drawer' } });
    expect(data.dock[0].gestures?.tap).toEqual({ kind: 'lock' });
    expect(() => parseLauncherData({ 'pane:home': { items: [{ ...item, gestures: { tap: { kind: 'nope' } } }] } })).toThrow(InvalidActionError);
  });

  it('removes the gestures object when its last trigger goes', () => {
    expect(withGesture({ tap: { kind: 'lock' } }, 'tap', null)).toBeUndefined();
    expect(withGesture(undefined, 'swipeDown', { kind: 'lock' })).toEqual({ swipeDown: { kind: 'lock' } });
  });

  it('makes a folder cover from gestures only: a tap opens the first app, a swipe up opens the folder', () => {
    const gestures = coverGestures('f1', 'com.a', { swipeDown: { kind: 'lock' } });
    expect(gestures).toEqual({ tap: { kind: 'app', packageName: 'com.a' }, swipeUp: { kind: 'folder', itemId: 'f1' }, swipeDown: { kind: 'lock' } });
    expect(coverApp(gestures)).toBe('com.a');
    expect(coverApp({ tap: { kind: 'lock' } })).toBeNull();
    expect(boundSwipes(gestures)).toBe('up down');
    expect(boundSwipes(undefined)).toBe('');
  });

  it('keeps the gestures of a tile in a folder, and drops the gestures of a folder that becomes its last tile', () => {
    const app: GridItem = { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.a' }, gestures: { tap: { kind: 'lock' } } };
    const [folder] = dropOnItem([app], { id: 'b', tile: { kind: 'app', packageName: 'com.b' } }, 'a');
    expect(folder.tile.kind).toBe('folder');
    expect(folder.gestures).toBeUndefined();
    const cover: GridItem = { ...folder, gestures: coverGestures(folder.id, 'com.a', undefined) };
    const [single] = removeFromFolder([cover], folder.id, 'b');
    expect(single).toEqual(app);
  });
});

describe('convert-1.9', () => {
  const layout = (settings: object, grid: object) => ({
    version: 2,
    panes: [],
    settings: { hiddenApps: [], appLabels: {}, iconPack: null, iconOverrides: {}, iconPackSources: {}, ...settings },
    appData: { [LAUNCHER_ORIGIN]: { grid: { columns: 5, ...grid } } },
  });

  it('moves double-tap to lock and the swipe-down setting into the gestures', () => {
    const converted = convert19(layout({ swipeDownNotifications: false }, { doubleTapToLock: true, pageIndicator: false }));
    const data = converted.appData[LAUNCHER_ORIGIN];
    expect(converted.settings).not.toHaveProperty('swipeDownNotifications');
    expect(converted.settings.pageDots).toEqual({ shown: false, holdMs: 400 });
    expect(data.grid).toEqual({ columns: 5 });
    expect(parseGlobalGestures(data.gestures)).toEqual({ ...DEFAULT_GLOBAL_GESTURES, doubleTap: { kind: 'lock' }, swipeUp: { kind: 'none' }, swipeDown: { kind: 'none' }, home: { kind: 'none' } });
  });

  it('leaves a converted layout alone', () => {
    const once = convert19(layout({ swipeDownNotifications: true }, { doubleTapToLock: false, pageIndicator: true }));
    expect(convert19(once)).toBe(once);
    expect(() => convert19({ version: 1 })).toThrow('not a version 2');
  });
});

describe('a swipe without a pane in its direction (README R27)', () => {
  it('runs the bound action of that finger direction, the stored one over the default', () => {
    // The stored gestures of the report: Search on a swipe down and up.
    const stored = parseGlobalGestures({ ...DEFAULT_GLOBAL_GESTURES, swipeUp: { kind: 'search' }, swipeDown: { kind: 'search' } });
    expect(stored[SWIPE_TRIGGERS.down]).toEqual({ kind: 'search' });
    expect(stored[SWIPE_TRIGGERS.up]).toEqual({ kind: 'search' });
    // Only a layout without the key falls back to the shade.
    expect(DEFAULT_GLOBAL_GESTURES[SWIPE_TRIGGERS.down]).toEqual({ kind: 'notifications' });
  });
});
