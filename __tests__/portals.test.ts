import { newAndroidWidgetPane, type Config } from '../src/config';
import { withPortalOnHome } from '../src/portals';
import { seedConfig } from '../src/seed';
import { addPortal, portalSize } from '../web/launcher/src/grid';
import { metrics, portalBox, tileShape } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID, InvalidDataError, parseGridPane, parseLauncherData, type GridItem } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

/** Portals (README R68): the tile in the layout, where a new one goes, and the box that the pane fills. */
describe('portals', () => {
  const size = { columns: 5, rows: 7 };
  const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: `sample.${id}` } });

  it('reads a portal tile of any size, with or without its name', () => {
    const items = [
      { id: 'p1', col: 0, row: 0, w: 4, h: 2, tile: { kind: 'portal', paneId: 'widgets' } },
      { id: 'p2', col: 0, row: 2, w: 1, h: 1, tile: { kind: 'portal', paneId: 'site', showName: true } },
    ];
    expect(parseGridPane({ items }).items.map(item => item.tile)).toEqual([
      { kind: 'portal', paneId: 'widgets' },
      { kind: 'portal', paneId: 'site', showName: true },
    ]);
    for (const tile of [{ kind: 'portal' }, { kind: 'portal', paneId: '' }, { kind: 'portal', paneId: 'x'.repeat(101) }, { kind: 'portal', paneId: 'w', showName: false }]) {
      expect(() => parseGridPane({ items: [{ id: 'p', col: 0, row: 0, w: 2, h: 2, tile }] })).toThrow(InvalidDataError);
    }
  });

  it('adds a portal of 4 × 2 at the pressed cell, else at the nearest free place, else smaller', () => {
    expect(portalSize(size)).toEqual({ w: 4, h: 2 });
    const at = addPortal([], size, 'widgets', { col: 0, row: 3 });
    expect(at?.[0]).toEqual(expect.objectContaining({ col: 0, row: 3, w: 4, h: 2, tile: { kind: 'portal', paneId: 'widgets' } }));
    // A press near the right edge keeps the portal inside the grid.
    expect(addPortal([], size, 'widgets', { col: 4, row: 6 })?.[0]).toEqual(expect.objectContaining({ col: 1, row: 5 }));
    // An app in the way: the nearest free place.
    expect(addPortal([app('a', 1, 3)], size, 'widgets', { col: 0, row: 3 })?.[1]).toEqual(expect.objectContaining({ w: 4, h: 2, col: 0, row: 4 }));
    // A full grid but one cell: a portal of one cell there.
    const full = Array.from({ length: 35 }, (_, index) => app(`a${index}`, index % 5, Math.floor(index / 5))).filter(item => !(item.col === 2 && item.row === 2));
    expect(addPortal(full, size, 'widgets', { col: 0, row: 0 })?.at(-1)).toEqual(expect.objectContaining({ col: 2, row: 2, w: 1, h: 1 }));
    expect(addPortal([...full, app('last', 2, 2)], size, 'widgets', { col: 0, row: 0 })).toBeNull();
  });

  it('fills its cells less the tile padding and the name line, with a folder corner', () => {
    const m = metrics(DEFAULT_GRID, 412, 915, { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 });
    const cells = { x: 8, y: 48, width: 4 * m.cellW, height: 2 * m.cellH };
    const box = portalBox(cells, m, DEFAULT_GRID, false);
    expect(box).toEqual(expect.objectContaining({ x: 12, y: 52, width: cells.width - 8, height: cells.height - 8 }));
    expect(box.radius).toBeGreaterThan(0);
    expect(portalBox(cells, m, DEFAULT_GRID, true).height).toBe(cells.height - 8 - 19);
    // The ghost, the drop place and the resize frame take the same box.
    expect(tileShape(m, DEFAULT_GRID, cells, { kind: 'portal', paneId: 'w' })).toEqual(box);
  });

  it('puts a pane on Home as a portal, and says why it cannot', () => {
    const seeded = seedConfig([]);
    const config: Config = { ...seeded, panes: [...seeded.panes, newAndroidWidgetPane(null, 'widgets')] };
    const result = withPortalOnHome(config, 'widgets');
    if (result.kind !== 'ok') {
      throw new Error(result.message);
    }
    const home = config.panes.find(pane => pane.at?.x === 0 && pane.at.y === 0);
    const items = parseLauncherData(result.config.appData[LAUNCHER_ORIGIN]).panes[home?.id ?? '']?.items ?? [];
    expect(items.filter(item => item.tile.kind === 'portal')).toEqual([expect.objectContaining({ tile: { kind: 'portal', paneId: 'widgets' } })]);
    // A newer Florb can keep more in the pane than its items.
    const homeKey = `pane:${home?.id}`;
    const stored = config.appData[LAUNCHER_ORIGIN];
    const newer = { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: { ...stored, [homeKey]: { items: [], later: { a: 1 } } } } };
    const kept = withPortalOnHome(newer, 'widgets');
    expect(kept.kind === 'ok' && kept.config.appData[LAUNCHER_ORIGIN][homeKey]).toEqual({ items: [expect.anything()], later: { a: 1 } });
    expect(withPortalOnHome(config, 'gone')).toEqual({ kind: 'problem', message: 'The layout has no such pane.' });
    expect(withPortalOnHome(config, home?.id ?? '').kind).toBe('problem');
  });
});
