import type { AppEntry, AppShortcut, Contact } from '../web/launcher/src/protocol';
import {
  DEFAULT_SEARCH_SETTINGS,
  mayHandle,
  parseSearchSettings,
  toStored,
  webSearchAddress,
  withBlocked,
  withDefault,
  type SearchSettings,
} from '../web/launcher/src/search/settings';
import { chipsOf, type ChipContext } from '../web/launcher/src/search/chips';
import { localResults, phoneRows, type SearchResult } from '../web/launcher/src/search/results';
import { swipeRun, swipeTypeOf } from '../web/launcher/src/search/swipes';

const app = (label: string, packageName: string): AppEntry => ({ label, packageName, icon: '', ownIcon: '', hidden: false });
const apps = [app('Gmail', 'com.google.android.gm'), app('Maps', 'com.maps'), app('Mapeak', 'com.mapeak'), app('Roadmap', 'com.road'), app('WhatsApp', 'com.whatsapp')];
const byName = new Map(apps.map(entry => [entry.packageName, entry]));
const keys = (query: string, settings: SearchSettings, shortcuts: AppShortcut[] = []) => localResults(query, apps, shortcuts, { settings, recentKeys: [] }).map(result => result.key);
const with_ = (stored: object) => parseSearchSettings(stored as never);

const dana: Contact = {
  key: '0r1',
  name: 'Ayelet Amir',
  details: [
    { kind: 'phone', label: 'Mobile', index: 0, value: '054-111-4521', primary: false, apps: [{ kind: 'app', label: 'wa', index: 0, value: 'Message 054-111-4521', primary: false, packageName: 'com.whatsapp', apps: [] }] },
    { kind: 'phone', label: 'Mobile', index: 1, value: '052-222-7788', primary: true, apps: [] },
    { kind: 'email', label: 'Work', index: 0, value: 'a@work.example', primary: false, apps: [] },
    { kind: 'address', label: 'Home', index: 0, value: 'Herzl 1', primary: false, apps: [] },
  ],
};
const context = (settings: SearchSettings): ChipContext => ({ settings, installed: new Set(byName.keys()), apps: byName, shortcutsOf: () => [] });
const contactRow = (settings: SearchSettings) => phoneRows('aye', [dana], new Map(), [], true, settings)[0];

