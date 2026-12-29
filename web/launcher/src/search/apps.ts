import type { AppEntry } from '../protocol';

const MARKS = /\p{M}/gu;
const GAPS = /[^\p{L}\p{N}]+/gu;

/** Text for a comparison: small letters without accents and Hebrew points. */
function plain(text: string): string {
  return text.normalize('NFD').replace(MARKS, '').toLocaleLowerCase();
}

type Names = { readonly label: string; readonly solid: string; readonly words: ReadonlyArray<string>; readonly packageName: string };
/** The names of an app do not change while its entry lives, and every key press compares all of them. */
const known = new WeakMap<AppEntry, Names>();

function namesOf(app: AppEntry): Names {
  let names = known.get(app);
  if (names === undefined) {
    const label = plain(app.label);
    // "YouTube" has the words "you" and "tube", and "Wi-Fi" has "wi" and "fi".
    const words = plain(app.label.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).split(GAPS);
    names = { label, solid: label.replace(GAPS, ''), words, packageName: app.packageName.toLocaleLowerCase() };
    known.set(app, names);
  }
  return names;
}

/** 0: the name starts with the query, 1: a word of the name does, 2: the name or package name holds it elsewhere. */
export function matchRank(app: AppEntry, query: string): number | null {
  const needle = plain(query.trim());
  const solid = needle.replace(GAPS, '');
  const names = namesOf(app);
  // "wifi" finds "Wi-Fi", and "face book" finds "Facebook".
  if (names.label.startsWith(needle) || (solid !== '' && names.solid.startsWith(solid))) {
    return 0;
  }
  if (names.words.some(word => word.startsWith(needle)) || names.label.includes(` ${needle}`)) {
    return 1;
  }
  return names.label.includes(needle) || names.packageName.includes(needle) ? 2 : null;
}

/**
 * Apps that match the query, best match first, so Enter opens the app that the person means. Apps of the same rank
 * keep their order. An empty query returns the same list.
 */
export function searchApps(apps: ReadonlyArray<AppEntry>, query: string): ReadonlyArray<AppEntry> {
  if (query.trim() === '') {
    return apps;
  }
  return apps
    .flatMap(app => {
      const rank = matchRank(app, query);
      return rank === null ? [] : [{ app, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.app);
}

/** A to Z by name, ignoring case and accents. */
export function byLabel(apps: ReadonlyArray<AppEntry>): AppEntry[] {
  const { compare } = new Intl.Collator(undefined, { sensitivity: 'base' });
  return [...apps].sort((a, b) => compare(a.label, b.label));
}
