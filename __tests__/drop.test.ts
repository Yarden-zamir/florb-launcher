import { applyDrop, type DragSource, type Layout } from '../web/launcher/src/drop';
import type { GridItem } from '../web/launcher/src/model';

const size = { columns: 3, rows: 2 };
const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: id } });
const folder = (id: string, col: number, row: number, apps: string[]): GridItem => ({
  id, col, row, w: 1, h: 1, tile: { kind: 'folder', name: 'F', apps, overflow: 'preview' },
});
const grid = (item: GridItem): DragSource => ({ from: 'grid', item });

describe('drops', () => {
  const a = app('a', 0, 0);
  const b = app('b', 1, 0);
  const f = folder('f', 2, 0, ['x', 'y']);
  const layout: Layout = { items: [a, b, f], dock: ['d1', 'd2'] };

  it('moves a tile and pushes the tile under it aside', () => {
    const next = applyDrop(layout, grid(a), { kind: 'cell', col: 1, row: 0 }, size, 3);
    expect(next?.items.find(item => item.id === 'a')).toMatchObject({ col: 1, row: 0 });
    expect(next?.items.find(item => item.id === 'b')).toMatchObject({ col: 0, row: 0 });
  });

  it('makes a folder from two apps, and refuses a drop onto itself', () => {
    const next = applyDrop(layout, grid(a), { kind: 'merge', itemId: 'b' }, size, 3);
    expect(next?.items).toHaveLength(2);
    expect(next?.items.find(item => item.col === 1)?.tile).toMatchObject({ kind: 'folder', apps: ['b', 'a'] });
    expect(applyDrop(layout, grid(a), { kind: 'merge', itemId: 'a' }, size, 3)).toBeNull();
  });

  it('drags an app out of a folder onto the grid; a folder with one app left becomes that app', () => {
    const next = applyDrop(layout, { from: 'folder', folderId: 'f', packageName: 'x' }, { kind: 'cell', col: 0, row: 1 }, size, 3);
    expect(next?.items.find(item => item.id === 'f')?.tile).toEqual({ kind: 'app', packageName: 'y' });
    expect(next?.items.find(item => item.tile.kind === 'app' && item.tile.packageName === 'x')).toMatchObject({ col: 0, row: 1 });
  });

  it('drops an app from a folder onto another app, onto another folder, and back into its own folder', () => {
    const other = folder('g', 0, 1, ['p', 'q']);
    const withTwo: Layout = { items: [a, b, f, other], dock: [] };
    const fromF = { from: 'folder', folderId: 'f', packageName: 'x' } as const;
    expect(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'a' }, size, 3)?.items.find(item => item.id === 'a')).toBeUndefined();
    expect(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'g' }, size, 3)?.items.find(item => item.id === 'g')?.tile).toMatchObject({ apps: ['p', 'q', 'x'] });
    expect(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'f' }, size, 3)).toBe(withTwo);
    expect(applyDrop(withTwo, fromF, { kind: 'dock', index: 0 }, size, 3)?.dock).toEqual(['x']);
  });

  it('reorders apps inside the open folder', () => {
    const next = applyDrop(layout, { from: 'folder', folderId: 'f', packageName: 'x' }, { kind: 'folder', index: 1 }, size, 3);
    expect(next?.items.find(item => item.id === 'f')?.tile).toMatchObject({ apps: ['y', 'x'] });
  });

  it('puts apps in the dock up to its limit and reorders the dock', () => {
    expect(applyDrop(layout, grid(a), { kind: 'dock', index: 0 }, size, 3)).toMatchObject({ dock: ['a', 'd1', 'd2'] });
    expect(applyDrop(layout, grid(a), { kind: 'dock', index: 0 }, size, 2)).toBeNull();
    expect(applyDrop(layout, { from: 'dock', packageName: 'd1' }, { kind: 'dock', index: 2 }, size, 2)).toMatchObject({ dock: ['d2', 'd1'] });
    expect(applyDrop(layout, grid(f), { kind: 'dock', index: 0 }, size, 3)).toBeNull();
  });

  it('removes from Home, from a folder and from the dock', () => {
    expect(applyDrop(layout, grid(b), { kind: 'remove' }, size, 3)?.items.map(item => item.id)).toEqual(['a', 'f']);
    expect(applyDrop(layout, { from: 'dock', packageName: 'd2' }, { kind: 'remove' }, size, 3)?.dock).toEqual(['d1']);
  });

  it('refuses a drop on a full grid instead of putting the app somewhere else', () => {
    const full: Layout = { items: [a, b, f, app('c', 0, 1), app('e', 1, 1), app('g', 2, 1)], dock: ['d1'] };
    expect(applyDrop(full, { from: 'dock', packageName: 'd1' }, { kind: 'cell', col: 0, row: 0 }, size, 3)).toBeNull();
  });
});
