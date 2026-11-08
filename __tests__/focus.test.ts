import {
  FOCUS_OFF,
  activeMode,
  changedKeys,
  focusOf,
  hiddenByMode,
  isModeId,
  modeColors,
  newMode,
  parseFocus,
  withMode,
  withoutHidden,
  type FocusMode,
} from '../web/launcher/src/focus';
import { InvalidDataError, parseLauncherData, type GridItem } from '../web/launcher/src/model';
import type { AppEntry } from '../web/launcher/src/protocol';

const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: `com.${id}` }, iconScale: 1.5 });
const widget: GridItem = { id: 'w', col: 0, row: 2, w: 2, h: 2, tile: { kind: 'widget', widget: { html: '<b>x</b>', hosts: [] } } };
const entry = (packageName: string): AppEntry => ({ packageName, label: packageName, icon: '', ownIcon: '', hidden: false });

const work: FocusMode = {
  id: 'work',
  name: 'Work',
  panes: { calendar: { x: 1, y: 0 }, games: null },
  grids: { home: { hide: ['b'], swap: { a: { kind: 'app', packageName: 'com.slack' }, w: { kind: 'app', packageName: 'com.slack' } } } },
  dock: [{ id: 'd1', tile: { kind: 'app', packageName: 'com.mail' } }],
  colors: 'wallpaper',
  hideApps: ['com.instagram'],
};

const stored = {
  'pane:home': { items: [app('a', 0, 0), app('b', 1, 0), widget] },
  'pane:second': { items: [app('c', 0, 0)] },
  dock: [{ id: 'd0', tile: { kind: 'app', packageName: 'com.phone' } }],
  focus: { modes: [work] },
};

describe('focus modes', () => {
  it('reads the modes of the stored data, and none when the key is missing', () => {
    expect(focusOf(JSON.parse(JSON.stringify(stored))).modes).toEqual([work]);
    expect(focusOf({}).modes).toEqual([]);
  });

  it('refuses broken modes as broken launcher data', () => {
    const broken = (mode: unknown) => () => parseFocus({ modes: [mode] });
    expect(broken({ ...work, id: 'Work mode' })).toThrow(InvalidDataError);
    expect(broken({ ...work, panes: { a: { x: 1, y: 0 }, b: { x: 1, y: 0 } } })).toThrow(/two panes at 1,0/);
    expect(broken({ ...work, grids: { home: { hide: ['a'], swap: { a: { kind: 'app', packageName: 'x' } } } } })).toThrow(/hides and swaps/);
    expect(broken({ ...work, grids: { home: { hide: [], swap: { a: widget.tile } } } })).toThrow(/not a tile of one cell/);
    expect(broken({ ...work, hideApps: ['not a package'] })).toThrow(InvalidDataError);
    expect(broken({ ...work, iconPack: 'nova' })).toThrow(/icon pack/);
    expect(broken({ ...work, extra: true })).toThrow(/unknown key extra/);
    expect(() => parseFocus({ modes: [work, work] })).toThrow(/same id/);
  });

  it('applies no mode for null, or for an id that the layout lost', () => {
    const focus = focusOf(stored);
    expect(activeMode(focus, { ...FOCUS_OFF, mode: 'work', allowAppsUntil: null })?.name).toBe('Work');
    expect(activeMode(focus, { ...FOCUS_OFF, mode: 'gone' })).toBeNull();
    const data = parseLauncherData(stored);
    expect(withMode(data, null)).toBe(data);
  });

  it('hides and swaps tiles of one grid and swaps the dock, and keeps the stored data', () => {
    const data = parseLauncherData(stored);
    const shown = withMode(data, work);
    expect(shown.panes.home.items.map(item => item.id)).toEqual(['a', 'w']);
    // A swapped tile keeps its cell, without the gestures and the icon size of the tile that it stands for.
    expect(shown.panes.home.items[0]).toEqual({ id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'com.slack' } });
    // Only a tile of one cell swaps.
    expect(shown.panes.home.items[1]).toBe(data.panes.home.items[2]);
    expect(shown.panes.second).toEqual(data.panes.second);
    expect(shown.dock.map(each => each.id)).toEqual(['d1']);
    expect(data.panes.home.items.map(item => item.id)).toEqual(['a', 'b', 'w']);
    expect(modeColors(data, work)).toBe('wallpaper');
    expect(modeColors(data, null)).toBe('fixed');
  });

  it('names the stored keys that a mode shows in another way', () => {
    expect([...changedKeys(work)].sort()).toEqual(['dock', 'pane:home']);
    expect([...changedKeys({ ...work, grids: { home: { hide: [], swap: {} } }, dock: undefined })]).toEqual([]);
    expect(changedKeys(null).size).toBe(0);
  });

  it('hides the apps of the mode until the person shows them for a while', () => {
    const apps = [entry('com.instagram'), entry('com.mail')];
    const hidden = hiddenByMode(work, { ...FOCUS_OFF, mode: 'work', allowAppsUntil: null }, 1000);
    expect(withoutHidden(apps, hidden).map(each => each.packageName)).toEqual(['com.mail']);
    expect(hiddenByMode(work, { ...FOCUS_OFF, mode: 'work', allowAppsUntil: 2000 }, 1000).size).toBe(0);
    expect(hiddenByMode(work, { ...FOCUS_OFF, mode: 'work', allowAppsUntil: 1000 }, 1000).size).toBe(1);
    expect(withoutHidden(apps, new Set())).toBe(apps);
  });

  it('makes a new mode with a free id from its name', () => {
    expect(newMode('Deep Work!', ['deep-work'])).toMatchObject({ id: 'deep-work-2', name: 'Deep Work!' });
    expect(newMode('שבת', []).id).toBe('mode');
    expect(isModeId(newMode('A'.repeat(80), []).id)).toBe(true);
  });
});
