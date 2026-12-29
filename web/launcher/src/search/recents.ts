/**
 * The recent results of search (README R45): the results that the person opened last, newest first. The search panel
 * shows them while the query is empty.
 *
 * They stay on the phone: the bundled pages keep them in the localStorage of the launcher origin, which no website pane,
 * widget or sync reads. They are not launcher data (`appData`), so they never sync.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { detailResult, type SearchResult } from './results';
import { SETTING_ENTRIES } from './settingsPages';
import {
  CONTACT_ACTIONS,
  DETAIL_ACTIONS,
  isHttpsAddress,
  isPackageName,
  parseContactDetail,
  parseEvent,
  parseProviderItems,
  QUICK_ACTIONS,
  type AppEntry,
  type CalendarEvent,
  type ContactAction,
  type ContactDetail,
  type ProviderItem,
  type QuickAction,
} from '../protocol';

/**
 * A result as the list keeps it: enough to show it again with the icons and names of now. No sums, units, app actions
 * or person rows. A contact detail keeps its number or address here, on the phone only (README R45, R53).
 */
export type RecentResult =
  | { readonly kind: 'app'; readonly packageName: string }
  | { readonly kind: 'shortcut'; readonly packageName: string; readonly shortcutId: string; readonly label: string }
  | { readonly kind: 'contact'; readonly key: string; readonly name: string }
  | { readonly kind: 'detail'; readonly key: string; readonly name: string; readonly detail: ContactDetail; readonly action: ContactAction }
  | { readonly kind: 'event'; readonly event: CalendarEvent }
  | { readonly kind: 'setting'; readonly id: string }
  | { readonly kind: 'quick'; readonly action: QuickAction; readonly value: string }
  | { readonly kind: 'web'; readonly query: string }
  | { readonly kind: 'provider'; readonly paneId: string; readonly providerName: string; readonly providerIcon?: string; readonly item: ProviderItem };

/** The most recent results that the list holds; Search settings keep fewer (`recents.keep`, README R64). */
export const RECENT_RESULTS_LIMIT = 100;
/** The localStorage key of the list. */
export const RECENT_RESULTS_KEY = 'florb.search.recents';

/** The list entry of a result, or null for a result that the list does not keep (a sum, a unit or an app of the private space). */
export function recentOf(result: SearchResult): RecentResult | null {
  switch (result.kind) {
    case 'calc':
    case 'convert':
    case 'appAction':
    case 'people':
      return null;
    case 'app':
      return result.app.private === true ? null : { kind: 'app', packageName: result.app.packageName };
    case 'detail':
      return { kind: 'detail', key: result.contact.key, name: result.contact.name, detail: result.detail, action: result.action };
    case 'event':
      return { kind: 'event', event: result.event };
    case 'setting':
      return { kind: 'setting', id: result.setting.id };
    case 'quick':
      return { kind: 'quick', action: result.action, value: result.value };
    case 'shortcut':
      return { kind: 'shortcut', packageName: result.shortcut.packageName, shortcutId: result.shortcut.id, label: result.shortcut.label };
    case 'contact':
      return { kind: 'contact', key: result.contact.key, name: result.contact.name };
    case 'web':
      return { kind: 'web', query: result.query };
    case 'provider':
      return {
        kind: 'provider',
        paneId: result.paneId,
        providerName: result.providerName,
        ...(result.providerIcon === undefined ? {} : { providerIcon: result.providerIcon }),
        item: result.item,
      };
  }
}

/** One entry per key. The row of an entry has this key too (`resultOf`). */
export function recentKey(recent: RecentResult): string {
  switch (recent.kind) {
    case 'app':
      return `app:${recent.packageName}`;
    case 'shortcut':
      return `shortcut:${recent.packageName}/${recent.shortcutId}`;
    case 'contact':
      return `contact:${recent.key}`;
    case 'detail':
      return detailResult({ key: recent.key, name: recent.name }, recent.detail, recent.action).key;
    case 'event':
      return `event:${recent.event.id}`;
    case 'setting':
      return `setting:${recent.id}`;
    case 'quick':
      return `quick:${recent.action}:${recent.value}`;
    case 'web':
      return `web:${recent.query}`;
    case 'provider':
      return `provider:${recent.paneId}/${recent.item.id}`;
  }
}

