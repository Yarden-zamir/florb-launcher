import { convert26 } from '../bin/convert-2.6.mjs';
import { convertDynamicFolders } from '../bin/convert-dynamic-folders.mjs';
import { convertPaneIds } from '../bin/convert-pane-ids.mjs';
import { convertFolderCovers } from '../bin/convert-folder-covers.mjs';
import { convertV1 } from '../bin/convert-v1.mjs';
import { isLauncherPane, launcherPaneKind, validateConfig } from '../src/config';
import { seedConfig } from '../src/seed';
import { DEFAULT_GLOBAL_GESTURES } from '../web/launcher/src/actions';
import { focusOf } from '../web/launcher/src/focus';
import { KEYS, parseLauncherData } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

/** A version 1 layout like Yarden's (1.7): grids, a drawer, a site, and settings before icon pack sources. */
const v1 = {
  version: 1,
  pages: [
    {
      id: 'home',
      at: { x: 0, y: 0 },
      kind: 'grid',
      items: [
        { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.a' } },
        { id: 'f', col: 1, row: 0, w: 2, h: 2, tile: { kind: 'folder', name: 'Chat', apps: ['com.b', 'com.c'] } },
        { id: 'g', col: 3, row: 0, w: 1, h: 2, tile: { kind: 'folder', name: 'Tools', apps: ['com.d', 'com.e'], overflow: 'vertical' } },
      ],
    },
    { id: 'second', at: { x: 1, y: 0 }, kind: 'grid', items: [] },
    { id: 'drawer', at: { x: 0, y: -1 }, kind: 'drawer' },
    { id: 'groceries', at: { x: -1, y: 0 }, kind: 'site', label: 'Groceries', url: 'https://groceries.example.com/', appHosts: ['groceries.example.com'], signInHosts: ['github.com'], desktopMode: false },
  ],
  settings: {
    columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: true, dock: ['com.x', 'com.y'], drawerColumns: 4,
    hiddenApps: ['com.h'], appLabels: { 'com.a': 'A' }, swipeDownNotifications: true, doubleTapToLock: true, lockLayout: false, pageIndicator: true,
    iconPack: 'florb:neo-minimal', iconOverrides: {},
  },
};

describe('version 1 to 2', () => {
  it('makes a valid version 2 layout with the grids as stored data of the launcher panes', () => {
    const v2 = validateConfig(convert26(convertV1(v1)));
    expect(v2.panes.map(pane => [pane.id, launcherPaneKind(pane), isLauncherPane(pane)])).toEqual([
      ['home', 'grid', true],
      ['second', 'grid', true],
      ['drawer', 'drawer', true],
      ['groceries', null, false],
    ]);
    const data = parseLauncherData(v2.appData[LAUNCHER_ORIGIN]);
    expect(data.panes.home.items.map(item => item.tile)).toEqual([
      { kind: 'app', packageName: 'com.a' },
      { kind: 'folder', name: 'Chat', tiles: [{ id: 'f:com.b', tile: { kind: 'app', packageName: 'com.b' } }, { id: 'f:com.c', tile: { kind: 'app', packageName: 'com.c' } }], overflow: 'preview' },
      { kind: 'folder', name: 'Tools', tiles: [{ id: 'g:com.d', tile: { kind: 'app', packageName: 'com.d' } }, { id: 'g:com.e', tile: { kind: 'app', packageName: 'com.e' } }], overflow: 'vertical' },
    ]);
    expect(data.dock.map(entry => entry.tile)).toEqual([{ kind: 'app', packageName: 'com.x' }, { kind: 'app', packageName: 'com.y' }]);
    expect(data.drawer.columns).toBe(4);
    expect(data.grid).toMatchObject({ columns: 5, rows: 7 });
    expect(data.gestures).toMatchObject({ doubleTap: { kind: 'lock' }, swipeDown: { kind: 'notifications' } });
    expect(v2.settings).toEqual({ hiddenApps: ['com.h'], appLabels: { 'com.a': 'A' }, iconPack: 'florb:neo-minimal', iconOverrides: {}, iconPackSources: {}, pageDots: { shown: true, holdMs: 400 } });
  });

  it('refuses a layout that is not version 1', () => {
    expect(() => convertV1(convertV1(v1))).toThrow('not a version 1');
  });
});

/** Launcher data in the shape of 2.5, like Yarden's layout: folders of package names, a recent apps row, the dock as package names with its gestures and icon scales by package name, and a kept reflow base. */
const data25 = {
  grid: { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: true, lockLayout: false },
  dock: ['com.phone', 'com.chrome'],
  dockGestures: { 'com.chrome': { swipeUp: { kind: 'search' } } },
  dockIconScales: { 'com.phone': 1.25 },
  'pane:home': {
    items: [
      { id: 'office', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'folder', name: 'Office', apps: ['com.docs', 'com.sheets'], overflow: 'preview' }, gestures: { swipeUp: { kind: 'folder', itemId: 'office' } } },
      { id: 'r1', col: 0, row: 1, w: 2, h: 1, tile: { kind: 'recents' } },
      { id: 's1', col: 2, row: 1, w: 1, h: 1, tile: { kind: 'shortcut', packageName: 'com.chrome', shortcutId: 'incognito', label: 'Incognito' } },
      { id: 'a1', col: 3, row: 1, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.camera' }, iconScale: 1.5 },
    ],
  },
  'pane:second': { items: [] },
  reflow: { columns: 6, rows: 7, panes: { home: [{ id: 'x', col: 0, row: 0, w: 2, h: 2, tile: { kind: 'folder', name: 'X', apps: ['com.x1', 'com.x2'], overflow: 'vertical' } }] }, dock: ['com.phone'] },
};
const layout25 = { version: 2, panes: [], settings: {}, appData: { [LAUNCHER_ORIGIN]: data25 } };

describe('2.5 to 2.6', () => {
  it('gives folders and the dock tiles with ids, moves dock gestures and icon scales into the dock, names the recent apps', () => {
    const converted = convert26(layout25);
    const stored = converted.appData[LAUNCHER_ORIGIN];
    expect(stored.dockGestures).toBeUndefined();
    expect(stored.dockIconScales).toBeUndefined();
    // A recent apps tile is a dynamic folder now (README R70): convert it too, so the parser of the phone reads the result.
    const data = parseLauncherData(convertDynamicFolders(converted).appData[LAUNCHER_ORIGIN]);
    expect(data.dock).toEqual([
      { id: 'dock:com.phone', tile: { kind: 'app', packageName: 'com.phone' }, iconScale: 1.25 },
      { id: 'dock:com.chrome', tile: { kind: 'app', packageName: 'com.chrome' }, gestures: { swipeUp: { kind: 'search' } } },
    ]);
    const [office, recents, shortcut, camera] = data.panes.home.items;
    expect(office).toEqual({
      ...data25['pane:home'].items[0],
      tile: { kind: 'folder', name: 'Office', overflow: 'preview', tiles: [{ id: 'office:com.docs', tile: { kind: 'app', packageName: 'com.docs' } }, { id: 'office:com.sheets', tile: { kind: 'app', packageName: 'com.sheets' } }] },
    });
    expect(recents.tile).toMatchObject({ kind: 'dynamic', name: 'Recent' });
    expect([shortcut, camera]).toEqual(data25['pane:home'].items.slice(2));
    expect(data.reflow?.dock).toEqual([{ id: 'dock:com.phone', tile: { kind: 'app', packageName: 'com.phone' }, iconScale: 1.25 }]);
    expect(data.reflow?.panes.home[0].tile).toMatchObject({ kind: 'folder', tiles: [{ id: 'x:com.x1' }, { id: 'x:com.x2' }] });
  });

  it('changes nothing in a layout of 2.6, and refuses a layout that is not version 2', () => {
    const once = convert26(layout25);
    expect(convert26(once)).toBe(once);
    expect(() => convert26({ version: 1 })).toThrow('not a version 2');
  });
});

describe('3.9 to pane ids (README R84)', () => {
  const apps = ['A', 'B'].map(label => ({ label, packageName: `com.${label.toLowerCase()}`, icon: '' }));
  /** A 3.9 layout: "Go to a pane" with cells on a tile, in the global gestures and in an automation. */
  function layout39(then: string) {
    const seed = seedConfig(apps);
    const second = seed.panes.find(pane => pane.at?.x !== 0 || pane.at?.y !== 0);
    if (second?.at == null) {
      throw new Error('the starting layout has a second pane on the map');
    }
    const stored = seed.appData[LAUNCHER_ORIGIN];
    const toSecond = { kind: 'pane', x: second.at.x, y: second.at.y };
    const app = { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.a' }, gestures: { swipeUp: toSecond } };
    const inFolder = { id: 'f:com.b', tile: { kind: 'app', packageName: 'com.b' }, gestures: { tap: toSecond } };
    const folder = { id: 'f', col: 1, row: 0, w: 1, h: 1, tile: { kind: 'folder', name: 'F', overflow: 'preview', tiles: [inFolder] } };
    return {
      ...seed,
      appData: {
        ...seed.appData,
        [LAUNCHER_ORIGIN]: {
          ...stored,
          [KEYS.pane('home')]: { items: [app, folder] },
          gestures: { ...DEFAULT_GLOBAL_GESTURES, swipeLeft: { kind: 'pane', x: 0, y: 0 }, swipeRight: { kind: 'pane', x: 40, y: 40 } },
          focus: { modes: [], automations: [{ id: 'charge', name: 'Charge', when: { match: 'all', conditions: [{ kind: 'charging' }] }, then }] },
        },
      },
    };
  }

  it('names the pane at the cell, turns a cell without a pane into nothing, and the phone reads the result', () => {
    const before = layout39('florb://action/pane?x=0&y=0');
    const second = before.panes.find(pane => pane.at !== null && (pane.at.x !== 0 || pane.at.y !== 0));
    const converted = validateConfig(convertPaneIds(before));
    const stored = converted.appData[LAUNCHER_ORIGIN];
    const data = parseLauncherData(stored);
    const [app, folder] = data.panes.home.items;
    expect(app.gestures).toEqual({ swipeUp: { kind: 'pane', paneId: second?.id } });
    expect(folder.tile.kind === 'folder' && folder.tile.tiles[0].gestures).toEqual({ tap: { kind: 'pane', paneId: second?.id } });
    expect(data.gestures.swipeLeft).toEqual({ kind: 'pane', paneId: 'home' });
    expect(data.gestures.swipeRight).toEqual({ kind: 'none' });
    expect(focusOf(stored).automations[0].then).toBe('florb://action/pane?pane=home');
    expect(convertPaneIds(converted)).toBe(converted);
  });

  it('stops at an automation that goes to a cell without a pane, and refuses a layout that is not version 2', () => {
    expect(() => convertPaneIds(layout39('florb://action/pane?x=9&y=9'))).toThrow('has no pane');
    expect(() => convertPaneIds({ version: 1 })).toThrow('not a version 2');
  });
});

describe('3.9 folder covers to the cover flag (README R28, R85)', () => {
  const app = (id: string, packageName: string) => ({ id, tile: { kind: 'app', packageName } });
  const folder = (id: string, gestures: object) => ({ id, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'folder', name: 'F', overflow: 'preview', tiles: [app(`${id}:a`, 'com.a'), app(`${id}:b`, 'com.b')] }, gestures });
  const cover = (id: string) => ({ tap: { kind: 'app', packageName: 'com.a' }, swipeUp: { kind: 'folder', itemId: id } });
  function layout39(items: object[]) {
    const seed = seedConfig([]);
    const stored = seed.appData[LAUNCHER_ORIGIN];
    return { ...seed, appData: { ...seed.appData, [LAUNCHER_ORIGIN]: { ...stored, [KEYS.pane('home')]: { items }, reflow: { columns: 5, rows: 7, panes: { home: items }, dock: [] } } } };
  }

  it('turns the old pair of gestures into cover: true, keeps other gestures, and the phone reads the result', () => {
    const before = layout39([folder('f1', cover('f1')), folder('f2', { ...cover('f2'), swipeDown: { kind: 'lock' } })]);
    const converted = validateConfig(convertFolderCovers(before));
    const data = parseLauncherData(converted.appData[LAUNCHER_ORIGIN]);
    const [plain, withSwipe] = data.panes.home.items;
    expect(plain.tile).toMatchObject({ kind: 'folder', cover: true });
    expect(plain.gestures).toBeUndefined();
    expect(withSwipe.tile).toMatchObject({ cover: true });
    expect(withSwipe.gestures).toEqual({ swipeDown: { kind: 'lock' } });
    expect(data.reflow?.panes.home[0].tile).toMatchObject({ cover: true });
    expect(convertFolderCovers(converted)).toBe(converted);
  });

  it('keeps a folder whose tap opens another app as it is, and refuses a layout that is not version 2', () => {
    const other = folder('f', { tap: { kind: 'app', packageName: 'com.b' }, swipeUp: { kind: 'folder', itemId: 'f' } });
    const before = layout39([other]);
    expect(convertFolderCovers(before)).toBe(before);
    expect(() => convertFolderCovers({ version: 1 })).toThrow('not a version 2');
  });
});
