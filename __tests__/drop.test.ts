import { applyDrop, type DragSource, type Layout } from '../web/launcher/src/drop';
import { cellBox, metrics } from '../web/launcher/src/grid/metrics';
import { gridTarget } from '../web/launcher/src/grid/target';
import { DEFAULT_GRID, type GridItem } from '../web/launcher/src/model';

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

describe('apps from a list (the layout editor)', () => {
  const layout: Layout = { items: [app('a', 0, 0)], dock: ['d1'] };
  const list: DragSource = { from: 'list', packageName: 'n' };

  it('adds the app where it lands, to the grid, a new folder or the dock', () => {
    expect(applyDrop(layout, list, { kind: 'cell', col: 2, row: 1 }, size, 3)?.items.at(-1)).toMatchObject({ col: 2, row: 1, tile: { packageName: 'n' } });
    expect(applyDrop(layout, list, { kind: 'merge', itemId: 'a' }, size, 3)?.items[0].tile).toMatchObject({ kind: 'folder', apps: ['a', 'n'] });
    expect(applyDrop(layout, list, { kind: 'dock', index: 0 }, size, 3)?.dock).toEqual(['n', 'd1']);
    expect(applyDrop(layout, list, { kind: 'remove' }, size, 3)).toBe(layout);
  });
});

describe('the drop target under a point', () => {
  const settings = { ...DEFAULT_GRID, columns: 3, rows: 2, showLabels: false };
  const m = metrics(settings, 300, 600, { top: 24, bottom: 16, left: 0, right: 0, ime: 0 });
  const layout: Layout = { items: [app('a', 0, 0)], dock: [] };
  const centre = (col: number, row: number) => {
    const box = cellBox(m, { col, row, w: 1, h: 1 });
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const source: DragSource = { from: 'list', packageName: 'n' };

  it('merges on the centre of an app, takes a free cell, and the dock below the grid', () => {
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, centre(0, 0))).toEqual({ kind: 'merge', itemId: 'a' });
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, centre(1, 1))).toEqual({ kind: 'cell', col: 1, row: 1 });
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, { x: 150, y: m.dockTop + 10 })).toEqual({ kind: 'dock', index: 0 });
    expect(gridTarget(m, layout, { ...settings, dockEnabled: false }, source, { x: 0, y: 0 }, { x: 150, y: 599 })).toBeNull();
  });
});

describe('the same app more than once (R43)', () => {
  const copy = (id: string, col: number, row: number, packageName: string): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName } });
  const one = copy('one', 0, 0, 'mail');
  const two = copy('two', 1, 0, 'mail');
  const inFolder = folder('f', 2, 0, ['mail', 'x']);
  const layout: Layout = { items: [one, two, inFolder], dock: ['mail'] };
  const removeOnly = (next: Layout | null, id: string) => next?.items.map(item => item.id).filter(other => other !== id);

  it('keeps copies on the grid, in a folder and in the dock at once, and moves each copy alone', () => {
    const next = applyDrop(layout, grid(two), { kind: 'cell', col: 0, row: 1 }, size, 3);
    expect(next?.items.find(item => item.id === 'two')).toMatchObject({ col: 0, row: 1 });
    expect(next?.items.find(item => item.id === 'one')).toMatchObject({ col: 0, row: 0 });
    expect(next?.dock).toEqual(['mail']);
  });

  it('adds one more copy from the app list next to the others', () => {
    const next = applyDrop(layout, { from: 'list', packageName: 'mail' }, { kind: 'cell', col: 1, row: 1 }, size, 3);
    expect(next?.items.filter(item => item.tile.kind === 'app' && item.tile.packageName === 'mail')).toHaveLength(3);
  });

  it('refuses a copy on a copy, on a folder that holds the app, and in a dock that holds it, so no copy is lost', () => {
    expect(applyDrop(layout, grid(two), { kind: 'merge', itemId: 'one' }, size, 3)).toBeNull();
    expect(applyDrop(layout, grid(two), { kind: 'merge', itemId: 'f' }, size, 3)).toBeNull();
    expect(applyDrop(layout, grid(two), { kind: 'dock', index: 0 }, size, 3)).toBeNull();
    expect(applyDrop(layout, { from: 'dock', packageName: 'mail' }, { kind: 'merge', itemId: 'f' }, size, 3)).toBeNull();
  });

  it('removes only the copy that the person removes', () => {
    expect(removeOnly(applyDrop(layout, grid(one), { kind: 'remove' }, size, 3), 'x')).toEqual(['two', 'f']);
    const fromFolder = applyDrop(layout, { from: 'folder', folderId: 'f', packageName: 'mail' }, { kind: 'remove' }, size, 3);
    expect(fromFolder?.items.filter(item => item.tile.kind === 'app' && item.tile.packageName === 'mail')).toHaveLength(2);
    expect(fromFolder?.items.find(item => item.id === 'f')?.tile).toEqual({ kind: 'app', packageName: 'x' });
  });

  it('makes a folder of a copy and another app', () => {
    const other = copy('other', 1, 1, 'chat');
    const next = applyDrop({ ...layout, items: [...layout.items, other] }, grid(two), { kind: 'merge', itemId: 'other' }, size, 3);
    expect(next?.items.find(item => item.col === 1 && item.row === 1)?.tile).toMatchObject({ kind: 'folder', apps: ['chat', 'mail'] });
    expect(next?.items.find(item => item.id === 'one')).toBeDefined();
  });
});
