import type { AppEntry } from '../protocol';

/** 0: the name starts with the query, 1: a word of the name does, 2: the name or package name holds it elsewhere. */
export function matchRank(app: AppEntry, needle: string): number | null {
  const label = app.label.toLocaleLowerCase();
  if (label.startsWith(needle)) {
    return 0;
  }
  if (label.split(' ').some(word => word.startsWith(needle))) {
    return 1;
  }
  return label.includes(needle) || app.packageName.toLocaleLowerCase().includes(needle) ? 2 : null;
}

/**
 * Apps that match the query, best match first, so Enter opens the app that the person means. Apps of the same rank
 * keep their order. An empty query returns the same list.
 */
export function searchApps(apps: ReadonlyArray<AppEntry>, query: string): ReadonlyArray<AppEntry> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return apps;
  }
  return apps
    .map(app => ({ app, rank: matchRank(app, needle) }))
    .filter((entry): entry is { app: AppEntry; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.app);
}

/** A to Z by name, ignoring case and accents. */
export function byLabel(apps: ReadonlyArray<AppEntry>): AppEntry[] {
  return [...apps].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}
