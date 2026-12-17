import { DEFAULT_GLOBAL_GESTURES } from '../web/launcher/src/actions';
import { appsToCheck, createGoneApps, type GoneNative, type WriteResult } from '../src/goneApps';
import type { AppsState } from '../src/store';
import { appOfTile, layoutApps, withoutApps, type DataChange } from '../web/launcher/src/goneApps';
import { focusOf } from '../web/launcher/src/focus';
import { parseLauncherData, type CanvasTile, type DockEntry, type GridItem, type IconTile, type Tile } from '../web/launcher/src/model';
import type { Json } from '../web/launcher/src/protocol';
import { RECENT_RULE } from '../web/launcher/src/rules/presets';

/** README R86: tiles of uninstalled apps leave the layout; settings stay. */

const GONE = 'com.gone';
const gone = new Set([GONE]);

/** Every tile of one cell that belongs to the app `GONE`, and the tiles of one cell that belong to no app. */
const GONE_TILES: ReadonlyArray<IconTile> = [
  { kind: 'app', packageName: GONE },
  { kind: 'shortcut', packageName: GONE, shortcutId: 's1', label: 'Compose' },
];
const OTHER_TILES: ReadonlyArray<IconTile> = [
  { kind: 'app', packageName: 'com.stays' },
  { kind: 'shortcut', packageName: 'com.stays', shortcutId: 's1', label: 'New' },
  { kind: 'contact', lookupKey: 'k1', label: 'Ana' },
  { kind: 'link', url: 'https://example.com/', label: 'Example' },
];
/** Tiles of more than one cell, and a folder whose apps come from a rule: never removed. */
const LARGE_TILES: ReadonlyArray<Tile> = [
  { kind: 'dynamic', name: 'Recent', overflow: 'preview', rule: { ...RECENT_RULE, pinned: [GONE], exclude: ['com.x'] } },
  { kind: 'widget', widget: { html: '<b>x</b>', hosts: [] } },
  { kind: 'portal', paneId: 'drawer' },
  { kind: 'glance', lines: 1, units: 'celsius', weatherApp: GONE },
];

const item = (id: string, tile: Tile, col = 0, row = 0, w = 1, h = 1): GridItem => ({ id, col, row, w, h, tile });
const entry = (id: string, tile: IconTile): DockEntry => ({ id, tile });
const folder = (id: string, tiles: DockEntry[], col = 0, row = 0, w = 1, h = 1): GridItem => item(id, { kind: 'folder', name: 'F', tiles, overflow: 'preview' }, col, row, w, h);
const pane = (items: GridItem[]): Json => ({ items }) as unknown as Json;
const canvasItem = (id: string, tile: CanvasTile) => ({ id, x: 10, y: 20, w: 60, h: 60, tile });

/** The items of `pane:home` after the change. */
function homeAfter(change: DataChange | null): GridItem[] {
  return parseLauncherData({ 'pane:home': change?.after['pane:home'] ?? null } as Record<string, Json>).panes.home.items as GridItem[];
}