describe('search settings in the layout (R64)', () => {
  it('reads an old layout, and stores only what differs from the defaults', () => {
    expect(parseSearchSettings({ off: ['maps'] }).off).toEqual(new Set(['maps']));
    expect(toStored(DEFAULT_SEARCH_SETTINGS)).toEqual({ off: [] });
    const changed: SearchSettings = { ...DEFAULT_SEARCH_SETTINGS, match: 'start', engine: { kind: 'custom', template: 'https://s.example/?q=%s' }, max: { ...DEFAULT_SEARCH_SETTINGS.max, apps: 3 } };
    expect(toStored(changed)).toEqual({ off: [], match: 'start', engine: changed.engine, max: { apps: 3 } });
    expect(parseSearchSettings(toStored(changed))).toEqual({ ...changed, stored: toStored(changed) });
  });

  it('refuses settings of another shape', () => {
    for (const bad of [
      { off: 'maps' },
      { off: [], order: ['apps', 'apps'] },
      { off: [], max: { contacts: 9 } },
      { off: [], engine: { kind: 'custom', template: 'http://x/?q=%s' } },
      { off: [], handlers: { defaults: { email: 'com.google.android.gm' }, blocked: { email: ['com.google.android.gm'] } } },
      { off: [], swipes: { app: 'call' } },
      { off: [], swipes: { app: { right: 123 } } },
    ]) {
      expect(() => with_(bad)).toThrow(TypeError);
    }
  });

  it('a kind that this version does not know falls back alone, and stays through changes of the rest', () => {
    const stored = {
      off: ['web', 'podcasts'],
      order: ['news', 'apps', 'web'],
      max: { apps: 3, news: 2 },
      engine: { kind: 'bing', safe: true },
      match: 'fuzzy',
      handlers: { defaults: { fax: 'com.fax' }, blocked: { fax: ['com.other'], call: ['com.dialer'] }, hidden: [] },
      swipes: { contact: { right: 'dance', left: 'email' }, podcast: { right: 'play' } },
    };
    const settings = with_(stored);
    expect(settings).toMatchObject({ order: ['apps', 'web', 'typed', 'math', 'settings', 'shortcuts'], engine: { kind: 'google' }, match: 'anywhere', swipes: { contact: { right: 'call', left: 'email' } } });
    expect(settings.max.apps).toBe(3);
    const changed = withBlocked({ ...settings, off: new Set(['maps']), swipes: { ...settings.swipes, contact: { right: 'call', left: 'open' } } }, 'call', 'com.second');
    expect(toStored(changed)).toEqual({
      ...stored,
      off: ['maps', 'podcasts'],
      handlers: { ...stored.handlers, blocked: { fax: ['com.other'], call: ['com.dialer', 'com.second'] } },
      swipes: { contact: { right: 'dance', left: 'open' }, podcast: { right: 'play' } },
    });
    expect(toStored({ ...settings, engine: { kind: 'kagi' } })).toMatchObject({ engine: { kind: 'kagi', safe: true } });
  });

  it('puts the groups in the chosen order and keeps the limits', () => {
    const settings = with_({ off: [], order: ['web', 'apps', 'typed', 'math', 'settings', 'shortcuts'], max: { apps: 1 } });
    expect(keys('map', settings)).toEqual(['web', 'quick:maps:map', 'app:com.maps']);
  });

  it('matches letters anywhere, or only at word starts', () => {
    expect(keys('map', DEFAULT_SEARCH_SETTINGS)).toEqual(expect.arrayContaining(['app:com.maps', 'app:com.mapeak', 'app:com.road']));
    expect(keys('map', with_({ off: [], match: 'start' }))).not.toContain('app:com.road');
  });

  it('hides an app from every row, and an app blocked for an action from its chips only', () => {
    const hidden = withBlocked(DEFAULT_SEARCH_SETTINGS, null, 'com.maps');
    expect(keys('map', hidden)).not.toContain('app:com.maps');
    const noWhatsApp = withBlocked(DEFAULT_SEARCH_SETTINGS, 'message', 'com.whatsapp');
    expect(chipsOf(contactRow(noWhatsApp), context(noWhatsApp)).map(chip => chip.packageName)).not.toContain('com.whatsapp');
    expect(mayHandle(noWhatsApp, 'call', 'com.whatsapp')).toBe(true);
    // A typed number with a country code: no WhatsApp chip either.
    const typed: SearchResult = { kind: 'quick', key: 'q', action: 'call', value: '+972541114521' };
    expect(chipsOf(typed, context(noWhatsApp)).map(chip => chip.label)).toEqual(['Message']);
  });

  it('a default app is never blocked or hidden for its kind', () => {
    const blocked = withBlocked(withBlocked(DEFAULT_SEARCH_SETTINGS, 'email', 'com.google.android.gm'), null, 'com.google.android.gm');
    const chosen = withDefault(blocked, 'email', 'com.google.android.gm');
    expect(chosen.handlers).toEqual({ defaults: { email: 'com.google.android.gm' }, blocked: { email: [] }, hidden: [] });
    expect(withBlocked(chosen, 'email', 'com.google.android.gm').handlers.defaults).toEqual({});
    expect(() => parseSearchSettings(toStored(chosen))).not.toThrow();
  });

  it('shows only the chosen detail kinds, and the app buttons only when they are on', () => {
    const phones = with_({ off: [], contactDetails: ['phone'], contactApps: false });
    expect(chipsOf(contactRow(phones), context(phones)).map(chip => chip.label)).toEqual(['Mobile …4521', 'Mobile · Default …7788']);
  });

  it('builds the web search address of the chosen engine', () => {
    expect(webSearchAddress('a b')).toBe('https://www.google.com/search?q=a%20b');
    expect(webSearchAddress('a b', { kind: 'duckduckgo' })).toBe('https://duckduckgo.com/?q=a%20b');
    expect(webSearchAddress('x', { kind: 'custom', template: 'https://s.example/?q=%s&l=he' })).toBe('https://s.example/?q=x&l=he');
  });
});

describe('swipe actions (R66)', () => {
  const settings = DEFAULT_SEARCH_SETTINGS;
  it('calls the default number of a contact on a right swipe and messages it on a left swipe', () => {
    const row = contactRow(settings);
    expect(swipeTypeOf(row)).toBe('contact');
    const right = swipeRun(row, settings.swipes.contact.right ?? 'open', byName, settings.engine);
    expect(right?.kind === 'open' && right.result.key).toBe('detail:0r1/phone/Mobile/1/call');
    const left = swipeRun(row, settings.swipes.contact.left ?? 'open', byName, settings.engine);
    expect(left?.kind === 'open' && left.result.key).toBe('detail:0r1/phone/Mobile/1/message');
  });

  it('offers only what the row can do', () => {
    const event: SearchResult = { kind: 'event', key: 'e', event: { id: 1, title: 'Dinner', begin: 0, end: 1, allDay: false } };
    expect(swipeRun(event, 'navigate', byName, settings.engine)).toBeNull();
    const gmail: SearchResult = { kind: 'app', key: 'app:com.google.android.gm', app: apps[0] };
    expect(swipeRun(gmail, 'appInfo', byName, settings.engine)).toEqual({ kind: 'appInfo', packageName: 'com.google.android.gm' });
    expect(swipeRun(gmail, 'addToHome', byName, settings.engine)).toEqual({ kind: 'addToHome', tile: { kind: 'app', packageName: 'com.google.android.gm' } });
    const number: SearchResult = { kind: 'quick', key: 'q', action: 'call', value: '054-111-4521' };
    expect(swipeRun(number, 'whatsapp', byName, settings.engine)).toBeNull();
  });
});
