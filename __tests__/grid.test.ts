import type { GridItem } from '../web/launcher/src/model';
import {
  addApp,
  dropAppOnItem,
  firstFree,
  fitToSize,
  folderLayout,
  fits,
  makeRoom,
  moveInList,
  moveItem,
  removeFromFolder,
  resizeItem,
} from '../web/launcher/src/grid';

const size = { columns: 4, rows: 4 };
const app = (id: string, col: number, row: number, packageName = id): GridItem => ({
  id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName },
});
const folder = (id: string, col: number, row: number, w: number, h: number, apps: string[]): GridItem => ({
  id, col, row, w, h, tile: { kind: 'folder', name: 'F', apps, overflow: 'preview' },
});

describe('grid rules', () => {
  const items = [app('a', 0, 0), folder('f', 1, 0, 2, 2, ['x', 'y'])];

  it('places only inside the grid and on free cells', () => {
    expect(fits(items, { col: 3, row: 0, w: 1, h: 1 }, size)).toBe(true);
    expect(fits(items, { col: 2, row: 1, w: 1, h: 1 }, size)).toBe(false);
    expect(fits(items, { col: 3, row: 3, w: 2, h: 1 }, size)).toBe(false);
    expect(firstFree(items, 2, 2, size)).toEqual({ col: 0, row: 2 });
  });

  it('moves and resizes only where it fits', () => {
    expect(moveItem(items, 'a', 3, 3, size)?.find(item => item.id === 'a')).toMatchObject({ col: 3, row: 3 });
    expect(moveItem(items, 'a', 1, 1, size)).toBeNull();
    expect(resizeItem(items, 'f', 3, 2, size)?.find(item => item.id === 'f')).toMatchObject({ w: 3, h: 2 });
    expect(resizeItem(items, 'f', 4, 1, size)).toBeNull();
    expect(resizeItem(items, 'a', 2, 1, size)).toBeNull();
  });

  it('makes a folder from two apps and joins existing folders', () => {
    const merged = dropAppOnItem([app('a', 0, 0), app('b', 3, 3)], 'b', 'a', 'b');
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ col: 0, row: 0, tile: { kind: 'folder', apps: ['a', 'b'], overflow: 'preview' } });
    expect(dropAppOnItem(items, 'z', 'f')[1].tile).toMatchObject({ apps: ['x', 'y', 'z'] });
    expect(dropAppOnItem(items, 'x', 'f')[1].tile).toMatchObject({ apps: ['x', 'y'] });
  });

  it('turns a folder with one app left into that app, and drops an empty one', () => {
    const one = removeFromFolder(items, 'f', 'x');
    expect(one[1]).toMatchObject({ w: 1, h: 1, tile: { kind: 'app', packageName: 'y' } });
    expect(removeFromFolder([folder('g', 0, 0, 1, 1, ['x'])], 'g', 'x')).toEqual([]);
  });

  it('adds apps at a free cell and refuses on a full grid', () => {
    expect(addApp(items, 'n', size, { col: 3, row: 0 })?.at(-1)).toMatchObject({ col: 3, row: 0 });
    const full = Array.from({ length: 4 }, (_, index) => app(`p${index}`, index % 2, Math.floor(index / 2)));
    expect(addApp(full, 'n', { columns: 2, rows: 2 })).toBeNull();
  });

  it('keeps items when the grid shrinks, moving the ones that no longer fit', () => {
    const shrunk = fitToSize([app('a', 0, 0), app('b', 3, 3)], { columns: 2, rows: 2 });
    expect(shrunk.map(item => [item.id, item.col, item.row])).toEqual([['a', 0, 0], ['b', 1, 0]]);
  });
});

describe('making room while a tile drags', () => {
  it('moves the tile under the drop place to the nearest free cell, and the old place of the dragged tile counts as free', () => {
    const row = [app('a', 0, 0), app('b', 1, 0), app('c', 2, 0)];
    const room = makeRoom(row, { col: 1, row: 0, w: 1, h: 1 }, { columns: 3, rows: 1 }, 'a');
    expect(room?.find(item => item.id === 'b')).toMatchObject({ col: 0, row: 0 });
    expect(room?.find(item => item.id === 'a')).toMatchObject({ col: 0, row: 0 });
    expect(moveItem(room ?? [], 'a', 1, 0, { columns: 3, rows: 1 })).not.toBeNull();
  });

  it('refuses when a moved tile finds no place, or the place leaves the grid', () => {
    const full = [app('a', 0, 0), app('b', 1, 0)];
    expect(makeRoom(full, { col: 1, row: 0, w: 1, h: 1 }, { columns: 2, rows: 1 })).toBeNull();
    expect(makeRoom(full, { col: 1, row: 0, w: 2, h: 1 }, { columns: 2, rows: 1 }, 'a')).toBeNull();
  });

  it('changes nothing when the place is free', () => {
    const items = [app('a', 0, 0)];
    expect(makeRoom(items, { col: 2, row: 2, w: 1, h: 1 }, size)).toEqual(items);
  });

  it('moves entries in a list for the dock and folders', () => {
    expect(moveInList(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveInList(['a', 'b', 'c'], 2, 9)).toEqual(['a', 'b', 'c']);
    expect(() => moveInList(['a'], 3, 0)).toThrow(RangeError);
  });
});

describe('folder layout', () => {
  it('packs three icons across a folder two cells wide and keeps the last spot for the preview', () => {
    const layout = folderLayout(138, 150, 54, 14, 'preview');
    expect([layout.columns, layout.rows]).toEqual([3, 3]);
    expect(layout.icon).toBeLessThanOrEqual(layout.slotW);
    expect(layout).toMatchObject({ shown: 8, preview: true });
  });

  it('shows every app when they fit, and when the folder scrolls', () => {
    expect(folderLayout(138, 150, 54, 9, 'preview')).toMatchObject({ shown: 9, preview: false });
    expect(folderLayout(160, 190, 54, 30, 'vertical')).toMatchObject({ shown: 30, preview: false });
  });
});