describe('the tiles of an app that is gone', () => {
  it.each(GONE_TILES.map(tile => [tile.kind, tile] as const))('leaves the grid, the dock, a canvas and their folders: %s', (_, tile) => {
    const keep = entry('keep', OTHER_TILES[0]);
    const data: Record<string, Json> = {
      'pane:home': pane([item('g1', tile, 0, 0), item('stay', OTHER_TILES[2], 1, 0), folder('f3', [entry('x1', tile), keep, entry('k2', OTHER_TILES[3])], 2, 0)]),
      dock: [entry('d1', tile), entry('d2', OTHER_TILES[1])] as unknown as Json,
      'canvas:c': { snap: true, items: [canvasItem('c1', tile), canvasItem('c2', OTHER_TILES[3]), canvasItem('cf', { kind: 'folder', name: 'F', overflow: 'preview', tiles: [entry('cx', tile), keep] })] } as unknown as Json,
    };
    const change = withoutApps(data, gone);
    expect(Object.keys(change?.after ?? {}).sort()).toEqual(['canvas:c', 'dock', 'pane:home']);
    expect(change?.before).toEqual({ 'pane:home': data['pane:home'], dock: data.dock, 'canvas:c': data['canvas:c'] });
    const home = homeAfter(change);
    expect(home.map(other => other.id)).toEqual(['stay', 'f3']);
    expect(home[1].tile.kind === 'folder' && home[1].tile.tiles.map(other => other.id)).toEqual(['keep', 'k2']);
    expect(change?.after.dock).toEqual([entry('d2', OTHER_TILES[1])]);
    const canvas = parseLauncherData(change?.after as Record<string, Json>).canvases.c;
    expect(canvas.items.map(other => other.id)).toEqual(['c2', 'cf']);
    // A canvas folder keeps its other tiles, as "Remove from folder" on a canvas does.
    expect(canvas.items[1].tile.kind === 'folder' && canvas.items[1].tile.tiles.map(other => other.id)).toEqual(['keep']);
    expect(layoutApps({ ...data, ...change?.after })).not.toContain(GONE);
  });

  it('turns a grid folder with one tile left into that tile at its place, and drops a folder with none left (R24)', () => {
    const data: Record<string, Json> = {
      'pane:home': pane([
        folder('two', [entry('a', GONE_TILES[0]), entry('b', OTHER_TILES[2])], 1, 1, 2, 2),
        folder('none', [entry('c', GONE_TILES[0]), entry('d', GONE_TILES[1])], 3, 0),
        folder('left', [entry('e', GONE_TILES[1]), entry('f', GONE_TILES[0]), entry('g', OTHER_TILES[0])], 4, 0),
      ]),
    };
    expect(homeAfter(withoutApps(data, gone))).toEqual([item('b', OTHER_TILES[2], 1, 1), item('g', OTHER_TILES[0], 4, 0)]);
  });

  it('leaves the dock and the swaps of a focus mode: the layout tile shows again in place of a swap', () => {
    const focus = {
      modes: [
        {
          id: 'work',
          name: 'Work',
          panes: {},
          grids: { home: { hide: ['h'], swap: { s1: GONE_TILES[0], s2: OTHER_TILES[0] } } },
          dock: [entry('m1', GONE_TILES[1]), entry('m2', OTHER_TILES[0])],
          hideApps: [GONE],
        },
      ],
      automations: [],
    } as unknown as Json;
    const change = withoutApps({ focus }, gone);
    const [mode] = focusOf(change?.after as Record<string, Json>).modes;
    expect(mode.grids.home).toEqual({ hide: ['h'], swap: { s2: OTHER_TILES[0] } });
    expect(mode.dock).toEqual([entry('m2', OTHER_TILES[0])]);
    // The apps that a mode hides are a setting.
    expect(mode.hideApps).toEqual([GONE]);
  });

  it('leaves the reflow base, so a change of columns never brings it back', () => {
    const reflow = {
      columns: 4,
      rows: 6,
      panes: { home: [item('r1', GONE_TILES[0]), folder('rf', [entry('r2', GONE_TILES[1]), entry('r3', OTHER_TILES[0])], 1, 0)] },
      dock: [entry('r4', GONE_TILES[0]), entry('r5', OTHER_TILES[1])],
    } as unknown as Json;
    const base = parseLauncherData(withoutApps({ reflow }, gone)?.after as Record<string, Json>).reflow;
    expect(base?.panes.home).toEqual([item('r3', OTHER_TILES[0], 1, 0)]);
    expect(base?.dock).toEqual([entry('r5', OTHER_TILES[1])]);
  });

  it('keeps tiles of more than one cell, dynamic folders with their pins, and every per-app setting', () => {
    const data: Record<string, Json> = {
      'pane:home': pane(LARGE_TILES.map((tile, index) => item(`l${index}`, tile, 0, index * 2, 2, 2))),
      'canvas:c': { snap: true, items: [canvasItem('t', { kind: 'text', text: 'Hi', size: 14, bold: false, align: 'start' })] } as unknown as Json,
      tags: { [GONE]: ['work'] },
      known: [GONE],
      gestures: { ...DEFAULT_GLOBAL_GESTURES, swipeUp: { kind: 'app', packageName: GONE } } as unknown as Json,
      searchSettings: { handlers: { blocked: { call: [GONE] } } } as unknown as Json,
    };
    // The data reads, so nothing stays only because a key is broken.
    expect(parseLauncherData(data).panes.home.items).toHaveLength(LARGE_TILES.length);
    expect(withoutApps(data, gone)).toBeNull();
  });

  it('changes nothing for apps that are not gone, and never touches a key that does not read', () => {
    const data: Record<string, Json> = {
      'pane:home': pane([item('a', OTHER_TILES[0])]),
      'pane:broken': { items: [{ id: 'x', tile: { kind: 'app', packageName: GONE } }] } as unknown as Json,
    };
    expect(withoutApps(data, gone)).toBeNull();
    expect(withoutApps(data, new Set())).toBeNull();
  });

  it('names the apps of app and shortcut tiles only', () => {
    expect(GONE_TILES.map(appOfTile)).toEqual([GONE, GONE]);
    expect(OTHER_TILES.map(appOfTile)).toEqual(['com.stays', 'com.stays', null, null]);
  });
});

