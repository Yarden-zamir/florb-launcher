import { DEFAULT_GLOBAL_GESTURES, type Action } from '../web/launcher/src/actions';
import { applyDrop } from '../web/launcher/src/drop';
import { focusOf, toFocusJson, withMode } from '../web/launcher/src/focus';
import { withoutApps } from '../web/launcher/src/goneApps';
import { DEFAULT_GRID, KEYS, parseLauncherData, toJson, type CanvasTile, type LauncherData } from '../web/launcher/src/model';
import type { Json } from '../web/launcher/src/protocol';
import { gridSettingsEntries } from '../web/launcher/src/reflow';
import type { ContextConditionKind } from '../web/launcher/src/rules/context';
import type { AppConditionKind, AppSort } from '../web/launcher/src/rules/rule';
import { DEFAULT_SWIPES, SEARCH_SETTINGS_KEY, parseSearchSettings, toStored } from '../web/launcher/src/search/settings';

type Kinds<K extends string> = Record<K, object>;

// One of every kind. A new kind does not compile until it is here, so the walk below reaches it too.
const ACTIONS: Kinds<'app' | 'shortcut' | 'folder' | 'pane' | 'miniPane' | 'search'> & Partial<Kinds<Action['kind']>> = {
  app: { packageName: 'a.a' },
  shortcut: { packageName: 'a.a', shortcutId: 's', label: 'S' },
  folder: { itemId: 'f' },
  pane: { paneId: 'home' },
  miniPane: { paneId: 'home', width: 300, height: 400 },
  search: {},
};
const APP_CONDITIONS: Kinds<AppConditionKind> = {
  used: { days: 3 },
  installed: { days: 7, updates: true },
  category: { category: 'game' },
  tag: { tag: 't' },
  label: { text: 'a' },
  package: { text: 'a' },
  notOnHome: {},
  notifications: {},
};
const SORTS: Record<AppSort['by'], object> = { recent: {}, usage: { window: 'day' }, name: {}, installed: {}, updated: {} };
const CONTEXT_CONDITIONS: Kinds<ContextConditionKind> = { time: { from: 1, to: 2, days: [1] }, wifi: { ssid: 'w' }, bluetooth: { name: 'b' }, charging: {}, headphones: {} };
const listOf = (kinds: object) => Object.entries(kinds).map(([kind, fields]) => ({ kind, ...fields }));

