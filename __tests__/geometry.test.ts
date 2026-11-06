import { insideOverlay, overlayGeometry, overlayRows } from '../web/launcher/src/grid/overlayGeometry';
import { metrics } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID } from '../web/launcher/src/model';

const insets = (top: number) => ({ top, bottom: 24, left: 0, right: 0, ime: 0 });

describe('grid page geometry', () => {
  it('keeps the drop zones above the grid, so a drop on the top row never removes the app', () => {
    for (const top of [0, 24, 52]) {
      const m = metrics(DEFAULT_GRID, 411, 914, insets(top));
      expect(m.zoneH).toBeLessThanOrEqual(m.top);
      expect(m.zoneH).toBeGreaterThanOrEqual(48);
    }
  });

  it('ends the open folder below its rows of apps, so a drag below them leaves the folder', () => {
    const g = overlayGeometry(411, 914, insets(52), 54);
    expect(overlayRows(2, 0)).toBe(1);
    expect(overlayRows(14, 1)).toBe(1);
    expect(overlayRows(14, 0)).toBe(4);
    const belowOneRow = g.gridTop + g.slotH * 1.5;
    expect(insideOverlay(g, 1, g.left + 10, belowOneRow)).toBe(false);
    expect(insideOverlay(g, 4, g.left + 10, belowOneRow)).toBe(true);
    expect(insideOverlay(g, 1, g.left + 10, g.gridTop + 10)).toBe(true);
  });
});
