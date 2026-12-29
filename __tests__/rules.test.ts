import { RECENT_RULE as CONVERTER_RECENT_RULE, convertDynamicFolders } from '../bin/convert-dynamic-folders.mjs';
import { LAUNCHER_ORIGIN as CONVERTER_ORIGIN } from '../bin/convert-v1.mjs';
import { applyDrop } from '../web/launcher/src/drop';
import { addDynamic, packagesOn, resizeItem } from '../web/launcher/src/grid';
import { gridTarget } from '../web/launcher/src/grid/target';
import { metrics } from '../web/launcher/src/grid/metrics';
import { DEFAULT_GRID, parseGridPane, parseLauncherData, type GridItem } from '../web/launcher/src/model';
import type { AppEntry, AppUsage } from '../web/launcher/src/protocol';
import { missingAccess, ruleApps, type RuleFacts } from '../web/launcher/src/rules/match';
import { PRESETS, RECENT_RULE } from '../web/launcher/src/rules/presets';
import type { AppCondition, AppRule } from '../web/launcher/src/rules/rule';
import { parseTags, withAppTags } from '../web/launcher/src/rules/tags';

const DAY = 86_400_000;
const NOW = 100 * DAY;
const size = { columns: 4, rows: 4 };
const fail = (message: string): never => {
  throw new Error(message);
};

const app = (id: string, col: number, row: number): GridItem => ({ id, col, row, w: 1, h: 1, tile: { kind: 'app', packageName: id } });
const dynamic = (rule: AppRule = RECENT_RULE, col = 0, row = 0, w = 4, h = 1): GridItem => ({ id: 'd', col, row, w, h, tile: { kind: 'dynamic', name: 'Recent', rule, overflow: 'preview' } });
const entry = (packageName: string, extra: Partial<AppEntry> = {}): AppEntry => ({ packageName, label: packageName, icon: '', ownIcon: '', hidden: false, ...extra });
const use = (last: number, day = 0, week = 0, month = 0): AppUsage => ({ last, day, week, month });

function facts(apps: AppEntry[], extra: Partial<RuleFacts> = {}): RuleFacts {
  return {
    apps,
    recents: { access: true, apps: [], usage: {} },
    notifications: { access: true, counts: {} },
    onHome: new Set(),
    tags: {},
    now: NOW,
    ...extra,
  };
}

const rule = (conditions: AppCondition[], extra: Partial<AppRule> = {}): AppRule => ({ ...RECENT_RULE, conditions, sort: { by: 'name' }, ...extra });
const names = (list: AppEntry[]) => list.map(item => item.packageName);

