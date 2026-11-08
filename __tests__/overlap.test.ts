import { applyDrop } from '../web/launcher/src/drop';
import { drawOrder, layered, makeRoom, pinnedIds, resizeItem } from '../web/launcher/src/grid';
import { DEFAULT_GRID, parseGridSettings, type GridItem } from '../web/launcher/src/model';
import { reflowItems } from '../web/launcher/src/reflow';
import { EXAMPLE_WIDGET } from '../web/launcher/src/widget';

const size = { columns: 5, rows: 7 };
const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: `x.${id}` } });
const widget = (id: string, col: number, row: number, w: number, h: number): GridItem => ({ id, col, row, w, h, tile: { kind: 'widget', widget: EXAMPLE_WIDGET } });
const portal = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 2, h: 2, tile: { kind: 'portal', paneId: 'p' } });
const at = (items: ReadonlyArray<GridItem> | undefined, id: string) => items?.find(item => item.id === id);

describe('Allow overlap (R77)', () => {
  it('is off by default and stored as a grid setting', () => {
    expect(DEFAULT_GRID.allowOverlap).toBe(false);
    expect(parseGridSettings({ ...DEFAULT_GRID, allowOverlap: undefined }).allowOverlap).toBe(false);
    expect(parseGridSettings({ ...DEFAULT_GRID, allowOverlap: true }).allowOverlap).toBe(true);
    expect(() => parseGridSettings({ ...DEFAULT_GRID, allowOverlap: 'yes' })).toThrow('allowOverlap');
  });

  it('drops an app on a widget on top with overlap on, and pushes the widget away with it off', () => {
    const layout = { items: [app('a', 0, 0), widget('w', 1, 1, 2, 2)], dock: [] };
    const source = { from: 'grid' as const, item: layout.items[0] };
    const on = applyDrop(layout, source, { kind: 'cell', col: 2, row: 2 }, size, 5, true);
    expect(at(on?.items, 'a')).toMatchObject({ col: 2, row: 2 });
    expect(at(on?.items, 'w')).toMatchObject({ col: 1, row: 1 });
    expect(on?.items.at(-1)?.id).toBe('a');
    const off = applyDrop(layout, source, { kind: 'cell', col: 2, row: 2 }, size, 5, false);
    expect(at(off?.items, 'w')).not.toMatchObject({ col: 1, row: 1 });
  });

  it('drops a widget on apps on top, but never an app on an app', () => {
    const layout = { items: [app('a', 0, 0), app('b', 1, 0), widget('w', 0, 3, 2, 2)], dock: [] };
    const moved = applyDrop(layout, { from: 'grid', item: layout.items[2] }, { kind: 'cell', col: 0, row: 0 }, size, 5, true);
    expect(at(moved?.items, 'w')).toMatchObject({ col: 0, row: 0 });
    expect(at(moved?.items, 'a')).toMatchObject({ col: 0, row: 0 });
    const onApp = applyDrop(layout, { from: 'grid', item: layout.items[0] }, { kind: 'cell', col: 1, row: 0 }, size, 5, true);
    expect(at(onApp?.items, 'b')).not.toMatchObject({ col: 1, row: 0 });
  });

  it('never pushes a pinned tile: a drop that would move it is refused', () => {
    const items = [widget('w', 0, 0, 2, 2), app('a', 1, 1), app('b', 4, 6)];
    expect([...pinnedIds(items)].sort()).toEqual(['a', 'w']);
    expect(makeRoom(items, { col: 1, row: 1, w: 1, h: 1 }, size, 'b')).toBeNull();
    expect(makeRoom(items, { col: 1, row: 1, w: 1, h: 1 }, size, 'b', { kind: 'widget', widget: EXAMPLE_WIDGET })).not.toBeNull();
  });

  it('keeps overlapping tiles at their place when the grid size changes', () => {
    const items = [widget('w', 0, 0, 3, 2), app('a', 1, 1), app('c', 4, 6), app('d', 0, 2)];
    const next = reflowItems(items, { columns: 4, rows: 6 });
    expect(at(next, 'w')).toMatchObject({ col: 0, row: 0, w: 3, h: 2 });
    expect(at(next, 'a')).toMatchObject({ col: 1, row: 1 });
    expect(at(next, 'd')).toMatchObject({ col: 0, row: 2 });
  });

  it('resizes a widget over apps only with overlap on', () => {
    const items = [widget('w', 0, 0, 1, 1), app('a', 1, 0)];
    expect(resizeItem(items, 'w', 2, 1, size)).toBeNull();
    expect(at(resizeItem(items, 'w', 2, 1, size, true) ?? undefined, 'w')).toMatchObject({ w: 2 });
  });

  it('orders layers, and draws portals under the other tiles', () => {
    const items = [app('a', 0, 0), widget('w', 0, 0, 2, 2), portal('p', 0, 0)];
    expect(layered(items, 'a', 'front').map(item => item.id)).toEqual(['w', 'p', 'a']);
    expect(layered(items, 'w', 'back').map(item => item.id)).toEqual(['w', 'a', 'p']);
    expect(drawOrder(items).map(item => item.id)).toEqual(['p', 'a', 'w']);
  });
});