const app = (packageName: string) => ({ kind: 'app', packageName });
const style = { corner: 'circle' };
const TILES: Kinds<Exclude<CanvasTile['kind'], 'text'>> = {
  app: { packageName: 'a.a' },
  shortcut: { packageName: 'b.b', shortcutId: 's', label: 'S' },
  contact: { lookupKey: 'k', label: 'K', detail: { kind: 'phone', label: 'Mobile', index: 0, action: 'call' } },
  link: { url: 'https://example.com/', label: 'L', icon: 'https://example.com/i.png' },
  unknown: { face: 'round', hands: { hour: '#ffffff' } },
  folder: { name: 'F', overflow: 'preview', style, tiles: [{ id: 'f1', tile: app('b.b') }, { id: 'f2', tile: { kind: 'clock' } }] },
  dynamic: { name: 'D', overflow: 'preview', style, rule: { match: 'all', conditions: listOf(APP_CONDITIONS), exclude: [], pinned: [], hidden: false, sort: { by: 'recent' }, limit: 20 } },
  widget: { widget: { html: '<p>', hosts: ['a.example'] } },
  portal: { paneId: 'other', showName: true },
  glance: { lines: 1, units: 'celsius' },
};
/** `unknown` is the kind that this version gives to such a tile, never a stored one: a newer Florb has its own name. */
const tiles = listOf(TILES).map(tile => (tile.kind === 'unknown' ? { ...tile, kind: 'clock' } : tile));
const items = tiles.map((tile, index) => ({ id: `i${index}`, col: index % 5, row: Math.floor(index / 5), w: 1, h: 1, tile }));
const gestureItems = listOf(ACTIONS).map((action, index) => ({ id: `g${index}`, col: index % 5, row: 2 + Math.floor(index / 5), w: 1, h: 1, tile: app('g.g'), gestures: { tap: action } }));
const sortItems = Object.entries(SORTS).map(([by, fields], index) => ({ id: `s${index}`, col: index, row: 4, w: 1, h: 1, tile: { ...tiles.find(tile => tile.kind === 'dynamic'), rule: { match: 'any', conditions: [], exclude: [], pinned: [], hidden: true, limit: 9, sort: { by, ...fields } } } }));
const dock = [{ id: 'k', tile: app('c.c'), gestures: { swipeUp: { kind: 'search' } } }];
const pane = { items: [...items, ...gestureItems, ...sortItems] };
const known = {
  grid: { ...DEFAULT_GRID, folderStyle: style, dynamicStyle: style },
  drawer: { columns: 5 },
  dock,
  gestures: DEFAULT_GLOBAL_GESTURES,
  'pane:home': pane,
  'pane:other': { items: [{ id: 'o', col: 0, row: 0, w: 1, h: 1, tile: app('a.a') }] },
  'canvas:c': { snap: true, items: [...tiles, { kind: 'text', text: 'T', size: 20, bold: true, align: 'start' }].map((tile, index) => ({ id: `c${index}`, x: 0, y: 0, w: 80, h: 80, tile })) },
  reflow: { columns: 5, rows: 7, panes: { home: items }, dock },
  focus: {
    modes: [
      {
        id: 'm',
        name: 'M',
        panes: { home: { x: 0, y: 0 } },
        grids: { other: { hide: [], swap: { o: app('d.d') } } },
        dock,
        pageDots: { shown: true, holdMs: 500 },
        hideApps: [],
        when: { match: 'any', conditions: listOf(CONTEXT_CONDITIONS) },
      },
    ],
    automations: [{ id: 'a', name: 'A', when: { match: 'all', conditions: [{ kind: 'charging' }] }, then: 'florb://action/search' }],
  },
  [SEARCH_SETTINGS_KEY]: { off: ['web'], max: { apps: 3 }, engine: { kind: 'kagi' }, recents: { keep: 5 }, handlers: { defaults: { call: 'c.c' }, blocked: { message: ['m.m'] }, hidden: [] }, swipes: DEFAULT_SWIPES },
};