/** The row of an entry, or null when its app or settings page is not there any more: then it does not show. */
export function resultOf(recent: RecentResult, apps: ReadonlyMap<string, AppEntry>): SearchResult | null {
  const key = recentKey(recent);
  switch (recent.kind) {
    case 'app': {
      const app = apps.get(recent.packageName);
      return app === undefined ? null : { kind: 'app', key, app };
    }
    case 'shortcut': {
      const app = apps.get(recent.packageName);
      return app === undefined ? null : { kind: 'shortcut', key, app, shortcut: { packageName: recent.packageName, id: recent.shortcutId, label: recent.label } };
    }
    case 'contact':
      return { kind: 'contact', key, contact: { key: recent.key, name: recent.name, details: [] }, shortcuts: [] };
    case 'detail':
      return detailResult({ key: recent.key, name: recent.name }, recent.detail, recent.action);
    case 'event':
      return { kind: 'event', key, event: recent.event };
    case 'setting': {
      const entry = SETTING_ENTRIES.find(setting => setting.id === recent.id);
      return entry === undefined ? null : { kind: 'setting', key, setting: { id: entry.id, title: entry.title, target: entry.target } };
    }
    case 'quick':
      return { kind: 'quick', key, action: recent.action, value: recent.value };
    case 'web':
      return { kind: 'web', key, query: recent.query };
    case 'provider':
      return {
        kind: 'provider',
        key,
        paneId: recent.paneId,
        providerName: recent.providerName,
        ...(recent.providerIcon === undefined ? {} : { providerIcon: recent.providerIcon }),
        item: recent.item,
      };
  }
}

/** The list with `recent` first: an older entry with the same key goes, and the oldest past the limit go. */
export function remember(list: ReadonlyArray<RecentResult>, recent: RecentResult): RecentResult[] {
  const key = recentKey(recent);
  return [recent, ...list.filter(other => recentKey(other) !== key)].slice(0, RECENT_RESULTS_LIMIT);
}

/** The list with at most `keep` results, the newest. */
export function keepRecent(list: ReadonlyArray<RecentResult>, keep: number): RecentResult[] {
  return list.slice(0, keep);
}

export function forget(list: ReadonlyArray<RecentResult>, key: string): RecentResult[] {
  return list.filter(recent => recentKey(recent) !== key);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Text of 1 to `limit` characters, else a `TypeError`. */
function text(value: unknown, limit: number, what: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit) {
    throw new TypeError(`${what} is not text of 1 to ${limit} characters`);
  }
  return value;
}

function packageName(value: unknown, what: string): string {
  if (!isPackageName(value)) {
    throw new TypeError(`${what} is not a package name`);
  }
  return value;
}

/** The stored list. Throws a `TypeError` with the first problem. */
export function parseRecentResults(value: unknown): RecentResult[] {
  if (!Array.isArray(value) || value.length > RECENT_RESULTS_LIMIT) {
    throw new TypeError(`The recent results are not a list of at most ${RECENT_RESULTS_LIMIT}`);
  }
  const list = value.map((entry, index): RecentResult => {
    const what = `recent[${index}]`;
    if (!isObject(entry)) {
      throw new TypeError(`${what} is not an object`);
    }
    switch (entry.kind) {
      case 'app':
        return { kind: 'app', packageName: packageName(entry.packageName, `${what}.packageName`) };
      case 'shortcut':
        return {
          kind: 'shortcut',
          packageName: packageName(entry.packageName, `${what}.packageName`),
          shortcutId: text(entry.shortcutId, 500, `${what}.shortcutId`),
          label: text(entry.label, 1000, `${what}.label`),
        };
      case 'contact':
        return { kind: 'contact', key: text(entry.key, 1000, `${what}.key`), name: text(entry.name, 1000, `${what}.name`) };
      case 'detail': {
        const detail = parseContactDetail(entry.detail, `${what}.detail`);
        const allowed: ReadonlyArray<string> = DETAIL_ACTIONS[detail.kind];
        if (typeof entry.action !== 'string' || !(CONTACT_ACTIONS as ReadonlyArray<string>).includes(entry.action) || !allowed.includes(entry.action)) {
          throw new TypeError(`${what}.action does not fit the detail`);
        }
        return { kind: 'detail', key: text(entry.key, 1000, `${what}.key`), name: text(entry.name, 1000, `${what}.name`), detail, action: entry.action as ContactAction };
      }
      case 'event':
        return { kind: 'event', event: parseEvent(entry.event, `${what}.event`) };
      case 'setting':
        return { kind: 'setting', id: text(entry.id, 100, `${what}.id`) };
      case 'quick':
        if (typeof entry.action !== 'string' || !(QUICK_ACTIONS as ReadonlyArray<string>).includes(entry.action)) {
          throw new TypeError(`${what}.action is not a quick action`);
        }
        return { kind: 'quick', action: entry.action as QuickAction, value: text(entry.value, 500, `${what}.value`) };
      case 'web':
        return { kind: 'web', query: text(entry.query, 500, `${what}.query`) };
      case 'provider': {
        const [item] = parseProviderItems([entry.item]);
        if (entry.providerIcon !== undefined && !isHttpsAddress(entry.providerIcon)) {
          throw new TypeError(`${what}.providerIcon is not an https address`);
        }
        return {
          kind: 'provider',
          paneId: text(entry.paneId, 100, `${what}.paneId`),
          providerName: text(entry.providerName, 40, `${what}.providerName`),
          ...(entry.providerIcon === undefined ? {} : { providerIcon: entry.providerIcon }),
          item,
        };
      }
      default:
        throw new TypeError(`${what}.kind is unknown`);
    }
  });
  if (new Set(list.map(recentKey)).size !== list.length) {
    throw new TypeError('The recent results hold one result twice');
  }
  return list;
}
