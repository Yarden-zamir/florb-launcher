import { contactRequest, parseItem } from '../web/launcher/src/model';
import { parseContacts, type AppEntry, type AppShortcut, type CalendarEvent, type Contact } from '../web/launcher/src/protocol';
import { formatContactDate, formatEventTime } from '../web/launcher/src/search/format';
import { parseSearchSettings, withSource } from '../web/launcher/src/search/settings';
import { chipsOf } from '../web/launcher/src/search/chips';
import { contactText, detailResult, localResults, phoneRows } from '../web/launcher/src/search/results';
import { personShortcuts, shortcutsByPerson } from '../web/launcher/src/search/shortcuts';
import { tileOf } from '../web/launcher/src/search/tile';
import { isPhoneNumber, typedAddress } from '../web/launcher/src/search/typedText';

const app = (label: string, packageName: string): AppEntry => ({ label, packageName, icon: '', ownIcon: '', hidden: false });
const apps = [app('Calendar', 'com.cal'), app('Calculator', 'com.calc'), app('Cal', 'com.cal.exact'), app('Messages', 'com.msg'), app('Phone', 'com.phone'), app('Gmail', 'com.gm'), app('WhatsApp', 'com.whatsapp'), app('Waze', 'com.waze')];
const byName = new Map(apps.map(entry => [entry.packageName, entry]));
const installed = new Set(byName.keys());
const keys = (query: string, options?: Parameters<typeof localResults>[3]) => localResults(query, apps, [], options).map(result => result.key);

const WHATSAPP_MIME = 'vnd.android.cursor.item/vnd.com.whatsapp.profile';
const dana: Contact = {
  key: '0r1-dana',
  name: 'Dana Levi',
  organization: 'Acme',
  details: [
    {
      kind: 'phone',
      label: 'Mobile',
      index: 0,
      value: '+972 54-123-4567',
      primary: true,
      apps: [{ kind: 'app', label: WHATSAPP_MIME, index: 0, value: 'Message +972 54-123-4567', primary: false, packageName: 'com.whatsapp', apps: [] }],
    },
    { kind: 'email', label: 'Home', index: 0, value: 'dana@gmail.com', primary: true, apps: [] },
    { kind: 'email', label: 'kindle', index: 0, value: 'dana@kindle.com', primary: false, apps: [] },
    { kind: 'address', label: 'Home', index: 0, value: '12 Herzl St, Tel Aviv', primary: false, apps: [] },
  ],
};

describe('typed text (R54)', () => {
  it('offers a call for a number, an email for an address and a link for a host, before everything else', () => {
    expect(keys('054-123-4567')[0]).toBe('quick:call:054-123-4567');
    // A number is no sum.
    expect(keys('054-123-4567')).not.toContain('calc');
    expect(keys('054-123-4567')).not.toContain('quick:maps:054-123-4567');
    expect(keys('12-3')).toContain('calc');
    expect(keys('dana@gmail.com')[0]).toBe('quick:email:dana@gmail.com');
    expect(keys('florb.app/x')[0]).toBe('quick:browse:https://florb.app/x');
    expect(typedAddress('http://example.com')).toBe('https://example.com');
    for (const text of ['1.5', 'e.g', 'a b.com', 'mailto:x@y.z', 'intent://x']) {
      expect(typedAddress(text)).toBeNull();
    }
    expect(isPhoneNumber('+972 (54) 123.4567')).toBe(true);
    expect(isPhoneNumber('54+1')).toBe(false);
  });

  it('turns verbs into actions: directions, uninstall, app info', () => {
    expect(keys('navigate to 12 Herzl St')[0]).toBe('quick:navigate:12 Herzl St');
    expect(keys('navigate to 12 Herzl St')).not.toContain('quick:maps:navigate to 12 Herzl St');
    expect(keys('uninstall calc').slice(0, 1)).toEqual(['appAction:uninstall:com.calc']);
    expect(keys('app info calendar')[0]).toBe('appAction:info:com.cal');
  });

  it('finds settings pages by name and by other words', () => {
    expect(keys('wifi')).toContain('setting:wifi');
    expect(keys('wi')).toContain('setting:wifi');
    expect(keys('dark theme')).toContain('setting:display');
    expect(keys('search settings')).toContain('setting:search');
  });

  it('leaves out the sources that are off', () => {
    const settings = parseSearchSettings(withSource(parseSearchSettings(undefined), 'settings', false));
    expect(keys('wifi', { settings, recentKeys: [] })).not.toContain('setting:wifi');
    const noMaps = parseSearchSettings({ off: ['maps', 'web', 'math'] });
    expect(keys('2+2', { settings: noMaps, recentKeys: [] })).toEqual([]);
    expect(() => parseSearchSettings({ off: ['nope'] })).toThrow(TypeError);
  });
});

describe('ranking (R54)', () => {
  it('puts the whole name first, then the rank, then what the person opened last', () => {
    expect(keys('cal').slice(0, 3)).toEqual(['app:com.cal.exact', 'app:com.cal', 'app:com.calc']);
    const recentKeys = ['app:com.calc'];
    expect(keys('ca', { settings: parseSearchSettings(undefined), recentKeys }).slice(0, 3)).toEqual(['app:com.calc', 'app:com.cal', 'app:com.cal.exact']);
    // The whole name wins over a recent app.
    expect(keys('cal', { settings: parseSearchSettings(undefined), recentKeys })[0]).toBe('app:com.cal.exact');
  });
});