/** These objects have ids as their keys, so another key is another entry, not a new field. */
const MAPS = ['panes', 'grids', 'swap'];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` from a newer Florb: a field that this version does not know in every object. */
function newer(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    return value.map(entry => newer(entry));
  }
  if (!isObject(value)) {
    return value;
  }
  const fields = Object.fromEntries(Object.entries(value).map(([name, part]) => [name, newer(part, name)]));
  return MAPS.includes(key) ? fields : { ...fields, later: { deep: [1, null] } };
}

/** The places of `before` whose new field is not in `after`. */
function lost(before: unknown, after: unknown, at = ''): string[] {
  if (Array.isArray(before)) {
    return before.flatMap((entry, index) => lost(entry, Array.isArray(after) ? after[index] : undefined, `${at}[${index}]`));
  }
  if (!isObject(before)) {
    return [];
  }
  const other = isObject(after) ? after : {};
  return Object.entries(before).flatMap(([name, part]) => (name === 'later' ? (JSON.stringify(other.later) === JSON.stringify(part) ? [] : [at]) : lost(part, other[name], at === '' ? name : `${at}.${name}`)));
}

const DATA = Object.fromEntries(Object.entries(known).map(([key, value]) => [key, newer(value)])) as Record<string, Json>;

/** Every key as the pages write it. */
function written(data: LauncherData, stored: Record<string, Json> = DATA): Record<string, Json> {
  const panes = Object.entries(data.panes).map(([id, value]) => [KEYS.pane(id), toJson(value)]);
  const canvases = Object.entries(data.canvases).map(([id, value]) => [KEYS.canvas(id), toJson(value)]);
  return JSON.parse(
    JSON.stringify({
      ...Object.fromEntries([...panes, ...canvases]),
      grid: toJson(data.grid),
      drawer: toJson(data.drawer),
      dock: toJson(data.dock),
      gestures: toJson(data.gestures),
      reflow: data.reflow === null ? null : toJson(data.reflow),
      focus: toFocusJson(focusOf(stored)),
      [SEARCH_SETTINGS_KEY]: toStored(parseSearchSettings(stored[SEARCH_SETTINGS_KEY])),
    }),
  );
}

const data = parseLauncherData(DATA);
const size = { columns: 5, rows: 7 };

describe('fields and tiles of a newer version', () => {
  it('stay at every level through a read and a write', () => {
    expect(lost(DATA, written(data))).toEqual([]);
    expect(written(data)).toEqual(DATA);
  });

  it('stay on every other grid while a focus mode is on', () => {
    const [mode] = focusOf(DATA).modes;
    const shown = withMode(data, mode);
    expect(lost(DATA['pane:home'], toJson(shown.panes.home))).toEqual([]);
    expect(shown.panes.other).toMatchObject({ later: { deep: [1, null] } });
  });

  it('stay when search settings change', () => {
    const settings = parseSearchSettings(DATA[SEARCH_SETTINGS_KEY]);
    const changes = [{ off: new Set() }, { engine: { kind: 'google' } }, { recents: { keep: 1, record: false } }, { handlers: { defaults: {}, blocked: {}, hidden: ['x.x'] } }, { swipes: { ...DEFAULT_SWIPES, app: { right: null, left: 'open' } } }, { max: { ...settings.max, apps: 1 } }];
    for (const change of changes) {
      expect(lost(DATA[SEARCH_SETTINGS_KEY], toStored({ ...settings, ...change } as typeof settings))).toEqual([]);
    }
  });

  it('stay when a tile moves into a folder, and when the grid gets fewer columns and back', () => {
    const home = data.panes.home.items;
    const folder = home.find(item => item.tile.kind === 'folder')?.id ?? '';
    const moved = applyDrop({ items: home, dock: data.dock }, { from: 'grid', item: home[0] }, { kind: 'merge', itemId: folder }, size, 5);
    const entries = moved?.items.find(item => item.id === folder)?.tile;
    const before = (DATA['pane:home'] as { items: Array<Record<string, Json>> }).items[0];
    expect(lost({ ...before, gestures: null }, entries?.kind === 'folder' ? entries.tiles.at(-1) : null)).toEqual([]);
    const base = { ...DATA, reflow: undefined } as unknown as Record<string, Json>;
    const fewer = JSON.parse(JSON.stringify(gridSettingsEntries(parseLauncherData(base), { ...data.grid, columns: 4 }, 'home')));
    const back = gridSettingsEntries(parseLauncherData({ ...base, ...fewer }), data.grid, 'home');
    for (const key of ['grid', 'dock', 'pane:home', 'pane:other']) {
      expect(JSON.parse(JSON.stringify(back[key]))).toEqual(DATA[key]);
    }
  });

  it('stay when the tiles of an uninstalled app go', () => {
    const { before, after } = withoutApps(DATA, new Set(['c.c'])) ?? { before: {}, after: {} };
    expect(Object.keys(after).sort()).toEqual(['dock', 'focus', 'reflow']);
    const focus = before.focus as { modes: object[] };
    expect(lost({ ...focus, modes: [{ ...focus.modes[0], dock: [] }] }, after.focus)).toEqual([]);
    expect(lost({ ...(before.reflow as object), dock: [] }, after.reflow)).toEqual([]);
  });

  it('a tile of an unknown kind goes nowhere that may not take it', () => {
    const large = { ...data.panes.home.items[4], w: 2, h: 2, col: 1, row: 5 };
    const [first] = data.panes.home.items;
    const layout = { items: [first, large, ...data.panes.home.items.filter(item => item.tile.kind === 'folder')], dock: data.dock };
    const folder = layout.items[2].id;
    const source = { from: 'grid', item: large } as const;
    expect(applyDrop(layout, source, { kind: 'merge', itemId: folder }, size, 5)).toBeNull();
    expect(applyDrop(layout, source, { kind: 'dock', index: 0 }, size, 5)).toBeNull();
    expect(applyDrop(layout, { from: 'grid', item: first }, { kind: 'merge', itemId: large.id }, size, 5)).toBeNull();
    expect(applyDrop(layout, source, { kind: 'cell', col: 3, row: 3 }, size, 5)?.items.find(item => item.id === large.id)).toMatchObject({ col: 3, row: 3, w: 2, h: 2 });
  });

  it('a known field that is broken still refuses the data', () => {
    expect(() => parseLauncherData({ grid: { ...DEFAULT_GRID, iconShape: 'star' } as unknown as Json })).toThrow('iconShape');
  });
});
