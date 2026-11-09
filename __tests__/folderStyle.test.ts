import { coverApp, resolveFolderStyle, shownGestures, styleOf, withCover, withOwnStyle, withStyleField } from '../web/launcher/src/folderStyle';
import { tileShape, type CellGeometry } from '../web/launcher/src/grid/metrics';
import { RECENT_RULE } from '../web/launcher/src/rules/presets';
import { DEFAULT_GRID, InvalidDataError, parseLauncherData, type DynamicFolderTile, type FolderTile, type GridSettings } from '../web/launcher/src/model';

const app = (packageName: string) => ({ id: `e:${packageName}`, tile: { kind: 'app' as const, packageName } });
const folder: FolderTile = { kind: 'folder', name: 'Chat', overflow: 'preview', tiles: [{ id: 's', tile: { kind: 'link', url: 'https://example.com', label: 'Site' } }, app('com.a'), app('com.b')] };
const dynamic: DynamicFolderTile = { kind: 'dynamic', name: 'Recent', overflow: 'preview', rule: RECENT_RULE };

function gridWith(item: object, grid: object = {}) {
  return parseLauncherData({ grid: { ...DEFAULT_GRID, ...grid }, 'pane:home': { items: [{ id: 'f', col: 0, row: 0, w: 1, h: 1, ...item }] } } as never);
}

describe('folder styles (README R85)', () => {
  it('takes each field from the folder, then the dynamic default, then the global default, then Florb', () => {
    const grid: GridSettings = { ...DEFAULT_GRID, iconShape: 'circle', folderStyle: { columns: 4, border: false, box: '#11223344' }, dynamicStyle: { columns: 3, preview: 3 } };
    expect(resolveFolderStyle(grid, 'folder', undefined)).toEqual({ box: '#11223344', corner: 'circle', border: false, hideName: false, preview: 2, panel: null, blur: 0, columns: 4 });
    // The dynamic default goes over the global one; a folder never takes it.
    expect(styleOf(grid, dynamic)).toMatchObject({ columns: 3, preview: 3, border: false });
    expect(styleOf(grid, { ...dynamic, style: { columns: 4, corner: 'square' } })).toMatchObject({ columns: 4, corner: 'square', preview: 3 });
    expect(styleOf(grid, folder).preview).toBe(2);
  });

  it('stores a style on both folder kinds and in the grid settings, and refuses what it does not know', () => {
    const stored = gridWith({ tile: { ...folder, cover: true, style: { box: '#ffffff00', hideName: true, blur: 8 } } }, { dynamicStyle: { columns: 4 } });
    expect(stored.panes.home.items[0].tile).toMatchObject({ cover: true, style: { box: '#ffffff00', hideName: true, blur: 8 } });
    expect(stored.grid.dynamicStyle).toEqual({ columns: 4 });
    expect(gridWith({ w: 2, tile: { ...dynamic, style: { preview: 3 } } }).panes.home.items[0].tile).toMatchObject({ kind: 'dynamic', style: { preview: 3 } });
    for (const bad of [{ colour: '#fff' }, { box: 'red' }, { preview: 4 }, { columns: 5 }, { blur: 30 }, { corner: 'star' }]) {
      expect(() => gridWith({ tile: { ...folder, style: bad } })).toThrow(InvalidDataError);
    }
    expect(() => gridWith({ tile: { ...folder, cover: false } })).toThrow('cover is not true');
    expect(parseLauncherData({}).grid).toMatchObject({ folderStyle: {}, dynamicStyle: {} });
  });

  it('drops a field that goes back to its default, and an empty style', () => {
    const style = withStyleField({ columns: 4, blur: 8 }, 'columns', undefined);
    expect(style).toEqual({ blur: 8 });
    expect(withOwnStyle({ ...folder, style }, {})).not.toHaveProperty('style');
    expect(withOwnStyle(folder, style).style).toEqual({ blur: 8 });
  });

  it('gives a folder the corner of its style for its box, drop place and frame', () => {
    const cell: CellGeometry = { cellW: 80, cellH: 100, iconSize: 54 };
    const cells = { x: 0, y: 0, width: 80, height: 100 };
    const round = tileShape(cell, { ...DEFAULT_GRID, iconShape: 'square' }, cells, { ...folder, style: { corner: 'circle' } });
    expect(round.radius).toBe(round.width / 2);
    expect(tileShape(cell, { ...DEFAULT_GRID, iconShape: 'square', folderStyle: { corner: 'circle' } }, cells, dynamic).radius).toBe(round.radius);
  });
});

describe('"Show as its first app" on both folder kinds (README R28, R85)', () => {
  it('shows and opens the first app of a folder, or of the rule now; without an app the folder shows as a folder', () => {
    expect(coverApp(withCover(folder, true), folder.tiles)).toBe('com.a');
    expect(coverApp(folder, folder.tiles)).toBeNull();
    expect(coverApp(withCover(dynamic, true), [app('com.z'), app('com.y')])).toBe('com.z');
    expect(coverApp(withCover(dynamic, true), [])).toBeNull();
    expect(withCover(withCover(folder, true), false)).not.toHaveProperty('cover');
  });

  it('adds the tap and the swipe up to the gestures, and the item own gestures win', () => {
    expect(shownGestures('f', 'com.a', undefined)).toEqual({ tap: { kind: 'app', packageName: 'com.a' }, swipeUp: { kind: 'folder', itemId: 'f' } });
    expect(shownGestures('f', 'com.a', { tap: { kind: 'lock' } })).toEqual({ tap: { kind: 'lock' }, swipeUp: { kind: 'folder', itemId: 'f' } });
    expect(shownGestures('f', null, { swipeDown: { kind: 'lock' } })).toEqual({ swipeDown: { kind: 'lock' } });
  });
});
