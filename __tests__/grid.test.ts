import { scaledIcon } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID, parseGridSettings, parseItem, type GridItem } from '../web/launcher/src/model';
import {
  addTile,
  dropOnItem,
  firstFree,
  folderSlots,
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
  id, col, row, w, h, tile: { kind: 'folder', name: 'F', tiles: apps.map(name => ({ id: name, tile: { kind: 'app', packageName: name } })), overflow: 'preview' },
});
const entry = (id: string) => ({ id, tile: { kind: 'app', packageName: id } as const });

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

  it('makes a folder from two tiles and joins existing folders', () => {
    const merged = dropOnItem([app('a', 0, 0)], entry('b'), 'a');
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ col: 0, row: 0, tile: { kind: 'folder', tiles: [entry('a'), entry('b')], overflow: 'preview' } });
    expect(dropOnItem(items, entry('z'), 'f')[1].tile).toMatchObject({ tiles: [entry('x'), entry('y'), entry('z')] });
  });

  it('turns a folder with one app left into that app, and drops an empty one', () => {
    const one = removeFromFolder(items, 'f', 'x');
    expect(one[1]).toMatchObject({ w: 1, h: 1, tile: { kind: 'app', packageName: 'y' } });
    expect(removeFromFolder([folder('g', 0, 0, 1, 1, ['x'])], 'g', 'x')).toEqual([]);
  });

  it('adds apps at a free cell and refuses on a full grid', () => {
    expect(addTile(items, { kind: 'app', packageName: 'n' }, size, { col: 3, row: 0 })?.at(-1)).toMatchObject({ col: 3, row: 0 });
    const full = Array.from({ length: 4 }, (_, index) => app(`p${index}`, index % 2, Math.floor(index / 2)));
    expect(addTile(full, { kind: 'app', packageName: 'n' }, { columns: 2, rows: 2 })).toBeNull();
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

describe('folder layout (R40)', () => {
  it('gives floor(cells × density) slots per axis, at least one per cell', () => {
    expect([1, 2, 3, 4].map(cells => folderSlots(cells, 1.5))).toEqual([1, 3, 4, 6]);
    expect([1, 2, 3].map(cells => folderSlots(cells, 1))).toEqual([1, 2, 3]);
    expect([1, 2, 3].map(cells => folderSlots(cells, 2))).toEqual([2, 4, 6]);
    expect(() => folderSlots(0, 1.5)).toThrow(RangeError);
  });

  it('counts slots by the span only: the cell size changes the icons, never the slots', () => {
    const tall = folderLayout(140, 260, 54, { w: 2, h: 2 }, 1.5, 9, 'preview');
    const short = folderLayout(140, 130, 54, { w: 2, h: 2 }, 1.5, 9, 'preview');
    expect([tall.columns, tall.rows]).toEqual([3, 3]);
    expect([short.columns, short.rows]).toEqual([3, 3]);
    expect(short.icon).toBeLessThanOrEqual(Math.min(short.slotW, short.slotH));
    expect(folderLayout(70, 260, 54, { w: 1, h: 2 }, 1.5, 3, 'vertical')).toMatchObject({ columns: 1, rows: 3 });
  });

  it('keeps the last spot for the preview, and shows every app when they fit or the folder scrolls', () => {
    expect(folderLayout(138, 150, 54, { w: 2, h: 2 }, 1.5, 14, 'preview')).toMatchObject({ shown: 8, preview: true });
    expect(folderLayout(138, 150, 54, { w: 2, h: 2 }, 1.5, 9, 'preview')).toMatchObject({ shown: 9, preview: false });
    expect(folderLayout(160, 190, 54, { w: 2, h: 2 }, 1.5, 30, 'vertical')).toMatchObject({ shown: 30, preview: false });
  });
});

describe('folder density and icon scale in the stored data (R40, R41)', () => {
  const withoutDensity = Object.fromEntries(Object.entries(DEFAULT_GRID).filter(([key]) => key !== 'folderDensity'));

  it('reads folder density in steps of 0.25 from 1 to 2, and 1.5 when missing', () => {
    expect(parseGridSettings(withoutDensity).folderDensity).toBe(1.5);
    expect(parseGridSettings({ ...DEFAULT_GRID, folderDensity: 1.75 }).folderDensity).toBe(1.75);
    expect(() => parseGridSettings({ ...DEFAULT_GRID, folderDensity: 1.3 })).toThrow('folderDensity');
    expect(() => parseGridSettings({ ...DEFAULT_GRID, folderDensity: 2.25 })).toThrow('folderDensity');
  });

  it('reads the folder open delay as whole milliseconds from 300 to 1500, and 600 when missing (R58)', () => {
    const withoutDelay = Object.fromEntries(Object.entries(DEFAULT_GRID).filter(([key]) => key !== 'folderOpenDelay'));
    expect(parseGridSettings(withoutDelay).folderOpenDelay).toBe(600);
    expect(parseGridSettings({ ...DEFAULT_GRID, folderOpenDelay: 1500 }).folderOpenDelay).toBe(1500);
    expect(() => parseGridSettings({ ...DEFAULT_GRID, folderOpenDelay: 200 })).toThrow('folderOpenDelay');
    expect(() => parseGridSettings({ ...DEFAULT_GRID, folderOpenDelay: 450.5 })).toThrow('folderOpenDelay');
  });

  it('reads an icon scale from 0.75 to 1.75 on apps only', () => {
    expect(parseItem({ ...app('a', 0, 0), iconScale: 1.25 }, 'item').iconScale).toBe(1.25);
    expect(() => parseItem({ ...app('a', 0, 0), iconScale: 3 }, 'item')).toThrow('iconScale');
    expect(() => parseItem({ ...folder('f', 0, 0, 2, 2, ['x']), iconScale: 1.25 }, 'item')).toThrow('icon scale');
  });

  it('grows an icon into the label space first, and never past its cell', () => {
    expect(scaledIcon(54, 1, 80, 90, true)).toEqual({ size: 54, label: true });
    expect(scaledIcon(54, 1.5, 80, 90, true)).toEqual({ size: 72, label: false });
    expect(scaledIcon(54, 1.75, 80, 90, true).size).toBe(72);
    expect(scaledIcon(54, 0.75, 80, 90, true)).toEqual({ size: 41, label: true });
  });
});
