import { byLabel, searchApps } from '../web/launcher/src/search/apps';
import type { AppEntry } from '../web/launcher/src/protocol';

const app = (label: string, packageName: string): AppEntry => ({ label, packageName, icon: '', ownIcon: '', hidden: false });
const apps = byLabel([app('Maps', 'com.google.android.apps.maps'), app('calendar', 'com.example.calendar'), app('Camera', 'com.example.camera'), app('Google Pay', 'com.pay')]);

describe('app search', () => {
  it('matches the name or package name, ignoring case and spaces, and ranks names that start with the query first', () => {
    expect(searchApps(apps, '  CA ').map(entry => entry.label)).toEqual(['calendar', 'Camera']);
    expect(searchApps(apps, 'pay').map(entry => entry.label)).toEqual(['Google Pay']);
    expect(searchApps(apps, 'google').map(entry => entry.label)).toEqual(['Google Pay', 'Maps']);
  });

  it('finds a name typed without its accents, signs and spaces, and the words inside a joined name', () => {
    const names = [app('Notes', 'a.tube'), app('YouTube', 'a.b'), app('Wi-Fi Map', 'a.c'), app('Café', 'a.d'), app('Facebook', 'a.e'), app('הוֹדָעוֹת', 'a.f')];
    const found = (query: string) => searchApps(names, query).map(entry => entry.label);
    expect(found('tube')).toEqual(['YouTube', 'Notes']);
    expect(found('wifi')).toEqual(['Wi-Fi Map']);
    expect(found('cafe')).toEqual(['Café']);
    expect(found('face book')).toEqual(['Facebook']);
    expect(found('הודעות')).toEqual(['הוֹדָעוֹת']);
    expect(found('-')).toEqual(['Wi-Fi Map']);
  });

  it('returns every app for an empty query', () => {
    expect(searchApps(apps, '   ')).toBe(apps);
  });
});
