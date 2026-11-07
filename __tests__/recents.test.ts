import { applyDrop } from '../web/launcher/src/drop';
import { addRecents, packagesOn, recentApps, resizeItem } from '../web/launcher/src/grid';
import { gridTarget } from '../web/launcher/src/grid/target';
import { metrics } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID, parseGridPane, type GridItem } from '../web/launcher/src/model';
import type { AppEntry } from '../web/launcher/src/protocol';

const size = { columns: 4, rows: 4 };
const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: id } });
const recents = (col: number, row: number, w: number, h: number): GridItem => ({ id: 'r', col, row, w, h, tile: { kind: 'recents', name: 'Recent' } });
const entry = (packageName: string, hidden = false): AppEntry => ({ packageName, label: packageName, icon: '', ownIcon: '', hidden });

describe('recent apps tile', () => {
  it('is stored as a tile of any size with a name, and places no apps on the grid', () => {
    const stored = parseGridPane(JSON.parse(JSON.stringify({ items: [recents(0, 1, 4, 1)] })));
    expect(stored.items[0].tile).toEqual({ kind: 'recents', name: 'Recent' });
    expect(packagesOn(stored.items).size).toBe(0);
    expect(() => parseGridPane({ items: [{ ...recents(0, 0, 1, 1), tile: { kind: 'recents' } }] })).toThrow('name');
    expect(() => parseGridPane({ items: [{ ...recents(0, 0, 1, 1), tile: { kind: 'recents', name: '' } }] })).toThrow('name');
  });

  it('adds a full row at the first free row, a shorter one when no row is free, and none on a full grid', () => {
    const added = addRecents([app('a', 0, 0)], size);
    expect(added?.at(-1)).toMatchObject({ col: 0, row: 1, w: 4, h: 1, tile: { kind: 'recents', name: 'Recent' } });
    const crowded = [0, 1, 2, 3].map(row => app(`a${row}`, 0, row));
    expect(addRecents(crowded, size)?.at(-1)).toMatchObject({ col: 1, w: 3 });
    const full = [0, 1, 2, 3].flatMap(row => [0, 1, 2, 3].map(col => app(`${col}-${row}`, col, row)));
    expect(addRecents(full, size)).toBeNull();
  });

  it('resizes like a folder', () => {
    expect(resizeItem([recents(0, 0, 4, 1)], 'r', 4, 2, size)?.[0]).toMatchObject({ w: 4, h: 2 });
    expect(resizeItem([recents(0, 0, 4, 1)], 'r', 5, 1, size)).toBeNull();
  });

  it('takes no app: a drop on it moves it out of the way instead of merging', () => {
    const layout = { items: [recents(0, 0, 4, 1)], dock: [] };
    const x = { from: 'list', entry: { id: 'x', tile: { kind: 'app', packageName: 'x' } } } as const;
    expect(applyDrop(layout, x, { kind: 'merge', itemId: 'r' }, size, 4)).toBeNull();
    const m = metrics({ ...DEFAULT_GRID, ...size }, 400, 800, { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 });
    const centre = { x: m.padX + m.cellW / 2, y: m.top + m.cellH / 2 - 10 };
    expect(gridTarget(m, layout, { ...DEFAULT_GRID, ...size }, x, { x: 0, y: 0 }, centre)).toEqual({ kind: 'cell', col: 0, row: 0 });
  });

  it('shows installed apps that are not hidden, newest first, at most the places of the tile', () => {
    const apps = new Map([entry('a'), entry('b', true), entry('c'), entry('d')].map(e => [e.packageName, e]));
    const list = recentApps({ access: true, apps: ['c', 'gone', 'b', 'a', 'd'] }, apps, 2);
    expect(list.map(e => e.packageName)).toEqual(['c', 'a']);
  });
});
