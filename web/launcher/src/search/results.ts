/**
 * The sources of the search pane (README R34, R53, R54) that need no launcher: the calculator, unit conversion, typed
 * numbers, emails and links, settings pages, app actions, maps, and the order of all results. The panel
 * (ui/SearchPanel.tsx) adds the sources that the launcher answers later: contacts, calendar events and the search
 * providers of launcher panes.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import type { AppEntry, AppShortcut, CalendarEvent, Contact, ContactAction, ContactDetail, ProviderItem, QuickAction, SettingsPage } from '../protocol';
import { matchRank, searchApps } from './apps';
import { calculate } from './calculator';
import { DEFAULT_SEARCH_SETTINGS, isHidden, isOn, mayHandle, type OrderedGroup, type SearchSettings } from './settings';
import { searchSettingPages } from './settingsPages';
import { personShortcuts, searchShortcuts, shortcutKey, wordStarts } from './shortcuts';
import { INFO_VERBS, NAVIGATE_VERBS, TYPED_PHONE_DIGITS, UNINSTALL_VERBS, afterVerb, digitCount, isEmailAddress, isPhoneNumber, typedAddress } from './typedText';
import { convertUnits } from './units';

/** A shortcut with its app. */
export type ShortcutOfApp = { readonly shortcut: AppShortcut; readonly app: AppEntry };

/** The contact of a detail row: its lookup key and its name. */
export type ContactName = { readonly key: string; readonly name: string };

/** Where a settings row goes: an Android settings page, Florb's settings, or the search settings sheet. */
export type SettingTarget = { readonly kind: 'android'; readonly page: SettingsPage } | { readonly kind: 'florb' } | { readonly kind: 'search' };

/** A settings row. `id` is unique. */
export type SettingEntry = { readonly id: string; readonly title: string; readonly target: SettingTarget };

/** One row of the search results. `key` is unique within one result list. */
export type SearchResult =
  | { readonly kind: 'calc'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'convert'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'app'; readonly key: string; readonly app: AppEntry }
  | { readonly kind: 'shortcut'; readonly key: string; readonly shortcut: AppShortcut; readonly app: AppEntry }
  | { readonly kind: 'web'; readonly key: string; readonly query: string }
  /** The head of a contact's group: a tap opens the card. `shortcuts`: the person's app shortcuts, as buttons. */
  | { readonly kind: 'contact'; readonly key: string; readonly contact: Contact; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }
  /** A detail of a contact and what a tap does with it (README R53). */
  | { readonly kind: 'detail'; readonly key: string; readonly contact: ContactName; readonly detail: ContactDetail; readonly action: ContactAction }
  /** App shortcuts of one person who is not in the contacts (or with contacts off), as buttons. */
  | { readonly kind: 'people'; readonly key: string; readonly name: string; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }
  | { readonly kind: 'event'; readonly key: string; readonly event: CalendarEvent }
  | { readonly kind: 'setting'; readonly key: string; readonly setting: SettingEntry }
  | { readonly kind: 'appAction'; readonly key: string; readonly app: AppEntry; readonly action: 'uninstall' | 'info' }
  /** A typed phone number, email address or link, or a place (README R54). */
  | { readonly kind: 'quick'; readonly key: string; readonly action: QuickAction; readonly value: string }
  | {
      readonly kind: 'provider';
      readonly key: string;
      readonly paneId: string;
      readonly providerName: string;
      /** The provider's own icon (`searchProvider`): it shows when the item has none. */
      readonly providerIcon?: string;
      readonly item: ProviderItem;
    };

/** The most rows of each source. */
export const SEARCH_LIMITS = { apps: 12, shortcuts: 6, contacts: 8, providerItems: 8, settings: 4, appActions: 3, events: 6 } as const;

/** All text of a contact that a query can match, so rows of an older answer stay while they still fit. */
export function contactText(contact: Contact): string {
  const values = contact.details.flatMap(detail => [detail.value, ...detail.apps.map(app => app.value)]);
  const numbers = contact.details.filter(detail => detail.kind === 'phone').map(detail => [...detail.value].filter(char => char >= '0' && char <= '9').join(''));
  return [contact.name, contact.nickname ?? '', contact.organization ?? '', ...values, ...numbers].join(' ');
}

