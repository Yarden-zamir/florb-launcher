import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, newSitePane, validateConfig, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { movePane, removePane } from '../web/editor/src/layout';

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

const at = (config: Config, id: string) => config.panes.find(pane => pane.id === id)?.at;

describe('editor layout changes', () => {
  it('swaps two panes, so a move onto Home keeps a pane at 0, 0', () => {
    const moved = movePane(layout(), 'second', { x: 0, y: 0 });
    expect(moved).not.toBeNull();
    expect(at(moved as Config, 'second')).toEqual({ x: 0, y: 0 });
    expect(at(moved as Config, 'home')).toEqual({ x: 1, y: 0 });
    expect(() => validateConfig(moved)).not.toThrow();
  });

  it('refuses to move Home to an empty cell', () => {
    expect(movePane(layout(), 'home', { x: 0, y: 1 })).toBeNull();
    expect(at(movePane(layout(), 'site', { x: 0, y: 1 }) as Config, 'site')).toEqual({ x: 0, y: 1 });
  });

  it('takes a pane off the map and puts it back; an off-map pane dropped on a pane sends that pane off the map (R56)', () => {
    const off = movePane(layout(), 'site', null) as Config;
    expect(at(off, 'site')).toBeNull();
    expect(() => validateConfig(off)).not.toThrow();
    const swapped = movePane(off, 'site', { x: 1, y: 0 }) as Config;
    expect(at(swapped, 'site')).toEqual({ x: 1, y: 0 });
    expect(at(swapped, 'second')).toBeNull();
    expect(movePane(layout(), 'home', null)).toBeNull();
    expect(movePane(off, 'site', null)).toBeNull();
    expect(at(movePane(off, 'site', { x: 0, y: 0 }) as Config, 'home')).toBeNull();
  });

  it('removes the tiles of a removed grid pane, and only those', () => {
    const removed = removePane(layout(), 'second');
    expect(removed.panes.map(pane => pane.id)).toEqual(['home', 'site']);
    expect(Object.keys(removed.appData[LAUNCHER_ORIGIN])).toEqual(['pane:home']);
    expect(removePane(layout(), 'site').appData).toEqual(layout().appData);
  });
});
