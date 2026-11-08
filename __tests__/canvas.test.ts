import { added, defaultSize, DEFAULT_TEXT, folderCells, layered, moved, resized, turned } from '../web/launcher/src/canvas';
import { DEFAULT_GLANCE } from '../web/launcher/src/glance';
import { EMPTY_CANVAS, InvalidDataError, parseCanvas, parseLauncherData, type CanvasItem } from '../web/launcher/src/model';

const app = (id: string, x = 0, y = 0): CanvasItem => ({ id, x, y, w: 80, h: 96, tile: { kind: 'app', packageName: `x.${id}` } });

describe('canvas (R75)', () => {
  it('snaps moves and sizes to 8 pixels, keeps them in the limits, and turns in steps of 15°', () => {
    expect(moved(app('a'), 13, 21, true)).toMatchObject({ x: 16, y: 24 });
    expect(moved(app('a'), 13, 21, false)).toMatchObject({ x: 13, y: 21 });
    expect(resized(app('a'), 5, 99_999, true)).toMatchObject({ w: 24, h: 4000 });
    expect(turned(app('a'), 37, true).rotation).toBe(30);
    expect(turned(app('a'), 181, false).rotation).toBe(-179);
    expect(turned(app('a'), 360, true).rotation).toBeUndefined();
    expect(turned({ ...app('p'), tile: { kind: 'portal', paneId: 'w' } }, 45, true).rotation).toBeUndefined();
  });

  it('moves a tile in the layers', () => {
    const items = [app('a'), app('b'), app('c')];
    const order = (list: CanvasItem[]) => list.map(item => item.id).join('');
    expect(order(layered(items, 'a', 'front'))).toBe('bca');
    expect(order(layered(items, 'a', 'forward'))).toBe('bac');
    expect(order(layered(items, 'c', 'backward'))).toBe('acb');
    expect(order(layered(items, 'c', 'back'))).toBe('cab');
    expect(order(layered(items, 'zz', 'back'))).toBe('abc');
  });

  it('adds a tile centred on the place, inside the page, on top', () => {
    const next = added(EMPTY_CANVAS, DEFAULT_TEXT, { x: 400, y: 10 }, 412);
    expect(next?.items).toHaveLength(1);
    expect(next?.items[0]).toMatchObject({ x: 216, y: 0, w: 200, h: 48, tile: DEFAULT_TEXT });
    expect(defaultSize(DEFAULT_GLANCE, 412)).toEqual({ w: 380, h: 112 });
    expect(folderCells({ w: 176, h: 88 })).toEqual({ w: 2, h: 1, cellW: 88, cellH: 88 });
  });

  it('stores a canvas in the launcher data and refuses what the phone cannot show', () => {
    const text = { id: 't', x: 0, y: 0, w: 100, h: 40, rotation: 30, tile: DEFAULT_TEXT };
    expect(parseLauncherData({ 'canvas:c': { snap: true, items: [text] } }).canvases.c.items[0]).toEqual(text);
    expect(() => parseCanvas({ snap: true, items: [{ ...text, rotation: 30, tile: { kind: 'portal', paneId: 'w' } }] })).toThrow(InvalidDataError);
    expect(() => parseCanvas({ snap: true, items: [{ ...text, w: 10 }] })).toThrow(InvalidDataError);
    expect(() => parseCanvas({ snap: true, items: [{ ...text, tile: { ...DEFAULT_TEXT, text: '' } }] })).toThrow(InvalidDataError);
    expect(() => parseCanvas({ snap: true, items: [text, text] })).toThrow(InvalidDataError);
    expect(() => parseCanvas({ items: [] })).toThrow(InvalidDataError);
  });
});
