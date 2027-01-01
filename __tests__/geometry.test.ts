import { insideOverlay, overlayEdge, overlayGeometry, overlayIndex, overlayRows, overlaySlotAt } from '../web/launcher/src/grid/overlayGeometry';
import { metrics } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID } from '../web/launcher/src/model';

const insets = (top: number) => ({ top, bottom: 24, left: 0, right: 0, ime: 0, dots: 0 });

describe('grid page geometry', () => {
  it('ends the dock, or the last row, above the page dots that float over the bottom', () => {
    const withDots = metrics(DEFAULT_GRID, 412, 915, { ...insets(24), dots: 28 });
    expect(withDots.dockTop + withDots.dockH).toBe(915 - 24 - 28);
    const noDock = metrics({ ...DEFAULT_GRID, dockEnabled: false }, 412, 915, { ...insets(24), dots: 28 });
    expect(noDock.top + noDock.cellH * DEFAULT_GRID.rows).toBeCloseTo(915 - 24 - 28);
    const noDots = metrics(DEFAULT_GRID, 412, 915, insets(24));
    expect(noDots.dockTop + noDots.dockH).toBe(915 - 24 - 6);
  });

  it('keeps the drop zones above the grid, so a drop on the top row never removes the app', () => {
    for (const top of [0, 24, 52]) {
      const m = metrics(DEFAULT_GRID, 411, 914, insets(top));
      expect(m.zoneH).toBeLessThanOrEqual(m.top);
      expect(m.zoneH).toBeGreaterThanOrEqual(48);
    }
  });

  it('ends the open folder below its rows of apps, so a drag below them leaves the folder', () => {
    const g = overlayGeometry(411, 914, insets(52), 54, 3);
    expect(overlayRows(g, 2, 0)).toBe(1);
    expect(overlayRows(g, 14, 1)).toBe(1);
    expect(overlayRows(g, 14, 0)).toBe(4);
    const belowOneRow = g.gridTop + g.slotH * 1.5;
    expect(insideOverlay(g, 1, g.left + 10, belowOneRow)).toBe(false);
    expect(insideOverlay(g, 4, g.left + 10, belowOneRow)).toBe(true);
    expect(insideOverlay(g, 1, g.left + 10, g.gridTop + 10)).toBe(true);
  });

  it('lays out the open folder in the columns of its style, 12 or 16 tiles a page (R85)', () => {
    const four = overlayGeometry(411, 914, insets(52), 54, 4);
    expect(four.perPage).toBe(16);
    expect(overlayRows(four, 5, 0)).toBe(2);
    expect(overlayIndex(four, 1, 40, four.left + four.slotW * 3 + 1, four.gridTop + 1)).toBe(19);
    expect(overlaySlotAt(four, 17).x).toBe(four.gridW + four.slotW);
    expect(four.left + four.gridW).toBeLessThanOrEqual(411);
  });

  it('shows only the rows of the open folder that fit a low screen, so no tile is out of reach', () => {
    for (const [width, height] of [[320, 568], [915, 412]]) {
      const low = overlayGeometry(width, height, insets(24), 54, 3);
      expect(low.gridTop + low.slotH * low.rows).toBeLessThan(height);
      expect(low.perPage).toBe(low.rows * 3);
    }
  });

  it('turns the open folder page only at the side edges of its rows', () => {
    const g = overlayGeometry(411, 914, insets(52), 54, 3);
    const middle = g.gridTop + g.slotH * 2;
    expect(overlayEdge(g, g.left + 4, middle)).toBe(-1);
    expect(overlayEdge(g, g.left + g.gridW - 4, middle)).toBe(1);
    expect(overlayEdge(g, g.left + g.gridW / 2, middle)).toBe(0);
    expect(overlayEdge(g, g.left + 4, g.titleTop)).toBe(0);
  });
});
