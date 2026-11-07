import { applyDrop, type DragSource, type Layout } from '../web/launcher/src/drop';
import { cellBox, metrics } from '../web/launcher/src/grid/metrics';
import { gridTarget } from '../web/launcher/src/grid/target';
import { DEFAULT_GRID, type DockEntry, type GridItem, type IconTile } from '../web/launcher/src/model';

const size = { columns: 3, rows: 2 };
const appTile = (packageName: string): IconTile => ({ kind: 'app', packageName });
const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: appTile(id) });
const entry = (id: string, tile: IconTile = appTile(id)): DockEntry => ({ id, tile });
const folder = (id: string, col: number, row: number, tiles: DockEntry[]): GridItem => ({
  id, col, row, w: 1, h: 1, tile: { kind: 'folder', name: 'F', tiles, overflow: 'preview' },
});
const grid = (item: GridItem): DragSource => ({ from: 'grid', item });
const tilesOf = (layout: Layout | null, id: string) => {
  const tile = layout?.items.find(item => item.id === id)?.tile;
  return tile?.kind === 'folder' ? tile.tiles.map(other => other.id) : null;
};

describe('drops', () => {
  const a = app('a', 0, 0);
  const b = app('b', 1, 0);
  const x = entry('x');
  const f = folder('f', 2, 0, [x, entry('y')]);
  const layout: Layout = { items: [a, b, f], dock: [entry('d1'), entry('d2')] };

  it('moves a tile and pushes the tile under it aside', () => {
    const next = applyDrop(layout, grid(a), { kind: 'cell', col: 1, row: 0 }, size, 3);
    expect(next?.items.find(item => item.id === 'a')).toMatchObject({ col: 1, row: 0 });
    expect(next?.items.find(item => item.id === 'b')).toMatchObject({ col: 0, row: 0 });
  });

  it('makes a folder from two tiles that keep their ids, and refuses a drop onto itself', () => {
    const next = applyDrop(layout, grid(a), { kind: 'merge', itemId: 'b' }, size, 3);
    expect(next?.items).toHaveLength(2);
    const made = next?.items.find(item => item.col === 1);
    expect(made?.tile.kind === 'folder' && made.tile.tiles.map(other => other.id)).toEqual(['b', 'a']);
    expect(applyDrop(layout, grid(a), { kind: 'merge', itemId: 'a' }, size, 3)).toBeNull();
  });

  it('drags a tile out of a folder onto the grid with its id; a folder with one tile left becomes that tile', () => {
    const next = applyDrop(layout, { from: 'folder', folderId: 'f', entry: x }, { kind: 'cell', col: 0, row: 1 }, size, 3);
    expect(next?.items.find(item => item.id === 'y')).toMatchObject({ col: 2, row: 0, w: 1, h: 1, tile: appTile('y') });
    expect(next?.items.find(item => item.id === 'x')).toMatchObject({ col: 0, row: 1, tile: appTile('x') });
    expect(next?.items.find(item => item.id === 'f')).toBeUndefined();
  });

  it('drops a tile from a folder onto another tile, onto another folder, back into its own folder, and into the dock', () => {
    const other = folder('g', 0, 1, [entry('p'), entry('q')]);
    const withTwo: Layout = { items: [a, b, f, other], dock: [] };
    const fromF = { from: 'folder', folderId: 'f', entry: x } as const;
    expect(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'a' }, size, 3)?.items.find(item => item.id === 'a')).toBeUndefined();
    expect(tilesOf(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'g' }, size, 3), 'g')).toEqual(['p', 'q', 'x']);
    expect(applyDrop(withTwo, fromF, { kind: 'merge', itemId: 'f' }, size, 3)).toBe(withTwo);
    expect(applyDrop(withTwo, fromF, { kind: 'dock', index: 0 }, size, 3)?.dock).toEqual([x]);
  });

  it('reorders tiles inside the open folder', () => {
    expect(tilesOf(applyDrop(layout, { from: 'folder', folderId: 'f', entry: x }, { kind: 'folder', folderId: 'f', index: 1 }, size, 3), 'f')).toEqual(['y', 'x']);
  });

  it('puts a tile from the grid, the dock, another folder or a list at a place in a folder that opened under it (R58)', () => {
    const other = folder('g', 0, 1, [entry('p'), entry('q')]);
    const withTwo: Layout = { ...layout, items: [a, b, f, other] };
    const into = (index: number) => ({ kind: 'folder', folderId: 'f', index }) as const;
    expect(tilesOf(applyDrop(withTwo, grid(a), into(1), size, 3), 'f')).toEqual(['x', 'a', 'y']);
    expect(applyDrop(withTwo, grid(a), into(1), size, 3)?.items.find(item => item.id === 'a')).toBeUndefined();
    const fromDock = applyDrop(withTwo, { from: 'dock', entry: layout.dock[1] }, into(0), size, 3);
    expect(tilesOf(fromDock, 'f')).toEqual(['d2', 'x', 'y']);
    expect(fromDock?.dock.map(kept => kept.id)).toEqual(['d1']);
    // The other folder keeps one tile: it becomes that tile. The place past the end appends.
    const fromG = applyDrop(withTwo, { from: 'folder', folderId: 'g', entry: entry('p') }, into(9), size, 3);
    expect(tilesOf(fromG, 'f')).toEqual(['x', 'y', 'p']);
    expect(fromG?.items.find(item => item.id === 'q')).toMatchObject({ col: 0, row: 1 });
    expect(tilesOf(applyDrop(withTwo, { from: 'list', entry: entry('new') }, into(0), size, 3), 'f')).toEqual(['new', 'x', 'y']);
    // A folder goes into no folder; a place in a tile that is not a folder takes nothing.
    expect(applyDrop(withTwo, grid(other), into(0), size, 3)).toBeNull();
    expect(applyDrop(withTwo, grid(b), { kind: 'folder', folderId: 'a', index: 0 }, size, 3)).toBeNull();
  });

  it('puts tiles in the dock up to its limit and reorders the dock; a folder never goes there', () => {
    expect(applyDrop(layout, grid(a), { kind: 'dock', index: 0 }, size, 3)?.dock.map(other => other.id)).toEqual(['a', 'd1', 'd2']);
    expect(applyDrop(layout, grid(a), { kind: 'dock', index: 0 }, size, 2)).toBeNull();
    expect(applyDrop(layout, { from: 'dock', entry: layout.dock[0] }, { kind: 'dock', index: 2 }, size, 2)?.dock.map(other => other.id)).toEqual(['d2', 'd1']);
    expect(applyDrop(layout, grid(f), { kind: 'dock', index: 0 }, size, 3)).toBeNull();
  });

  it('removes from Home, from a folder and from the dock', () => {
    expect(applyDrop(layout, grid(b), { kind: 'remove' }, size, 3)?.items.map(item => item.id)).toEqual(['a', 'f']);
    expect(applyDrop(layout, { from: 'dock', entry: layout.dock[1] }, { kind: 'remove' }, size, 3)?.dock.map(other => other.id)).toEqual(['d1']);
  });

  it('refuses a drop on a full grid instead of putting the tile somewhere else', () => {
    const full: Layout = { items: [a, b, f, app('c', 0, 1), app('e', 1, 1), app('g', 2, 1)], dock: [entry('d1')] };
    expect(applyDrop(full, { from: 'dock', entry: full.dock[0] }, { kind: 'cell', col: 0, row: 0 }, size, 3)).toBeNull();
  });
});