describe('contacts with details (R53)', () => {
  const shortcuts: AppShortcut[] = [
    { packageName: 'com.msg', id: 'a', label: 'Dana Levi', person: true },
    { packageName: 'com.phone', id: 'b', label: 'Dana Levi' },
    { packageName: 'com.gm', id: 'c', label: 'Dana Levi' },
    { packageName: 'com.gm', id: 'd', label: 'Dana Levi' },
    { packageName: 'com.msg', id: 'e', label: 'Yoni Bar', person: true },
    { packageName: 'com.cal', id: 'f', label: 'New event' },
  ];
  const people = shortcutsByPerson(shortcuts, personShortcuts(shortcuts), byName);

  it('shows person shortcuts once per app with the person, never as rows of their own', () => {
    expect(localResults('dana', apps, shortcuts).map(result => result.kind)).not.toContain('shortcut');
    expect(localResults('new', apps, shortcuts).map(result => result.key)).toContain('shortcut:com.cal/f');
    const rows = phoneRows('dan', [dana], people, []);
    expect(rows.map(row => row.kind)).toEqual(['contact']);
    const head = rows[0];
    expect(head.kind === 'contact' && head.shortcuts.map(entry => entry.app.label)).toEqual(['Messages', 'Phone', 'Gmail']);
    // Yoni has no contact: one row with his apps. With contacts off, Dana gets one too.
    expect(phoneRows('yo', [], people, []).map(row => row.key)).toEqual(['people:yoni bar']);
    expect(phoneRows('dan', null, people, []).map(row => row.key)).toEqual(['people:dana levi']);
    // Before the contacts of this query come, a person row waits: it could move into a contact's group.
    expect(phoneRows('yo', [], people, [], false)).toEqual([]);
    expect(phoneRows('yo', null, people, [], false).map(row => row.key)).toEqual(['people:yoni bar']);
  });

  it('gives a contact one row with a chip per detail and per app, each with a label that tells them apart (R65)', () => {
    const [row] = phoneRows('dan', [dana], people, []);
    const context = { settings: parseSearchSettings(undefined), installed, apps: byName, shortcutsOf: () => [] };
    const chips = chipsOf(row, context);
    // An email and an address of the same label differ by their sign; two numbers of one label by their digits.
    expect(chips.map(chip => chip.label)).toEqual(['Mobile · Default', 'WhatsApp', 'Home · Default', 'kindle', 'Home', 'Waze', 'Messages', 'Phone', 'Gmail']);
    expect(chips.map(chip => chip.result.kind === 'detail' && chip.result.action).slice(0, 5)).toEqual(['call', 'open', 'email', 'email', 'navigate']);
  });

  it('matches every detail so rows stay while they fit, digits without their format', () => {
    expect(contactText(dana)).toContain('972541234567');
    expect(contactText(dana)).toContain('Herzl');
  });

  it('makes a Home tile that keeps the kind, label and place of a detail, never its number', () => {
    const tile = tileOf(detailResult({ key: dana.key, name: dana.name }, dana.details[0], 'call'), byName);
    expect(tile).toEqual({ kind: 'contact', lookupKey: dana.key, label: 'Dana Levi · Mobile', detail: { kind: 'phone', label: 'Mobile', index: 0, action: 'call' } });
    expect(JSON.stringify(tile)).not.toContain('123');
    const item = parseItem({ id: 'c', col: 0, row: 0, w: 1, h: 1, tile }, 'item');
    expect(item.tile.kind === 'contact' && contactRequest(item.tile)).toEqual({ type: 'openContact', key: dana.key, detail: { kind: 'phone', label: 'Mobile', index: 0 }, action: 'call' });
    expect(() => parseItem({ id: 'c', col: 0, row: 0, w: 1, h: 1, tile: { ...tile, detail: { kind: 'phone', label: 'Mobile', index: 0, action: 'email' } } }, 'item')).toThrow();
    const whatsapp = dana.details[0].apps[0];
    expect(tileOf(detailResult({ key: dana.key, name: dana.name }, whatsapp, 'open'), byName)).toMatchObject({ label: 'Dana Levi · WhatsApp', detail: { kind: 'app', label: WHATSAPP_MIME } });
  });

  it('reads the phone answer and refuses a broken one', () => {
    expect(parseContacts(JSON.parse(JSON.stringify([dana])))).toEqual([dana]);
    expect(() => parseContacts([{ ...dana, details: [{ ...dana.details[1], kind: 'fax' }] }])).toThrow(TypeError);
    expect(() => parseContacts([{ ...dana, details: [{ ...dana.details[1], apps: [dana.details[0].apps[0]] }] }])).toThrow(TypeError);
  });
});

describe('dates of search rows', () => {
  it('writes contact dates with and without a year, and keeps free text', () => {
    expect(formatContactDate('1990-03-04')).toBe('4 Mar 1990');
    expect(formatContactDate('--12-25')).toBe('25 Dec');
    expect(formatContactDate('next spring')).toBe('next spring');
  });

  it('writes when an event is, near days by name', () => {
    const now = new Date(2026, 10, 7, 10, 0).getTime();
    const event = (begin: Date, allDay = false): CalendarEvent => ({ id: 1, title: 'X', begin: begin.getTime(), end: begin.getTime() + 3_600_000, allDay });
    expect(formatEventTime(event(new Date(2026, 10, 7, 14, 5)), now)).toBe('Today 14:05');
    expect(formatEventTime(event(new Date(2026, 10, 8, 9, 30)), now)).toBe('Tomorrow 09:30');
    expect(formatEventTime(event(new Date(2026, 10, 12, 9, 0)), now)).toBe('Thu 12 Nov 09:00');
    expect(formatEventTime(event(new Date(Date.UTC(2027, 0, 2)), true), now)).toBe('Sat 2 Jan 2027');
  });
});
