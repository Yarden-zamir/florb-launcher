import { convertV1 } from '../bin/convert-v1.mjs';
import { isLauncherPane, launcherPaneKind, validateConfig } from '../src/config';
import { parseLauncherData } from '../web/launcher/src/model';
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
    const v2 = validateConfig(convertV1(v1));
    expect(v2.panes.map(pane => [pane.id, launcherPaneKind(pane), isLauncherPane(pane)])).toEqual([
      ['home', 'grid', true],
      ['second', 'grid', true],
      ['drawer', 'drawer', true],
      ['groceries', null, false],
    ]);
    const data = parseLauncherData(v2.appData[LAUNCHER_ORIGIN]);
    expect(data.panes.home.items.map(item => item.tile)).toEqual([
      { kind: 'app', packageName: 'com.a' },
      { kind: 'folder', name: 'Chat', apps: ['com.b', 'com.c'], overflow: 'preview' },
      { kind: 'folder', name: 'Tools', apps: ['com.d', 'com.e'], overflow: 'vertical' },
    ]);
    expect(data.dock).toEqual(['com.x', 'com.y']);
    expect(data.drawer.columns).toBe(4);
    expect(data.grid).toMatchObject({ columns: 5, rows: 7 });
    expect(data.gestures).toMatchObject({ doubleTap: { kind: 'lock' }, swipeDown: { kind: 'notifications' } });
    expect(v2.settings).toEqual({ hiddenApps: ['com.h'], appLabels: { 'com.a': 'A' }, iconPack: 'florb:neo-minimal', iconOverrides: {}, iconPackSources: {}, pageDots: { shown: true, holdMs: 400 } });
  });

  it('refuses a layout that is not version 1', () => {
    expect(() => convertV1(convertV1(v1))).toThrow('not a version 1');
  });
});