const ready = (...names: string[]): AppsState => ({ kind: 'ready', apps: names.map(packageName => ({ packageName, label: packageName, icon: '' })) });
const homeWith = (...names: string[]): Record<string, Json> => ({ 'pane:home': pane(names.map((name, index) => item(`i${index}`, { kind: 'app', packageName: name }, index, 0))) });

describe('when an app counts as gone', () => {
  it('asks only about apps of tiles that a loaded list with apps does not have', () => {
    const data = homeWith('com.a', GONE, 'com.disabled');
    expect(appsToCheck(ready('com.a'), data, new Set(['com.disabled']))).toEqual([GONE]);
    // An updated app is in the list again.
    expect(appsToCheck(ready('com.a', GONE, 'com.disabled'), data, new Set())).toEqual([]);
    // A list that loads, that failed, or that is empty counts for nothing.
    expect(appsToCheck({ kind: 'loading' }, data, new Set())).toEqual([]);
    expect(appsToCheck({ kind: 'error', message: 'x' }, data, new Set())).toEqual([]);
    expect(appsToCheck(ready(), data, new Set())).toEqual([]);
  });

  it('removes nothing for an app that a focus mode hides: the phone list still has it', () => {
    const data = { ...homeWith(GONE), focus: { modes: [{ id: 'w', name: 'W', panes: {}, grids: {}, hideApps: [GONE] }], automations: [] } as unknown as Json };
    expect(appsToCheck(ready(GONE), data, new Set())).toEqual([]);
  });
});

/** A phone with stored launcher data and the packages that Android knows. */
function fakePhone(data: Record<string, Json>, installed: ReadonlyArray<string>) {
  const calls = { missing: [] as string[][], writes: [] as DataChange[] };
  let stored = data;
  /** Writes of pages that land between the read and the write of the change. */
  const pageWrites: Array<Record<string, Json>> = [];
  const native: GoneNative = {
    missing: async names => {
      calls.missing.push([...names]);
      return names.filter(name => !installed.includes(name));
    },
    read: () => stored,
    write: async (change): Promise<WriteResult> => {
      calls.writes.push(change);
      const page = pageWrites.shift();
      if (page !== undefined) {
        stored = { ...stored, ...page };
      }
      if (Object.entries(change.before).some(([key, value]) => JSON.stringify(stored[key]) !== JSON.stringify(value))) {
        return 'changed';
      }
      stored = { ...stored, ...change.after };
      return 'stored';
    },
  };
  return { native, calls, pageWrites, stored: () => stored };
}

describe('the check on the phone', () => {
  it('removes the tiles of an app that Android does not know, in one write', async () => {
    const phone = fakePhone(homeWith('com.a', GONE), ['com.a']);
    await createGoneApps(phone.native)(ready('com.a'));
    expect(phone.calls.missing).toEqual([[GONE]]);
    expect(phone.calls.writes).toHaveLength(1);
    expect(layoutApps(phone.stored())).toEqual(new Set(['com.a']));
  });

  it('removes nothing for an app that Android still has: an update, or a disabled app, and asks once per list', async () => {
    const phone = fakePhone(homeWith('com.a', 'com.disabled'), ['com.a', 'com.disabled']);
    const check = createGoneApps(phone.native);
    const list = ready('com.a');
    await check(list);
    await check(list);
    expect(phone.calls.missing).toEqual([['com.disabled']]);
    expect(phone.calls.writes).toEqual([]);
  });

  it('never asks Android while the list loads, failed or is empty', async () => {
    const phone = fakePhone(homeWith(GONE), []);
    const check = createGoneApps(phone.native);
    await check({ kind: 'loading' });
    await check({ kind: 'error', message: 'x' });
    await check(ready());
    expect(phone.calls.missing).toEqual([]);
    expect(phone.stored()).toEqual(homeWith(GONE));
  });

  it('keeps a page write that comes between the read and the write, and removes the tile from the new data', async () => {
    const phone = fakePhone(homeWith('com.a', GONE), ['com.a']);
    // The grid page moves com.a to another cell at the same moment.
    const moved = pane([item('i0', { kind: 'app', packageName: 'com.a' }, 3, 3), item('i1', GONE_TILES[0], 1, 0)]);
    phone.pageWrites.push({ 'pane:home': moved });
    await createGoneApps(phone.native)(ready('com.a'));
    expect(phone.calls.writes).toHaveLength(2);
    expect(phone.stored()['pane:home']).toEqual(pane([item('i0', { kind: 'app', packageName: 'com.a' }, 3, 3)]));
  });
});