/** The row of one contact (README R65): its details and the person's app shortcuts are chips of the row (`chipsOf`). */
export function contactRows(contact: Contact, shortcuts: ReadonlyArray<ShortcutOfApp>): ReadonlyArray<SearchResult> {
  return [{ kind: 'contact', key: `contact:${contact.key}`, contact, shortcuts }];
}

export function detailResult(contact: ContactName, detail: ContactDetail, action: ContactAction): SearchResult {
  return { kind: 'detail', key: `detail:${contact.key}/${detail.kind}/${detail.label}/${detail.index}/${action}`, contact, detail, action };
}

/**
 * The late rows of contacts and calendar events, in a fixed order: each contact's group, then person shortcuts with no
 * contact (as one row per person), then events. `contacts` null: the contacts are off, so every person row shows.
 * `settled` false: the contacts of this query are not here yet, so a person row waits; it could belong to a contact
 * that comes, and would then move into that contact's group.
 */
export function phoneRows(
  query: string,
  contacts: ReadonlyArray<Contact> | null,
  people: ReadonlyMap<string, { readonly name: string; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }>,
  events: ReadonlyArray<CalendarEvent>,
  settled = true,
  settings: SearchSettings = DEFAULT_SEARCH_SETTINGS,
): ReadonlyArray<SearchResult> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return [];
  }
  // Person shortcuts of a hidden app, or of an app that may not message, never show (README R64).
  const allowed = (list: ReadonlyArray<ShortcutOfApp>) => (settings.contactApps ? list.filter(({ app }) => mayHandle(settings, 'message', app.packageName)) : []);
  const shown = (contacts ?? []).slice(0, settings.max.contacts);
  const names = new Set((contacts ?? []).map(contact => contact.name.trim().toLocaleLowerCase()));
  const rows: SearchResult[] = shown.flatMap(contact => contactRows(contact, allowed(people.get(contact.name.trim().toLocaleLowerCase())?.shortcuts ?? [])));
  for (const [key, person] of contacts === null || settled ? people : []) {
    const shortcuts = allowed(person.shortcuts);
    if (!names.has(key) && shortcuts.length > 0 && wordStarts(person.name, needle)) {
      rows.push({ kind: 'people', key: `people:${key}`, name: person.name, shortcuts });
    }
  }
  for (const event of events.slice(0, settings.max.events)) {
    rows.push({ kind: 'event', key: `event:${event.id}`, event });
  }
  return rows;
}

/** What the order of local results knows besides the query. */
export type LocalOptions = {
  readonly settings: SearchSettings;
  /** Keys of the recent results, newest first (search/recents.ts `recentKey`): a recent app goes first within its rank. */
  readonly recentKeys: ReadonlyArray<string>;
};

/**
 * The results that the page knows at once, in groups (`ORDERED_GROUPS`) in the order of the settings. By default: what
 * typed text does (a call, an email, a link, directions, app actions), the calculator and a conversion, apps (the whole
 * name first, then by rank, then the ones that the person opened last), settings pages, shortcuts, web search and maps
 * last (not for a typed number, email or link). The results that come later (contacts, events, providers) go after
 * these, so a late answer never moves a row that shows. Enter opens the first row. Person shortcuts (`personShortcuts`)
 * are not here: they go with the contacts. Hidden apps (README R64) give no row.
 */
