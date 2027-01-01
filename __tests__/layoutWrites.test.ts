import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { changeLayout, LayoutRefusedError, readState, WRITE_TRIES, writeIfSame, type NativeLayout } from '../src/layoutWrites';

/** README R88: JavaScript writes the layout from the generation that it read, and changes a newer one again. */

function layout(tile: string, label = 'Home'): Config {
  return {
    version: CONFIG_VERSION,
    panes: [{ ...launcherPane('grid', { x: 0, y: 0 }, 'home'), label }],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [{ id: tile, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: tile } }] } } },
  };
}

/** The native owner in memory: a write from another generation answers `changed`, like LayoutStore.kt. */
function phone(initial: Config | null) {
  let json = initial === null ? '' : JSON.stringify(initial);
  let generation = 1;
  const state = {
    writes: 0,
    refuse: null as string | null,
    /** Why the last write replaced the layout. */
    replaced: '',
    /** Runs on the UI thread before JavaScript's write gets there, for example a page that moves a tile. */
    beforeWrite: () => {},
  };
  const native: NativeLayout = {
    readConfig: () => ({ generation, json }),
    async setConfig(text, base, replaces) {
      state.beforeWrite();
      if (base !== generation) {
        return JSON.stringify({ outcome: 'changed', generation });
      }
      if (state.refuse !== null) {
        return JSON.stringify({ outcome: 'refused', message: state.refuse });
      }
      json = text;
      generation += 1;
      state.writes += 1;
      state.replaced = replaces;
      return JSON.stringify({ outcome: 'stored', generation });
    },
  };
  const pageWrite = (config: Config) => {
    json = JSON.stringify(config);
    generation += 1;
  };
  return { native, state, pageWrite, stored: () => (json === '' ? null : (JSON.parse(json) as Config)), generation: () => generation };
}

function tileOf(config: Config | null): unknown {
  return (config?.appData[LAUNCHER_ORIGIN]?.['pane:home'] as { items: { id: string }[] } | undefined)?.items[0]?.id;
}

describe('layout writes', () => {
  it('keeps a page write that comes between the read and the write, and makes the change on top of it', async () => {
    const p = phone(layout('a'));
    let once = true;
    p.state.beforeWrite = () => {
      if (once) {
        once = false;
        p.pageWrite(layout('moved'));
      }
    };
    const seen: unknown[] = [];
    const stored = await changeLayout(p.native, state => {
      seen.push(state.kind === 'ready' ? tileOf(state.config) : null);
      return state.kind === 'ready' ? { ...state.config, panes: [{ ...state.config.panes[0], label: 'Renamed' }] } : null;
    });
    // The change ran again on the layout with the page's write: both changes are stored.
    expect(seen).toEqual(['a', 'moved']);
    expect(tileOf(p.stored())).toBe('moved');
    expect(p.stored()?.panes[0].label).toBe('Renamed');
    expect(stored).toEqual({ config: p.stored(), generation: p.generation() });
  });

  it('answers changed for a write from an older generation, and stores nothing', async () => {
    const p = phone(layout('a'));
    const base = readState(p.native).generation;
    p.pageWrite(layout('moved'));
    expect(await writeIfSame(p.native, layout('server'), base)).toEqual({ kind: 'changed', generation: base + 1 });
    expect(tileOf(p.stored())).toBe('moved');
  });

  it('throws when the native side refuses the layout, so nothing counts as stored', async () => {
    const p = phone(layout('a'));
    p.state.refuse = 'The configuration has no Home pane at 0, 0';
    await expect(changeLayout(p.native, () => layout('b'))).rejects.toThrow(LayoutRefusedError);
    await expect(writeIfSame(p.native, layout('b'), p.generation())).rejects.toThrow('no Home pane');
    expect(tileOf(p.stored())).toBe('a');
  });

  it('tells the native side when a write replaces the layout, so it copies the old one (README R92)', async () => {
    const p = phone(layout('a'));
    await changeLayout(p.native, () => layout('edited'));
    expect(p.state.replaced).toBe('');
    await changeLayout(p.native, () => layout('restored'), 'restore');
    expect(p.state.replaced).toBe('restore');
    await writeIfSame(p.native, layout('server'), p.generation(), 'server');
    expect(p.state.replaced).toBe('server');
  });

  it('checks the layout before the call', async () => {
    const p = phone(layout('a'));
    await expect(changeLayout(p.native, () => ({ ...layout('b'), panes: [] }))).rejects.toThrow();
    expect(p.state.writes).toBe(0);
  });

  it('gives up after a few tries when the layout keeps changing', async () => {
    const p = phone(layout('a'));
    p.state.beforeWrite = () => p.pageWrite(layout('moved'));
    let runs = 0;
    await expect(
      changeLayout(p.native, () => {
        runs += 1;
        return layout('b');
      }),
    ).rejects.toThrow('kept changing');
    expect(runs).toBe(WRITE_TRIES);
    expect(tileOf(p.stored())).toBe('moved');
  });

  it('writes nothing when the change has nothing to store, and writes a first layout only while none is stored', async () => {
    const p = phone(null);
    expect(readState(p.native)).toEqual({ kind: 'missing', generation: 1 });
    const seed = (state: { kind: string }) => (state.kind === 'missing' ? layout('seed') : null);
    let once = true;
    p.state.beforeWrite = () => {
      if (once) {
        once = false;
        // A restore or the sync stores a layout first.
        p.pageWrite(layout('restored'));
      }
    };
    expect(await changeLayout(p.native, seed)).toBeNull();
    expect(tileOf(p.stored())).toBe('restored');
    expect(p.state.writes).toBe(0);
  });

  it('reads a layout that the phone cannot read as broken, with its generation', () => {
    const p = phone(null);
    p.pageWrite({ version: 1 } as unknown as Config);
    expect(readState(p.native)).toMatchObject({ kind: 'broken', generation: 2 });
  });
});
