import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, newSitePane, validateConfig, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { moveInList } from '../web/launcher/src/grid';
import { launcherData, readSearchSettings, removePane, setGridPane, withSearchSettings } from '../web/editor/src/layout';
import { DEFAULT_SEARCH_SETTINGS, SEARCH_SETTINGS_KEY, toStored, withBlocked, withDefault } from '../web/launcher/src/search/settings';

function layout(): Config {
  const site = newSitePane('https://example.com/', { x: -1, y: 0 }, 'site');
  if (site === null) {
    throw new Error('example.com is https');
  }
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home'), launcherPane('grid', { x: 1, y: 0 }, 'second'), site],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [] }, 'pane:second': { items: [] } } },
  };
}

describe('editor layout changes', () => {
  it('new tiles of a grid pane keep the fields of the pane that this version does not know', () => {
    const base = layout();
    const config: Config = { ...base, appData: { [LAUNCHER_ORIGIN]: { ...base.appData[LAUNCHER_ORIGIN], 'pane:home': { items: [], background: { newer: true } } } } };
    const item = { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app' as const, packageName: 'com.a' } };
    const next = setGridPane(config, 'home', [item]);
    expect(next.appData[LAUNCHER_ORIGIN]['pane:home']).toEqual({ items: [item], background: { newer: true } });
    expect(launcherData(next).kind).toBe('ok');
    expect(setGridPane(base, 'new', [item]).appData[LAUNCHER_ORIGIN]['pane:new']).toEqual({ items: [item] });
  });

  it('removes the tiles of a removed grid pane, and only those', () => {
    const removed = removePane(layout(), 'second');
    expect(removed.panes.map(pane => pane.id)).toEqual(['home', 'site']);
    expect(Object.keys(removed.appData[LAUNCHER_ORIGIN])).toEqual(['pane:home']);
    expect(removePane(layout(), 'site').appData).toEqual(layout().appData);
  });
});

describe('editor search settings (R76)', () => {
  it('stores only what differs from the defaults, and the phone reads it back the same', () => {
    const settings = withBlocked(withDefault({ ...DEFAULT_SEARCH_SETTINGS, engine: { kind: 'kagi' }, order: moveInList(DEFAULT_SEARCH_SETTINGS.order, 2, 1) }, 'call', 'com.example.dialer'), 'message', 'com.example.sms');
    const config = withSearchSettings(layout(), settings);
    expect(config.appData[LAUNCHER_ORIGIN][SEARCH_SETTINGS_KEY]).toEqual({
      off: [],
      order: ['typed', 'apps', 'math', 'settings', 'shortcuts', 'web'],
      engine: { kind: 'kagi' },
      handlers: { defaults: { call: 'com.example.dialer' }, blocked: { call: [], message: ['com.example.sms'] } },
    });
    const read = readSearchSettings(config);
    expect(read.kind === 'ok' && toStored(read.settings)).toEqual(toStored(settings));
    expect(() => validateConfig(config)).not.toThrow();
  });

  it('says what is wrong with settings that the phone cannot read', () => {
    const base = layout();
    const broken: Config = { ...base, appData: { [LAUNCHER_ORIGIN]: { ...base.appData[LAUNCHER_ORIGIN], [SEARCH_SETTINGS_KEY]: { off: 'nope' } } } };
    const read = readSearchSettings(broken);
    expect(read.kind).toBe('broken');
    expect(readSearchSettings(withSearchSettings(broken, DEFAULT_SEARCH_SETTINGS))).toEqual({ kind: 'ok', settings: { ...DEFAULT_SEARCH_SETTINGS, stored: { off: [] } } });
  });

  it('throws instead of writing settings that the phone would refuse', () => {
    expect(() => withSearchSettings(layout(), { ...DEFAULT_SEARCH_SETTINGS, engine: { kind: 'custom', template: 'http://no-https/%s' } })).toThrow(TypeError);
  });
});
