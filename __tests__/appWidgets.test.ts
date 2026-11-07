import { convertWidgetGrid } from '../bin/convert-widget-grid.mjs';
import { APP_WIDGETS_LIMIT, DEFAULT_APP_WIDGET_GRID, cellMetrics, isProviderName, placeItem, providerLabel, resizeGrid, resizeRect, type AppWidgetGrid, type AppWidgetItem } from '../src/appWidgetGrid';
import { isAndroidWidgetPane, isLauncherPane, isSitePane, launcherPaneKind, newAndroidWidgetPane, parseConfig, validateConfig } from '../src/config';
import { seedConfig } from '../src/seed';

const clock = 'com.google.android.deskclock/com.android.alarmclock.DigitalAppWidgetProvider';
const calendar = 'com.android.calendar/.widget.CalendarAppWidgetProvider';

const box = (id: string, col: number, row: number, w: number, h: number, widgets: string[] = [clock]): AppWidgetItem => ({ id, col, row, w, h, widgets });
const grid = (items: AppWidgetItem[], change: Partial<AppWidgetGrid> = {}): AppWidgetGrid => ({ ...DEFAULT_APP_WIDGET_GRID, items, ...change });

describe('Android widget panes (README R44, R59)', () => {
  const config = seedConfig([]);
  const withPane = (appWidgets: unknown) => JSON.stringify({ ...config, panes: [...config.panes, { id: 'aw', at: { x: 9, y: 9 }, label: 'Widgets', appWidgets }] });
  const parsed = (appWidgets: unknown) => {
    const pane = parseConfig(withPane(appWidgets)).panes.find(candidate => candidate.id === 'aw');
    return pane !== undefined && isAndroidWidgetPane(pane) ? pane : null;
  };

  it('keeps the grid, the places and the stacks, and is no website', () => {
    const value = grid([box('a', 0, 0, 4, 2, [clock, calendar]), { ...box('b', 1, 2, 2, 3), padding: true, radius: 12 }], { rows: 9, screenRows: 6 });
    const pane = parsed(value);
    expect(pane?.appWidgets).toEqual(value);
    expect(pane !== null && [isSitePane(pane), isLauncherPane(pane), launcherPaneKind(pane)]).toEqual([false, false, null]);
  });

  it('refuses boxes that leave the grid, cover another box or share an id', () => {
    expect(() => parsed(grid([box('a', 3, 0, 2, 1)]))).toThrow('items[0].w');
    expect(() => parsed(grid([box('a', 0, 5, 1, 2)]))).toThrow('items[0].h');
    expect(() => parsed(grid([box('a', 0, 0, 2, 2), box('b', 1, 1, 1, 1)]))).toThrow('items[1] covers another box');
    expect(() => parsed(grid([box('a', 0, 0, 1, 1), box('a', 1, 1, 1, 1)]))).toThrow('items[1].id is not unique');
  });

  it('refuses bad fields, too many boxes and stacks, and the old column', () => {
    expect(() => parsed(grid([], { screenRows: 7 }))).toThrow('screenRows');
    expect(() => parsed(grid([], { columns: 13 }))).toThrow('columns');
    expect(() => parsed({ ...grid([]), extra: 1 })).toThrow('has no extra');
    expect(() => parsed(grid([box('a', 0, 0, 1, 1, ['com.example'])]))).toThrow('widgets[0]');
    expect(() => parsed(grid([box('a', 0, 0, 1, 1, [])]))).toThrow('items[0].widgets');
    expect(() => parsed(grid([box('a', 0, 0, 1, 1, Array.from({ length: 7 }, () => clock))]))).toThrow('items[0].widgets');
    const many = Array.from({ length: APP_WIDGETS_LIMIT + 1 }, (_, index) => box(`b${index}`, index % 4, Math.floor(index / 4), 1, 1));
    expect(() => parsed(grid(many, { rows: 6 }))).toThrow(`at most ${APP_WIDGETS_LIMIT} boxes`);
    expect(() => parsed([clock])).toThrow('convert-widget-grid');
  });

  it('accepts only package/class names', () => {
    for (const bad of ['', 'a', '/b', 'a/', 'a/b/c', 'a b/c', 'a/b;c', `a/${'b'.repeat(300)}`]) {
      expect([bad, isProviderName(bad)]).toEqual([bad, false]);
    }
    expect(isProviderName(calendar)).toBe(true);
    expect(providerLabel('com.example/.Widget$Inner')).toBe('example · Inner');
    expect(providerLabel(clock)).toBe('deskclock · Digital');
    expect(providerLabel('a.b/.WidgetProvider')).toBe('b · Widget');
  });

  it('starts as an empty default grid', () => {
    const pane = newAndroidWidgetPane({ x: 1, y: 1 }, 'id');
    expect(parsed(pane.appWidgets)?.appWidgets).toEqual(DEFAULT_APP_WIDGET_GRID);
  });
});