describe('every tile of one cell goes into folders and the dock (R47)', () => {
  const shortcut: IconTile = { kind: 'shortcut', packageName: 'com.chrome', shortcutId: 'incognito', label: 'Incognito' };
  const contact: IconTile = { kind: 'contact', lookupKey: 'k1', label: 'Dana' };
  const link: IconTile = { kind: 'link', url: 'https://example.com/', label: 'Example' };
  const tiles: GridItem[] = [
    { id: 's', col: 0, row: 0, w: 1, h: 1, tile: shortcut, gestures: { swipeUp: { kind: 'drawer' } } },
    { id: 'c', col: 1, row: 0, w: 1, h: 1, tile: contact },
    { id: 'l', col: 2, row: 0, w: 1, h: 1, tile: link },
  ];
  const layout: Layout = { items: tiles, dock: [] };

  it('makes a folder of a shortcut and a contact, with their ids and gestures', () => {
    const next = applyDrop(layout, grid(tiles[1]), { kind: 'merge', itemId: 's' }, size, 3);
    const made = next?.items.find(item => item.col === 0 && item.row === 0);
    expect(made?.tile).toMatchObject({ kind: 'folder', tiles: [{ id: 's', tile: shortcut, gestures: { swipeUp: { kind: 'drawer' } } }, { id: 'c', tile: contact }] });
  });

  it('puts a link in the dock with its gestures, and back on the grid with the same id', () => {
    const docked = applyDrop(layout, grid(tiles[0]), { kind: 'dock', index: 0 }, size, 3);
    expect(docked?.dock).toEqual([{ id: 's', tile: shortcut, gestures: { swipeUp: { kind: 'drawer' } } }]);
    const back = docked === null ? null : applyDrop(docked, { from: 'dock', entry: docked.dock[0] }, { kind: 'cell', col: 0, row: 1 }, size, 3);
    expect(back?.items.find(item => item.id === 's')).toEqual({ ...tiles[0], col: 0, row: 1 });
  });

  it('keeps the icon scale of an app through the dock', () => {
    const scaled: GridItem = { ...app('a', 0, 1), iconScale: 1.25 };
    const docked = applyDrop({ items: [scaled], dock: [] }, grid(scaled), { kind: 'dock', index: 0 }, size, 3);
    expect(docked?.dock).toEqual([{ id: 'a', tile: appTile('a'), iconScale: 1.25 }]);
  });
});

