/**
 * The sources of search that the person can turn off (README R54): Search settings in the search panel. The list of
 * sources that are off is launcher data (`searchSettings`), so it syncs like the grid settings; it holds no private data.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import type { Json } from './protocol';

export const SEARCH_SOURCES = [
  { id: 'contacts', label: 'Contacts and their details' },
  { id: 'calendar', label: 'Calendar events' },
  { id: 'shortcuts', label: 'App shortcuts' },
  { id: 'settings', label: 'Settings pages' },
  { id: 'appActions', label: 'Uninstall and App info' },
  { id: 'typed', label: 'Numbers, emails and links that you type' },
  { id: 'maps', label: 'Maps and directions' },
  { id: 'math', label: 'Sums and units' },
  { id: 'web', label: 'Web search' },
  { id: 'providers', label: 'Search of launcher panes' },
] as const;

export type SearchSource = (typeof SEARCH_SOURCES)[number]['id'];

/** The sources that are off. Every source is on by default. */
export type SearchSettings = { readonly off: ReadonlySet<SearchSource> };

export const SEARCH_SETTINGS_KEY = 'searchSettings';
export const ALL_SOURCES_ON: SearchSettings = { off: new Set() };

const SOURCE_IDS: ReadonlyArray<string> = SEARCH_SOURCES.map(source => source.id);

function isSource(value: unknown): value is SearchSource {
  return typeof value === 'string' && SOURCE_IDS.includes(value);
}

/** The stored settings; no value means every source is on. Throws a `TypeError` with the first problem. */
export function parseSearchSettings(value: Json | undefined): SearchSettings {
  if (value === undefined) {
    return ALL_SOURCES_ON;
  }
  const off = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { readonly [key: string]: Json }).off : undefined;
  if (!Array.isArray(off) || !off.every(isSource)) {
    throw new TypeError(`${SEARCH_SETTINGS_KEY} is not {off: [source…]} of the sources ${SOURCE_IDS.join(', ')}`);
  }
  return { off: new Set(off as ReadonlyArray<SearchSource>) };
}

export function isOn(settings: SearchSettings, source: SearchSource): boolean {
  return !settings.off.has(source);
}

/** The settings with one source turned on or off, as stored data. */
export function withSource(settings: SearchSettings, source: SearchSource, on: boolean): Json {
  const off = SEARCH_SOURCES.map(entry => entry.id).filter(id => (id === source ? !on : settings.off.has(id)));
  return { off };
}