describe('dynamic folder tile', () => {
  it('is stored with its rule, places no apps on the grid, and refuses a broken rule', () => {
    const stored = parseGridPane(JSON.parse(JSON.stringify({ items: [dynamic()] })));
    expect(stored.items[0].tile).toEqual({ kind: 'dynamic', name: 'Recent', rule: RECENT_RULE, overflow: 'preview' });
    expect(packagesOn(stored.items).size).toBe(0);
    const broken = (change: Record<string, unknown>) => ({ items: [{ ...dynamic(), tile: { ...dynamic().tile, rule: { ...RECENT_RULE, ...change } } }] });
    expect(() => parseGridPane(broken({ limit: 0 }))).toThrow('limit');
    expect(() => parseGridPane(broken({ conditions: [{ kind: 'used', days: 2 }] }))).toThrow('days');
    expect(() => parseGridPane(broken({ pinned: ['a'], exclude: ['a'] }))).toThrow('pins an app that it excludes');
    expect(() => parseGridPane(broken({ sort: { by: 'usage' } }))).toThrow('window');
  });

  it('is the only form of the recent apps: an old recent apps tile is a tile of an unknown kind', () => {
    expect(() => parseGridPane({ items: [{ id: 'r', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'recents', name: 'Recent' } }] })).not.toThrow();
  });

  it('adds a full row at the first free row, a shorter one when no row is free, and none on a full grid', () => {
    const added = addDynamic([app('a', 0, 0)], size, PRESETS[0]);
    expect(added?.at(-1)).toMatchObject({ col: 0, row: 1, w: 4, h: 1, tile: { kind: 'dynamic', name: 'Recent', rule: RECENT_RULE } });
    const crowded = [0, 1, 2, 3].map(row => app(`a${row}`, 0, row));
    expect(addDynamic(crowded, size, PRESETS[0])?.at(-1)).toMatchObject({ col: 1, w: 3 });
    const full = [0, 1, 2, 3].flatMap(row => [0, 1, 2, 3].map(col => app(`${col}-${row}`, col, row)));
    expect(addDynamic(full, size, PRESETS[0])).toBeNull();
  });

  it('resizes like a folder', () => {
    expect(resizeItem([dynamic()], 'd', 4, 2, size)?.[0]).toMatchObject({ w: 4, h: 2 });
    expect(resizeItem([dynamic()], 'd', 5, 1, size)).toBeNull();
  });

  it('pins an app that drops on it: the tile moves into the pinned apps; other tiles go back', () => {
    const layout = { items: [dynamic(), app('x', 0, 1)], dock: [] };
    const fromGrid = { from: 'grid', item: layout.items[1] } as const;
    const pinned = applyDrop(layout, fromGrid, { kind: 'merge', itemId: 'd' }, size, 4);
    expect(pinned?.items.map(item => item.id)).toEqual(['d']);
    expect(pinned?.items[0].tile).toMatchObject({ rule: { pinned: ['x'] } });
    // In the open folder the place does not count.
    expect(applyDrop(layout, fromGrid, { kind: 'folder', folderId: 'd', index: 3 }, size, 4)).toEqual(pinned);
    // A copy from the folder itself, of an app that it pins already, changes nothing.
    const again = { items: pinned?.items ?? [], dock: [] };
    expect(applyDrop(again, { from: 'list', entry: { id: 'c', tile: { kind: 'app', packageName: 'x' } } }, { kind: 'merge', itemId: 'd' }, size, 4)).toBe(again);
    const link = { from: 'list', entry: { id: 'l', tile: { kind: 'link', url: 'https://example.com', label: 'Example' } } } as const;
    expect(applyDrop(layout, link, { kind: 'merge', itemId: 'd' }, size, 4)).toBeNull();
  });

  it('takes a drop anywhere on its box, like a folder', () => {
    const layout = { items: [dynamic()], dock: [] };
    const m = metrics({ ...DEFAULT_GRID, ...size }, 400, 800, { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 });
    const x = { from: 'list', entry: { id: 'x', tile: { kind: 'app', packageName: 'x' } } } as const;
    const edge = { x: m.padX + m.cellW * 3 + 4, y: m.top + 4 };
    expect(gridTarget(m, layout, { ...DEFAULT_GRID, ...size }, x, { x: 0, y: 0 }, edge)).toEqual({ kind: 'merge', itemId: 'd' });
  });
});