describe('tiles from a list (the recent apps, the app list of the layout editor)', () => {
  const layout: Layout = { items: [app('a', 0, 0)], dock: [entry('d1')] };
  const list: DragSource = { from: 'list', entry: entry('new', appTile('n')) };

  it('adds the tile where it lands, to the grid, a new folder or the dock', () => {
    expect(applyDrop(layout, list, { kind: 'cell', col: 2, row: 1 }, size, 3)?.items.at(-1)).toMatchObject({ id: 'new', col: 2, row: 1, tile: { packageName: 'n' } });
    const merged = applyDrop(layout, list, { kind: 'merge', itemId: 'a' }, size, 3);
    expect(tilesOf(merged, merged?.items[0].id ?? '')).toEqual(['a', 'new']);
    expect(applyDrop(layout, list, { kind: 'dock', index: 0 }, size, 3)?.dock.map(other => other.id)).toEqual(['new', 'd1']);
    expect(applyDrop(layout, list, { kind: 'remove' }, size, 3)).toBe(layout);
  });
});

describe('the drop target under a point', () => {
  const settings = { ...DEFAULT_GRID, columns: 3, rows: 2, showLabels: false };
  const m = metrics(settings, 300, 600, { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 });
  const layout: Layout = { items: [app('a', 0, 0), { id: 'r', col: 2, row: 0, w: 1, h: 1, tile: { kind: 'recents', name: 'Recent' } }], dock: [] };
  const centre = (col: number, row: number) => {
    const box = cellBox(m, { col, row, w: 1, h: 1 });
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const source: DragSource = { from: 'list', entry: entry('n') };

  it('merges on the centre of a tile, takes a free cell, and the dock below the grid; the recent apps take no tile', () => {
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, centre(0, 0))).toEqual({ kind: 'merge', itemId: 'a' });
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, centre(1, 1))).toEqual({ kind: 'cell', col: 1, row: 1 });
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, centre(2, 0))).toEqual({ kind: 'cell', col: 2, row: 0 });
    expect(gridTarget(m, layout, settings, source, { x: 0, y: 0 }, { x: 150, y: m.dockTop + 10 })).toEqual({ kind: 'dock', index: 0 });
    expect(gridTarget(m, layout, { ...settings, dockEnabled: false }, source, { x: 0, y: 0 }, { x: 150, y: 599 })).toBeNull();
  });
});