describe('moving, resizing and grid changes', () => {
  it('places a box only on free cells inside the grid', () => {
    const value = grid([box('a', 0, 0, 2, 2), box('b', 2, 0, 2, 2)]);
    expect(placeItem(value, 'a', { col: 0, row: 2, w: 4, h: 2 })?.items[0]).toEqual(box('a', 0, 2, 4, 2));
    expect(placeItem(value, 'a', { col: 1, row: 0, w: 2, h: 2 })).toBeNull();
    expect(placeItem(value, 'a', { col: 3, row: 0, w: 2, h: 1 })).toBeNull();
    expect(placeItem(value, 'missing', { col: 0, row: 4, w: 1, h: 1 })).toBeNull();
  });

  it('keeps boxes that fit a smaller grid and moves the others to free places, in layout order', () => {
    const value = grid([box('a', 0, 0, 2, 2), box('b', 3, 0, 1, 2), box('c', 0, 4, 2, 2)]);
    const smaller = resizeGrid(value, 3, 4);
    expect(smaller?.items).toEqual([box('a', 0, 0, 2, 2), box('b', 2, 0, 1, 2), box('c', 0, 2, 2, 2)]);
    expect(smaller?.screenRows).toBe(4);
    expect(resizeGrid(value, 2, 4)).toBeNull();
  });
});

describe('the editor grid', () => {
  const size = { columns: 4, rows: 6 };
  const edges = (left: boolean, top: boolean, right: boolean, bottom: boolean) => ({ left, top, right, bottom });

  it('moves only the held edges, keeps one cell and stays inside the grid', () => {
    const rect = { col: 1, row: 1, w: 2, h: 2 };
    expect(resizeRect(rect, edges(false, false, true, true), 5, 1, size)).toEqual({ col: 1, row: 1, w: 3, h: 3 });
    expect(resizeRect(rect, edges(true, false, false, false), -4, 0, size)).toEqual({ col: 0, row: 1, w: 3, h: 2 });
    expect(resizeRect(rect, edges(true, true, false, false), 3, 3, size)).toEqual({ col: 2, row: 2, w: 1, h: 1 });
  });

  it('has the cells of the phone (AppWidgetGrid.Metrics)', () => {
    // The same numbers as AppWidgetGridTest: a viewport of 440 × 776 with gaps and margins of 8.
    const m = cellMetrics(440, 776, { columns: 4, screenRows: 6, gap: 8, margin: 8 }, 1);
    expect([m.cellW, m.cellH, m.height(8)]).toEqual([100, 120, 776 + 2 * 128]);
    expect(m.box({ col: 1, row: 0, w: 2, h: 2 })).toEqual({ x: 116, y: 8, width: 208, height: 248 });
  });
});

describe('convert-widget-grid', () => {
  it('turns each old column into a grid of full-width boxes that validates', () => {
    const base = seedConfig([]);
    const old = { ...base, panes: [...base.panes, { id: 'aw', at: { x: 7, y: 7 }, label: 'Widgets', appWidgets: [clock, calendar, clock, calendar] }, { id: 'empty', at: { x: 8, y: 7 }, label: 'Widgets', appWidgets: [] }] };
    const converted = convertWidgetGrid(old);
    const pane = validateConfig(converted).panes.find(candidate => candidate.id === 'aw');
    expect(pane !== undefined && isAndroidWidgetPane(pane) && pane.appWidgets).toEqual(
      grid([box('w1', 0, 0, 4, 2), box('w2', 0, 2, 4, 2, [calendar]), box('w3', 0, 4, 4, 2), box('w4', 0, 6, 4, 2, [calendar])], { rows: 8 }),
    );
    const empty = validateConfig(converted).panes.find(candidate => candidate.id === 'empty');
    expect(empty !== undefined && isAndroidWidgetPane(empty) && empty.appWidgets).toEqual(DEFAULT_APP_WIDGET_GRID);
    expect(convertWidgetGrid(converted)).toBe(converted);
  });
});
