/** App shortcuts in search, and the ones that lead to a person (README R53). */
import type { AppEntry, AppShortcut } from '../protocol';
import { SEARCH_LIMITS, type ShortcutOfApp } from './results';

export function shortcutKey(shortcut: AppShortcut): string {
  return `${shortcut.packageName}/${shortcut.id}`;
}

/**
 * The shortcuts that lead to a person (README R53): a conversation shortcut, or a shortcut whose name is also the name
 * of a shortcut of another app ("Dana" in Messages, Phone and Gmail). Search shows them with the person, not one row each.
 */
export function personShortcuts(shortcuts: ReadonlyArray<AppShortcut>): ReadonlySet<string> {
  const appsByLabel = new Map<string, Set<string>>();
  for (const shortcut of shortcuts) {
    const label = shortcut.label.trim().toLocaleLowerCase();
    appsByLabel.set(label, (appsByLabel.get(label) ?? new Set()).add(shortcut.packageName));
  }
  return new Set(
    shortcuts
      .filter(shortcut => shortcut.person === true || (appsByLabel.get(shortcut.label.trim().toLocaleLowerCase())?.size ?? 0) > 1)
      .map(shortcutKey),
  );
}

export function wordStarts(text: string, needle: string): boolean {
  const lower = text.toLocaleLowerCase();
  return lower.startsWith(needle) || lower.split(' ').some(word => word.startsWith(needle));
}

/**
 * Shortcuts whose name, or whose app's name, has a word that starts with the query, at most `limit`. With `anywhere`,
 * the query can also be inside a word.
 */
export function searchShortcuts(
  shortcuts: ReadonlyArray<AppShortcut>,
  apps: ReadonlyMap<string, AppEntry>,
  query: string,
  limit: number = SEARCH_LIMITS.shortcuts,
  anywhere = false,
): ReadonlyArray<ShortcutOfApp> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return [];
  }
  const fits = (text: string) => (anywhere ? text.toLocaleLowerCase().includes(needle) : wordStarts(text, needle));
  const found: ShortcutOfApp[] = [];
  for (const shortcut of shortcuts) {
    const app = apps.get(shortcut.packageName);
    if (app !== undefined && (fits(shortcut.label) || fits(app.label))) {
      found.push({ shortcut, app });
      if (found.length === limit) {
        break;
      }
    }
  }
  return found;
}

/**
 * Person shortcuts by the person's name (lower case), one per app: two Gmail shortcuts of one person show as one Gmail
 * button, the first by rank.
 */
export function shortcutsByPerson(
  shortcuts: ReadonlyArray<AppShortcut>,
  people: ReadonlySet<string>,
  apps: ReadonlyMap<string, AppEntry>,
): ReadonlyMap<string, { readonly name: string; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }> {
  const byName = new Map<string, { name: string; shortcuts: ShortcutOfApp[] }>();
  for (const shortcut of shortcuts) {
    const app = apps.get(shortcut.packageName);
    if (app === undefined || !people.has(shortcutKey(shortcut))) {
      continue;
    }
    const name = shortcut.label.trim();
    const group = byName.get(name.toLocaleLowerCase()) ?? { name, shortcuts: [] };
    if (!group.shortcuts.some(other => other.app.packageName === app.packageName)) {
      group.shortcuts.push({ shortcut, app });
    }
    byName.set(name.toLocaleLowerCase(), group);
  }
  return byName;
}
