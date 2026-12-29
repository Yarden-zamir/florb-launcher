import { applyDrop } from '../web/launcher/src/drop';
import { parseFocus, toFocusJson } from '../web/launcher/src/focus';
import { withoutApps } from '../web/launcher/src/goneApps';
import { DEFAULT_GRID, parseLauncherData, toJson, type GridItem } from '../web/launcher/src/model';
import type { Json } from '../web/launcher/src/protocol';
import { gridSettingsEntries } from '../web/launcher/src/reflow';
import { parseSearchSettings, toStored } from '../web/launcher/src/search/settings';

/** What a newer Florb could write: a new field on every level, and tiles of a new kind. */
const NEW_TILE = { kind: 'clock', face: 'round', hands: { hour: '#ffffff' } };
const app = (packageName: string) => ({ kind: 'app', packageName, newer: 1 });
const GRID = { ...DEFAULT_GRID, folderStyle: { corner: 'circle', newer: 'style' }, newer: 'grid' };
const PANE = {
  newer: 'pane',
  items: [
    { id: 'a', col: 0, row: 0, w: 1, h: 1, tile: app('a.a'), gestures: { tap: { kind: 'search', newer: 'action' } }, newer: 'item' },
    { id: 'c', col: 2, row: 2, w: 2, h: 2, tile: NEW_TILE, newer: 'item' },
    { id: 'f', col: 1, row: 0, w: 1, h: 1, tile: { kind: 'folder', name: 'F', overflow: 'preview', newer: 'folder', style: { newer: true }, tiles: [{ id: 'f1', tile: app('b.b'), newer: 'entry' }, { id: 'f2', tile: NEW_TILE }] } },
    { id: 'd', col: 0, row: 3, w: 1, h: 1, tile: { kind: 'dynamic', name: 'D', overflow: 'preview', rule: { match: 'all', conditions: [{ kind: 'used', days: 3, newer: 1 }], exclude: [], pinned: [], hidden: false, sort: { by: 'recent', newer: 1 }, limit: 20, newer: 'rule' } } },
  ],
};
const DATA = {
  grid: GRID,
  drawer: { columns: 5, newer: 'drawer' },
  dock: [{ id: 'k', tile: app('c.c'), newer: 'dock' }, { id: 'l', tile: NEW_TILE }],
  'pane:home': PANE,
  'canvas:c': { snap: true, newer: 'canvas', items: [{ id: 't', x: 0, y: 0, w: 80, h: 80, tile: NEW_TILE, newer: 'canvas item' }] },
} as unknown as Record<string, Json>;

const data = parseLauncherData(DATA);
const items = data.panes.home.items;
const written = (value: Json) => JSON.parse(JSON.stringify(value));

describe('fields and tiles of a newer version', () => {
  it('come back unchanged from a read and a write', () => {
    expect(written(toJson(data.grid))).toEqual(GRID);
    expect(written(toJson(data.panes.home))).toEqual(PANE);
    expect(written(toJson(data.dock))).toEqual(DATA.dock);
    expect(written(toJson(data.drawer))).toEqual(DATA.drawer);
    expect(written(toJson(data.canvases.c))).toEqual(DATA['canvas:c']);
    const focus = { newer: 1, automations: [], modes: [{ id: 'm', name: 'M', panes: {}, grids: { home: { hide: [], swap: { a: NEW_TILE }, newer: 1 } }, hideApps: [], newer: 'mode' }] };
    expect(written(toFocusJson(parseFocus(focus)))).toEqual(focus);
    expect(toStored(parseSearchSettings({ off: ['web'], newer: { a: 1 } }))).toEqual({ off: ['web'], newer: { a: 1 } });
  });

  it('stay when a tile moves into a folder, and when the grid gets fewer columns and back', () => {
    const size = { columns: 5, rows: 7 };
    const moved = applyDrop({ items, dock: data.dock }, { from: 'grid', item: items[0] }, { kind: 'merge', itemId: 'f' }, size, 5);
    const folder = written(toJson({ items: moved?.items ?? [] })).items.find((item: GridItem) => item.id === 'f');
    expect(folder.tile.tiles.at(-1)).toEqual({ id: 'a', tile: app('a.a'), gestures: PANE.items[0].gestures, newer: 'item' });
    const fewer = gridSettingsEntries(data, { ...data.grid, columns: 4 }, 'home');
    expect(written(fewer['pane:home'])).toEqual(PANE);
    const back = gridSettingsEntries(parseLauncherData({ ...DATA, ...written(fewer as unknown as Json) }), data.grid, 'home');
    expect(written(back['pane:home'])).toEqual(PANE);
    expect(written(back.dock)).toEqual(DATA.dock);
  });

  it('stay when the tiles of an uninstalled app go', () => {
    const after = written(withoutApps(DATA, new Set(['a.a']))?.after['pane:home'] ?? null);
    expect(after).toEqual({ ...PANE, items: PANE.items.slice(1) });
  });

  it('a tile of an unknown kind goes nowhere that may not take it', () => {
    const size = { columns: 5, rows: 7 };
    const layout = { items, dock: data.dock };
    const source = { from: 'grid', item: items[1] } as const;
    expect(applyDrop(layout, source, { kind: 'merge', itemId: 'f' }, size, 5)).toBeNull();
    expect(applyDrop(layout, source, { kind: 'dock', index: 0 }, size, 5)).toBeNull();
    expect(applyDrop(layout, { from: 'grid', item: items[0] }, { kind: 'merge', itemId: 'c' }, size, 5)).toBeNull();
    expect(applyDrop(layout, source, { kind: 'cell', col: 3, row: 4 }, size, 5)?.items.find(item => item.id === 'c')).toMatchObject({ col: 3, row: 4, w: 2, h: 2 });
  });

  it('a known field that is broken still refuses the data', () => {
    expect(() => parseLauncherData({ grid: { ...GRID, iconShape: 'star' } as unknown as Json })).toThrow('iconShape');
  });
});
