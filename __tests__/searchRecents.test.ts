import { addTile, resizeItem } from '../web/launcher/src/grid';
import { parseItem, type GridItem } from '../web/launcher/src/model';
import { isHttpsAddress, parseProviderItems, type AppEntry } from '../web/launcher/src/protocol';
import { RECENT_RESULTS_LIMIT, forget, parseRecentResults, recentKey, recentOf, remember, resultOf, type RecentResult } from '../web/launcher/src/search/recents';
import { webSearchAddress } from '../web/launcher/src/search/settings';
import { detailResult, type SearchResult } from '../web/launcher/src/search/results';
import { tileOf } from '../web/launcher/src/search/tile';

const camera: AppEntry = { label: 'Camera', packageName: 'com.example.camera', icon: '', ownIcon: '', hidden: false };
const apps = new Map([[camera.packageName, camera]]);
const results: Record<string, SearchResult> = {
  app: { kind: 'app', key: 'app:com.example.camera', app: camera },
  shortcut: { kind: 'shortcut', key: 'shortcut:com.example.camera/selfie', app: camera, shortcut: { packageName: camera.packageName, id: 'selfie', label: 'Selfie' } },
  contact: { kind: 'contact', key: 'contact:0r1', contact: { key: '0r1', name: 'Dana Levi', details: [] }, shortcuts: [] },
  web: { kind: 'web', key: 'web', query: 'pizza near me' },
  provider: {
    kind: 'provider',
    key: 'provider:groceries/milk',
    paneId: 'groceries',
    providerName: 'Groceries',
    providerIcon: 'https://g.example/icon.png',
    item: { id: 'milk', title: 'Milk', url: 'https://g.example/list#milk' },
  },
  calc: { kind: 'calc', key: 'calc', title: '2+2', value: '4' },
  detail: detailResult({ key: '0r1', name: 'Dana Levi' }, { kind: 'phone', label: 'Mobile', index: 0, value: '+972 54-123-4567', primary: true, apps: [] }, 'message'),
  event: { kind: 'event', key: 'event:7', event: { id: 7, title: 'Dentist', begin: 1_700_000_000_000, end: 1_700_003_600_000, allDay: false, location: 'Dizengoff 50' } },
  setting: { kind: 'setting', key: 'setting:wifi', setting: { id: 'wifi', title: 'Wi-Fi', target: { kind: 'android', page: 'wifi' } } },
  quick: { kind: 'quick', key: 'quick:call:0541234567', action: 'call', value: '0541234567' },
};

describe('recent search results (R45)', () => {
  it('keeps every kind but sums and units, and shows each again with the same key', () => {
    for (const [kind, result] of Object.entries(results)) {
      const recent = recentOf(result);
      if (kind === 'calc') {
        expect(recent).toBeNull();
        continue;
      }
      expect(recent).not.toBeNull();
      const again = resultOf(recent as RecentResult, apps);
      expect(again?.kind).toBe(result.kind);
      expect(again?.key).toBe(recentKey(recent as RecentResult));
    }
  });

  it('puts an opened result first, keeps one entry per result, and stops at the limit', () => {
    const app = recentOf(results.app) as RecentResult;
    const web = recentOf(results.web) as RecentResult;
    expect(remember(remember([app], web), app).map(recentKey)).toEqual([recentKey(app), recentKey(web)]);
    const many = Array.from({ length: RECENT_RESULTS_LIMIT + 5 }, (_, index): RecentResult => ({ kind: 'web', query: `q${index}` })).reduce<RecentResult[]>(remember, []);
    expect(many).toHaveLength(RECENT_RESULTS_LIMIT);
    expect(many[0]).toEqual({ kind: 'web', query: `q${RECENT_RESULTS_LIMIT + 4}` });
    expect(forget(many, 'web:q44').map(recentKey)).not.toContain('web:q44');
  });

  it('hides an entry whose app is gone', () => {
    expect(resultOf(recentOf(results.shortcut) as RecentResult, new Map())).toBeNull();
  });

  it('reads back what it stores, and refuses a broken list', () => {
    const list = Object.values(results).flatMap(result => recentOf(result) ?? []);
    expect(parseRecentResults(JSON.parse(JSON.stringify(list)))).toEqual(list);
    expect(() => parseRecentResults([{ kind: 'app', packageName: 'no' }])).toThrow(TypeError);
    expect(() => parseRecentResults([{ kind: 'calc' }])).toThrow(TypeError);
    expect(() => parseRecentResults([list[0], list[0]])).toThrow(TypeError);
    expect(() => parseRecentResults([{ ...list[4], providerIcon: 'http://x.example/i.png' }])).toThrow(TypeError);
  });
});