describe('a tile back on its own folder tile (R6)', () => {
  const settings = { ...DEFAULT_GRID, columns: 4, rows: 4, showLabels: false, folderDensity: 1.5 };
  const m = metrics(settings, 400, 800, { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 });
  const tiles = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'].map(id => entry(id));
  const big = (overflow: 'preview' | 'horizontal' | 'vertical', count = tiles.length): GridItem => ({
    id: 'big', col: 0, row: 0, w: 2, h: 2, tile: { kind: 'folder', name: 'Big', tiles: tiles.slice(0, count), overflow },
  });
  const from = (item: GridItem, index: number): DragSource => {
    if (item.tile.kind !== 'folder') {
      throw new TypeError('not a folder');
    }
    return { from: 'folder', folderId: item.id, entry: item.tile.tiles[index] };
  };
  /** A point in slot (col, row) of the 3 × 3 slots of a 2 × 2 folder at density 1.5. */
  const slot = (col: number, row: number) => {
    const cells = cellBox(m, { col: 0, row: 0, w: 2, h: 2 });
    return { x: cells.x + cells.width * ((col + 0.5) / 3), y: cells.y + cells.height * ((row + 0.5) / 3) };
  };
  const target = (item: GridItem, index: number, at: { x: number; y: number }) =>
    gridTarget(m, { items: [item], dock: [] }, settings, from(item, index), { x: 0, y: 0 }, at);

  it('moves to the slot under the finger: rows for a preview folder, columns for a sideways folder', () => {
    expect(target(big('preview'), 0, slot(2, 0))).toEqual({ kind: 'folder', folderId: 'big', index: 2 });
    expect(target(big('horizontal', 9), 0, slot(2, 0))).toEqual({ kind: 'folder', folderId: 'big', index: 6 });
    expect(applyDrop({ items: [big('preview')], dock: [] }, from(big('preview'), 0), { kind: 'folder', folderId: 'big', index: 2 }, size, 3)?.items[0]).toMatchObject({
      tile: { tiles: [tiles[1], tiles[2], tiles[0], ...tiles.slice(3)] },
    });
  });

  it('takes the last shown place on the preview spot and on empty spots', () => {
    expect(target(big('preview'), 0, slot(2, 2))).toEqual({ kind: 'folder', folderId: 'big', index: 7 });
    expect(target(big('preview', 4), 0, slot(2, 2))).toEqual({ kind: 'folder', folderId: 'big', index: 3 });
  });

  it('stays in its place on a folder that scrolls, and on a folder of one cell', () => {
    expect(target(big('vertical'), 0, slot(2, 0))).toEqual({ kind: 'merge', itemId: 'big' });
    expect(target({ ...big('preview'), w: 1, h: 1 }, 0, slot(0, 0))).toEqual({ kind: 'merge', itemId: 'big' });
  });
});

describe('the same tile more than once (R43)', () => {
  const copy = (id: string, col: number, row: number, packageName: string): GridItem => ({ id, col, row, w: 1, h: 1, tile: appTile(packageName) });
  const one = copy('one', 0, 0, 'mail');
  const two = copy('two', 1, 0, 'mail');
  const inFolder = folder('f', 2, 0, [entry('fm', appTile('mail')), entry('x')]);
  const layout: Layout = { items: [one, two, inFolder], dock: [entry('dm', appTile('mail'))] };
  const mails = (next: Layout | null) => next?.items.flatMap(item => (item.tile.kind === 'folder' ? item.tile.tiles.map(other => other.tile) : [item.tile])).filter(tile => tile.kind === 'app' && tile.packageName === 'mail').length;

  it('keeps copies on the grid, in a folder and in the dock at once, and moves each copy alone', () => {
    const next = applyDrop(layout, grid(two), { kind: 'cell', col: 0, row: 1 }, size, 3);
    expect(next?.items.find(item => item.id === 'two')).toMatchObject({ col: 0, row: 1 });
    expect(next?.items.find(item => item.id === 'one')).toMatchObject({ col: 0, row: 0 });
    expect(next?.dock).toEqual(layout.dock);
  });

  it('takes a second copy into a folder, onto a copy and into the dock: every copy has its own id', () => {
    expect(mails(applyDrop(layout, grid(two), { kind: 'merge', itemId: 'f' }, size, 3))).toBe(3);
    expect(mails(applyDrop(layout, grid(two), { kind: 'merge', itemId: 'one' }, size, 3))).toBe(3);
    expect(applyDrop(layout, grid(two), { kind: 'dock', index: 0 }, size, 3)?.dock.map(other => other.id)).toEqual(['two', 'dm']);
  });

  it('removes only the copy that the person removes', () => {
    expect(applyDrop(layout, grid(one), { kind: 'remove' }, size, 3)?.items.map(item => item.id)).toEqual(['two', 'f']);
    const fromFolder = applyDrop(layout, { from: 'folder', folderId: 'f', entry: entry('fm', appTile('mail')) }, { kind: 'remove' }, size, 3);
    expect(mails(fromFolder)).toBe(2);
    expect(fromFolder?.items.find(item => item.id === 'x')?.tile).toEqual(appTile('x'));
  });
});