export function localResults(
  query: string,
  apps: ReadonlyArray<AppEntry>,
  shortcuts: ReadonlyArray<AppShortcut>,
  options: LocalOptions = { settings: DEFAULT_SEARCH_SETTINGS, recentKeys: [] },
): ReadonlyArray<SearchResult> {
  const text = query.trim();
  if (text === '') {
    return [];
  }
  const { settings } = options;
  const on = (source: Parameters<typeof isOn>[1]) => isOn(settings, source);
  const visible = apps.filter(app => !isHidden(settings, app.packageName));
  const groups: { [G in OrderedGroup]: SearchResult[] } = { typed: [], math: [], apps: [], settings: [], shortcuts: [], web: [] };
  const quick = (group: SearchResult[], action: QuickAction, value: string) => group.push({ kind: 'quick', key: `quick:${action}:${value}`, action, value });
  const phone = on('typed') && isPhoneNumber(text) && digitCount(text) >= TYPED_PHONE_DIGITS;
  if (phone) {
    quick(groups.typed, 'call', text);
  } else if (on('typed') && isEmailAddress(text)) {
    quick(groups.typed, 'email', text);
  } else if (on('typed') && typedAddress(text) !== null) {
    quick(groups.typed, 'browse', typedAddress(text) as string);
  }
  const typedValue = groups.typed.length > 0;
  const place = afterVerb(text, NAVIGATE_VERBS);
  if (on('maps') && place !== null) {
    quick(groups.typed, 'navigate', place);
  }
  const byName = new Map(visible.map(app => [app.packageName, app]));
  if (on('appActions')) {
    for (const [verbs, action] of [
      [UNINSTALL_VERBS, 'uninstall'],
      [INFO_VERBS, 'info'],
    ] as const) {
      const name = afterVerb(text, verbs);
      for (const app of name === null ? [] : searchApps(visible, name).slice(0, SEARCH_LIMITS.appActions)) {
        groups.typed.push({ kind: 'appAction', key: `appAction:${action}:${app.packageName}`, app, action });
      }
    }
  }
  // A number such as 054-123-4567 is no sum.
  const sum = on('math') && !phone ? calculate(text) : null;
  if (sum !== null) {
    groups.math.push({ kind: 'calc', key: 'calc', title: sum.expression, value: sum.value });
  }
  const conversion = on('math') ? convertUnits(text) : null;
  if (conversion !== null) {
    groups.math.push({ kind: 'convert', key: 'convert', title: conversion.title, value: conversion.value });
  }
  const needle = text.toLocaleLowerCase();
  const recent = new Map(options.recentKeys.map((key, index) => [key, index]));
  // `start`: only the start of the name or of a word; rank 2 is a match inside a word or the package name.
  const ranked = searchApps(visible, text)
    .map((app, order) => ({
      app,
      order,
      exact: app.label.toLocaleLowerCase() === needle ? 0 : 1,
      rank: matchRank(app, needle) ?? 3,
      recent: recent.get(`app:${app.packageName}`) ?? Number.MAX_SAFE_INTEGER,
    }))
    .filter(entry => settings.match === 'anywhere' || entry.rank < 2)
    .sort((a, b) => a.exact - b.exact || a.rank - b.rank || a.recent - b.recent || a.order - b.order);
  for (const { app } of ranked.slice(0, settings.max.apps)) {
    groups.apps.push({ kind: 'app', key: `app:${app.packageName}`, app });
  }
  if (on('settings')) {
    for (const setting of searchSettingPages(text).slice(0, settings.max.settings)) {
      groups.settings.push({ kind: 'setting', key: `setting:${setting.id}`, setting });
    }
  }
  if (on('shortcuts')) {
    const people = personShortcuts(shortcuts);
    for (const { shortcut, app } of searchShortcuts(
      shortcuts.filter(entry => !people.has(shortcutKey(entry))),
      byName,
      text,
      settings.max.shortcuts,
      settings.match === 'anywhere',
    )) {
      groups.shortcuts.push({ kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app });
    }
  }
  if (on('web')) {
    groups.web.push({ kind: 'web', key: 'web', query: text });
  }
  // A number, an email or a link is no place.
  if (on('maps') && place === null && !typedValue) {
    quick(groups.web, 'maps', text);
  }
  return settings.order.flatMap(group => groups[group]);
}

/** The app of a row: an app, a shortcut or an app action. Long press offers to hide it from search (README R64). */
export function appOfRow(result: SearchResult): AppEntry | null {
  return result.kind === 'app' || result.kind === 'shortcut' || result.kind === 'appAction' ? result.app : null;
}

/**
 * Rows of an answer for an older query that still fit the new query, so they stay until the new answer comes:
 * a row whose text holds the new query. Nothing moves while the person types, and nothing shows that no longer fits.
 */
export function stillMatching<T>(rows: ReadonlyArray<T>, query: string, titleOf: (row: T) => string): ReadonlyArray<T> {
  const needle = query.trim().toLocaleLowerCase();
  return needle === '' ? [] : rows.filter(row => titleOf(row).toLocaleLowerCase().includes(needle));
}