describe('Add to Home from search (R47)', () => {
  it('makes a tile of every result that has one, which the stored grid accepts', () => {
    expect(tileOf(results.app)).toEqual({ kind: 'app', packageName: camera.packageName });
    expect(tileOf(results.shortcut)).toEqual({ kind: 'shortcut', packageName: camera.packageName, shortcutId: 'selfie', label: 'Selfie' });
    expect(tileOf(results.contact)).toEqual({ kind: 'contact', lookupKey: '0r1', label: 'Dana Levi' });
    expect(tileOf(results.web)).toEqual({ kind: 'link', url: webSearchAddress('pizza near me'), label: 'pizza near me' });
    expect(tileOf(results.provider)).toEqual({ kind: 'link', url: 'https://g.example/list#milk', label: 'Milk' });
    expect(tileOf(results.calc)).toBeNull();
    expect(tileOf({ ...results.provider, item: { id: 'x', title: 'X' } } as SearchResult)).toBeNull();
    for (const result of Object.values(results)) {
      const tile = tileOf(result);
      if (tile !== null) {
        const [item] = addTile([], tile, { columns: 4, rows: 4 }) as GridItem[];
        expect(parseItem(JSON.parse(JSON.stringify(item)), 'item')).toEqual(item);
        expect(resizeItem([item], item.id, 2, 1, { columns: 4, rows: 4 })).toBeNull();
      }
    }
  });

  it('never makes a tile that breaks the grid: a long query, a long name', () => {
    expect(tileOf({ kind: 'web', key: 'web', query: '€'.repeat(500) })).toBeNull();
    const long = tileOf({ ...results.contact, contact: { key: 'k', name: 'n'.repeat(300) } } as SearchResult);
    expect(long !== null && long.kind === 'contact' && long.label.length).toBe(200);
  });

  it('refuses a stored tile that is too large or has no https address', () => {
    const item = { id: 'l', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'link', url: 'https://example.com', label: 'E' } };
    expect(() => parseItem({ ...item, w: 2 }, 'item')).toThrow();
    expect(() => parseItem({ ...item, tile: { ...item.tile, url: 'intent://x' } }, 'item')).toThrow();
    expect(() => parseItem({ ...item, tile: { kind: 'contact', lookupKey: '', label: 'X' } }, 'item')).toThrow();
  });
});

describe('https addresses (the same cases as LauncherBridgeTest.kt)', () => {
  it('takes https with a host only', () => {
    for (const good of ['https://example.com', 'https://example.com/a?b=c#d', 'https://xn--e1a.example/путь']) {
      expect(isHttpsAddress(good)).toBe(true);
    }
    for (const bad of ['http://example.com', 'https://', 'https:///path', 'https://user@example.com/', 'https://exa mple.com', 'data:text/html,x', `https://e.com/${'a'.repeat(2000)}`]) {
      expect(isHttpsAddress(bad)).toBe(false);
    }
  });

  it('reads provider icons and addresses, and refuses other schemes', () => {
    expect(parseProviderItems([{ id: 'm', title: 'M', icon: 'https://g.example/m.png', url: 'https://g.example/m' }])).toEqual([
      { id: 'm', title: 'M', icon: 'https://g.example/m.png', url: 'https://g.example/m' },
    ]);
    expect(() => parseProviderItems([{ id: 'a', title: 'A', url: 'data:text/html,x' }])).toThrow(TypeError);
    expect(() => parseProviderItems([{ id: 'a', title: 'A', icon: 'content://contacts/1' }])).toThrow(TypeError);
  });
});

describe('shortcuts that stand for a contact (R63)', () => {
  it('Add to Home gives a contact tile, which opens without the shortcut', () => {
    const shortcut = results.shortcut as Extract<SearchResult, { kind: 'shortcut' }>;
    const person = { ...shortcut, shortcut: { ...shortcut.shortcut, label: 'Ayelet Amir', contactKey: '3589i7f.3789r1260' } };
    expect(tileOf(person)).toEqual({ kind: 'contact', lookupKey: '3589i7f.3789r1260', label: 'Ayelet Amir' });
  });
});