describe('rule engine', () => {
  const apps = [entry('b'), entry('a'), entry('c', { hidden: true }), entry('d')];

  it('puts pinned apps first, leaves out excluded and hidden apps, and stops at the limit', () => {
    expect(names(ruleApps(rule([], { pinned: ['d', 'gone'] }), facts(apps)))).toEqual(['d', 'a', 'b']);
    expect(names(ruleApps(rule([], { exclude: ['a'] }), facts(apps)))).toEqual(['b', 'd']);
    expect(names(ruleApps(rule([], { hidden: true, limit: 2 }), facts(apps)))).toEqual(['a', 'b']);
    // A pinned app shows also when it is hidden or matches no condition.
    expect(names(ruleApps(rule([{ kind: 'label', text: 'zzz' }], { pinned: ['c'] }), facts(apps)))).toEqual(['c']);
  });

  it('combines conditions with all or any; no condition matches every app', () => {
    const both: AppCondition[] = [{ kind: 'label', text: 'A' }, { kind: 'package', text: 'b' }];
    expect(names(ruleApps(rule(both), facts(apps)))).toEqual([]);
    expect(names(ruleApps(rule(both, { match: 'any' }), facts(apps)))).toEqual(['a', 'b']);
    expect(names(ruleApps(rule([], { match: 'any' }), facts(apps)))).toEqual(['a', 'b', 'd']);
  });

  it('reads usage for "used" and the recent and usage orders, and says when usage access is missing', () => {
    const usage = { a: use(NOW - 4 * DAY, 0, 5, 50), b: use(NOW - DAY, 9, 9, 9), d: use(NOW - 2 * DAY, 1, 30, 30) };
    const known = facts(apps, { recents: { access: true, apps: [], usage } });
    expect(names(ruleApps(RECENT_RULE, known))).toEqual(['b', 'd']);
    expect(names(ruleApps(rule([], { sort: { by: 'usage', window: 'week' } }), known))).toEqual(['d', 'b', 'a']);
    expect(names(ruleApps(rule([], { sort: { by: 'usage', window: 'month' } }), known))).toEqual(['a', 'd', 'b']);
    expect(missingAccess(RECENT_RULE, facts(apps, { recents: { access: false, apps: [], usage: {} } }))).toEqual({ usage: true, notifications: false });
    expect(missingAccess(rule([{ kind: 'category', category: 'game' }]), facts(apps, { recents: { access: false, apps: [], usage: {} } }))).toEqual({ usage: false, notifications: false });
  });

  it('matches install and update times, categories (with the built-in ones), tags in any case, Home and notifications', () => {
    const list = [
      entry('new', { installed: NOW - DAY, updated: NOW - DAY, category: 'game' }),
      entry('updated', { installed: NOW - 50 * DAY, updated: NOW - 2 * DAY }),
      entry('com.whatsapp', { installed: NOW - 80 * DAY, updated: NOW - 80 * DAY }),
    ];
    const all = facts(list, { tags: { updated: ['Work'] }, onHome: new Set(['new']), notifications: { access: true, counts: { 'com.whatsapp': 2 } } });
    expect(names(ruleApps(rule([{ kind: 'installed', days: 7, updates: false }]), all))).toEqual(['new']);
    expect(names(ruleApps(rule([{ kind: 'installed', days: 7, updates: true }], { sort: { by: 'updated' } }), all))).toEqual(['new', 'updated']);
    expect(names(ruleApps(rule([{ kind: 'category', category: 'game' }]), all))).toEqual(['new']);
    expect(names(ruleApps(rule([{ kind: 'category', category: 'social' }]), all))).toEqual(['com.whatsapp']);
    expect(names(ruleApps(rule([{ kind: 'tag', tag: 'work' }]), all))).toEqual(['updated']);
    expect(names(ruleApps(rule([{ kind: 'notOnHome' }]), all))).toEqual(['com.whatsapp', 'updated']);
    expect(names(ruleApps(rule([{ kind: 'notifications' }]), all))).toEqual(['com.whatsapp']);
    expect(names(ruleApps(rule([], { sort: { by: 'installed' } }), all))).toEqual(['new', 'updated', 'com.whatsapp']);
  });

  it('keeps tags without a duplicate in any case, and drops an app without tags', () => {
    expect(() => parseTags({ a: ['Work', 'work'] }, 'tags', fail)).toThrow('twice');
    expect(() => parseTags({ a: [' work'] }, 'tags', fail)).toThrow('spaces');
    expect(withAppTags({ a: ['x'], b: ['y'] }, 'a', [])).toEqual({ b: ['y'] });
    expect(parseLauncherData({ tags: { a: ['Work'] } }).tags).toEqual({ a: ['Work'] });
  });
});

describe('convert-dynamic-folders', () => {
  const recents = { id: 'r1', col: 0, row: 2, w: 1, h: 1, tile: { kind: 'recents', name: 'Recent' }, gestures: { swipeUp: { kind: 'search' } } };
  const layout = {
    version: 2,
    panes: [],
    settings: {},
    appData: { [CONVERTER_ORIGIN]: { 'pane:home': { items: [app('a', 0, 0), recents] }, reflow: { columns: 6, rows: 7, panes: { home: [recents] }, dock: [] } } },
  };

  it('writes the same Recent rule as the phone', () => {
    expect(CONVERTER_RECENT_RULE).toEqual(RECENT_RULE);
  });

  it('turns each recent apps tile into a Recent dynamic folder with the same id, place and gestures, in the grids and the reflow base', () => {
    const converted = convertDynamicFolders(layout);
    const data = parseLauncherData(converted.appData[CONVERTER_ORIGIN]);
    const tile = { kind: 'dynamic', name: 'Recent', rule: RECENT_RULE, overflow: 'preview' };
    expect(data.panes.home.items[1]).toEqual({ ...recents, tile });
    expect(data.panes.home.items[0]).toEqual(app('a', 0, 0));
    expect(data.reflow?.panes.home[0]).toEqual({ ...recents, tile });
  });

  it('changes nothing without a recent apps tile, and refuses an unnamed one and a layout that is not version 2', () => {
    const converted = convertDynamicFolders(layout);
    expect(convertDynamicFolders(converted)).toBe(converted);
    expect(() => convertDynamicFolders({ ...layout, appData: { [CONVERTER_ORIGIN]: { 'pane:home': { items: [{ ...recents, tile: { kind: 'recents' } }] } } } })).toThrow('convert-2.6');
    expect(() => convertDynamicFolders({ version: 1 })).toThrow('not a version 2');
  });
});
