import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, movePane, newSitePane, reachablePanes, validateConfig, type Config } from '../src/config';

/** Home at 0, 0, a grid at 1, 0, a site at -1, 0 and an off-map site. */
function layout(): Config {
  const site = newSitePane('https://example.com/', { x: -1, y: 0 }, 'site');
  const off = newSitePane('https://example.org/', null, 'off');
  if (site === null || off === null) {
    throw new Error('the example sites are https');
  }
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home'), launcherPane('grid', { x: 1, y: 0 }, 'second'), site, off],
    settings: DEFAULT_SETTINGS,
    appData: {},
  };
}

const at = (config: Config | null, id: string) => {
  if (config === null) {
    throw new Error('the move did nothing');
  }
  return config.panes.find(pane => pane.id === id)?.at;
};

describe('movePane (README R84)', () => {
  it('moves a pane to an empty cell, at any distance', () => {
    const moved = movePane(layout(), 'site', { x: 3, y: -2 });
    expect(at(moved, 'site')).toEqual({ x: 3, y: -2 });
    expect(() => validateConfig(moved)).not.toThrow();
  });

  it('swaps two panes, also Home, so 0, 0 always has a pane', () => {
    expect(at(movePane(layout(), 'site', { x: 1, y: 0 }), 'second')).toEqual({ x: -1, y: 0 });
    const onHome = movePane(layout(), 'second', { x: 0, y: 0 });
    expect(at(onHome, 'second')).toEqual({ x: 0, y: 0 });
    expect(at(onHome, 'home')).toEqual({ x: 1, y: 0 });
    const fromHome = movePane(layout(), 'home', { x: -1, y: 0 });
    expect(at(fromHome, 'site')).toEqual({ x: 0, y: 0 });
    expect(() => validateConfig(fromHome)).not.toThrow();
  });

  it('never leaves 0, 0 empty: Home moves only by a swap', () => {
    expect(movePane(layout(), 'home', { x: 0, y: 1 })).toBeNull();
    expect(movePane(layout(), 'home', null)).toBeNull();
  });

  it('takes a pane off the map and back; an off-map pane dropped on a pane sends that pane off the map (R56)', () => {
    expect(at(movePane(layout(), 'site', null), 'site')).toBeNull();
    expect(at(movePane(layout(), 'off', { x: 0, y: 1 }), 'off')).toEqual({ x: 0, y: 1 });
    const swapped = movePane(layout(), 'off', { x: 1, y: 0 });
    expect(at(swapped, 'off')).toEqual({ x: 1, y: 0 });
    expect(at(swapped, 'second')).toBeNull();
    expect(at(movePane(layout(), 'off', { x: 0, y: 0 }), 'home')).toBeNull();
  });

  it('returns null when nothing moves', () => {
    expect(movePane(layout(), 'site', { x: -1, y: 0 })).toBeNull();
    expect(movePane(layout(), 'off', null)).toBeNull();
    expect(movePane(layout(), 'missing', { x: 5, y: 5 })).toBeNull();
  });

  it('allows a move that no swipe reaches; the caller warns', () => {
    const far = movePane(layout(), 'site', { x: 5, y: 5 });
    expect(far).not.toBeNull();
    expect(reachablePanes(far as Config).has('site')).toBe(false);
  });
});
