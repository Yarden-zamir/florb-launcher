import { fits, tileApps } from '../web/launcher/src/grid';
import { DEFAULT_GRID, KEYS, parseLauncherData, type GridItem, type LauncherData } from '../web/launcher/src/model';
import type { Json } from '../web/launcher/src/protocol';
import { OVERFLOW_NAME, gridSettingsEntries, reflowItems } from '../web/launcher/src/reflow';

const app = (id: string, col: number, row: number, packageName = id): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName } });
const folder = (id: string, col: number, row: number, w: number, h: number, apps: string[]): GridItem => ({
  id, col, row, w, h, tile: { kind: 'folder', name: id, tiles: apps.map(name => ({ id: `${id}:${name}`, tile: { kind: 'app', packageName: name } })), overflow: 'preview' },
});
/** The package names of the apps of grid items, in folders too. */
const appsOf = (items: ReadonlyArray<GridItem>) => items.flatMap(item => tileApps(item.tile));
const at = (items: ReadonlyArray<GridItem>, id: string) => {
  const item = items.find(candidate => candidate.id === id);
  if (item === undefined) {
    throw new Error(`no item ${id}`);
  }
  return { col: item.col, row: item.row, w: item.w, h: item.h };
};

/** No item leaves the grid or covers another. */
function expectValid(items: ReadonlyArray<GridItem>, size: { columns: number; rows: number }) {
  items.forEach((item, index) => expect(fits(items.slice(0, index), item, size)).toBe(true));
}

describe('reflow rules (R42)', () => {
  it('keeps every item that still fits at its column and row from the top left', () => {
    const items = [app('a', 0, 0), folder('f', 1, 0, 2, 2, ['x', 'y']), app('b', 4, 3)];
    const next = reflowItems(items, { columns: 5, rows: 5 });
    expect(next).toEqual(items);
  });

  it('moves an item that no longer fits to the nearest free place, never off the grid or onto another item', () => {
    const items = [app('a', 0, 0), app('b', 2, 5), app('c', 1, 4)];
    const size = { columns: 4, rows: 5 };
    const next = reflowItems(items, size);
    expect(at(next, 'a')).toMatchObject({ col: 0, row: 0 });
    expect(at(next, 'c')).toMatchObject({ col: 1, row: 4 });
    expect(at(next, 'b')).toMatchObject({ col: 2, row: 4 });
    expectValid(next, size);
  });

  it('moves a folder at its size when a place is free, and shrinks it only when none is', () => {
    const moved = reflowItems([folder('f', 0, 4, 2, 2, ['x', 'y'])], { columns: 4, rows: 5 });
    expect(at(moved, 'f')).toEqual({ col: 0, row: 3, w: 2, h: 2 });
    const full = [folder('f', 0, 0, 3, 3, ['x', 'y']), app('a', 3, 0), app('b', 3, 1), app('c', 3, 2)];
    const shrunk = reflowItems(full, { columns: 4, rows: 2 });
    expect(at(shrunk, 'f')).toEqual({ col: 0, row: 0, w: 3, h: 2 });
    expectValid(shrunk, { columns: 4, rows: 2 });
  });

  it('puts items that fit nowhere into an Overflow folder in the bottom-right cell, and loses no app', () => {
    const items = Array.from({ length: 9 }, (_, index) => app(`a${index}`, index % 3, Math.floor(index / 3)));
    const size = { columns: 2, rows: 2 };
    const next = reflowItems(items, size);
    expectValid(next, size);
    const overflow = next.find(item => item.tile.kind === 'folder');
    expect(overflow).toMatchObject({ col: 1, row: 1, tile: { name: OVERFLOW_NAME } });
    const apps = appsOf(next);
    expect(apps.sort()).toEqual(items.map(item => item.id).sort());
  });

  it('moves the item in the bottom-right cell for the Overflow folder, and keeps every copy in it with its id', () => {
    const items = [app('a', 0, 0), app('b', 1, 0), app('c', 0, 1), app('d', 1, 1), app('e', 0, 2), app('e2', 1, 2, 'e')];
    const next = reflowItems(items, { columns: 2, rows: 2 });
    expect(next.map(item => item.id)).toEqual(['a', 'b', 'c', 'overflow']);
    const overflow = next.find(item => item.id === 'overflow')?.tile;
    expect(overflow?.kind === 'folder' && overflow.tiles.map(entry => entry.id)).toEqual(['d', 'e', 'e2']);
  });

  it('gives the same result for the same input, so a computed layout compares equal', () => {
    const items = Array.from({ length: 12 }, (_, index) => app(`a${index}`, index % 4, Math.floor(index / 4)));
    expect(reflowItems(items, { columns: 3, rows: 3 })).toEqual(reflowItems(items, { columns: 3, rows: 3 }));
  });
});

describe('grid size changes in the stored data', () => {
  const stored = (data: Record<string, Json>): LauncherData => parseLauncherData(data);
  const apply = (data: Record<string, Json>, change: { columns?: number; rows?: number }): Record<string, Json> => {
    const parsed = stored(data);
    const entries = gridSettingsEntries(parsed, { ...parsed.grid, ...change }, 'home');
    const next = { ...data };
    for (const [key, value] of Object.entries(entries)) {
      if (value === null) {
        delete next[key];
      } else {
        next[key] = value;
      }
    }
    return next;
  };
  const start: Record<string, Json> = {
    [KEYS.grid]: { ...DEFAULT_GRID, columns: 5, rows: 7 },
    [KEYS.dock]: ['d1', 'd2', 'd3', 'd4', 'd5'].map(name => ({ id: `dock:${name}`, tile: { kind: 'app', packageName: name } })),
    [KEYS.pane('home')]: { items: [app('a', 0, 6), folder('f', 3, 4, 2, 3, ['x', 'y', 'z']), app('b', 4, 0)] },
    [KEYS.pane('second')]: { items: [app('c', 2, 6)] },
  };

  it('restores the layout exactly on the way back to the old size, also over several steps', () => {
    const down = apply(apply(apply(start, { rows: 6 }), { rows: 5 }), { columns: 4 });
    expect(stored(down).reflow).not.toBeNull();
    const back = apply(apply(apply(down, { columns: 5 }), { rows: 6 }), { rows: 7 });
    expect(back).toEqual(start);
  });

  it('puts dock apps past the new column count into the Overflow folder of Home, and gives them back', () => {
    const narrow = stored(apply(start, { columns: 4 }));
    expect(narrow.dock.map(entry => entry.id)).toEqual(['dock:d1', 'dock:d2', 'dock:d3', 'dock:d4']);
    const home = narrow.panes.home?.items ?? [];
    expect(appsOf(home)).toContain('d5');
    expect(apply(apply(start, { columns: 4 }), { columns: 5 })).toEqual(start);
  });

  it('takes the current layout as the new base after any other change', () => {
    const smaller = apply(start, { rows: 6 });
    const parsed = stored(smaller);
    const moved = { ...smaller, [KEYS.pane('second')]: { items: [app('c', 0, 0)] } };
    const back = stored(apply(moved, { rows: 7 }));
    expect(back.panes.second?.items).toEqual([app('c', 0, 0)]);
    expect(back.panes.home?.items).toEqual(parsed.panes.home?.items);
    expect(back.reflow).toMatchObject({ rows: 6 });
  });

  it('changes nothing but the settings when columns and rows stay', () => {
    const parsed = stored(start);
    expect(Object.keys(gridSettingsEntries(parsed, { ...parsed.grid, iconSize: 60 }, 'home'))).toEqual([KEYS.grid]);
  });
});
