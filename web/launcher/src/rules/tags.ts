/**
 * Tags of apps (README R71): words that the person gives apps, for the `tag` condition of rules. The layout keeps them
 * in the launcher data key `tags` (model.ts), by package name, so they sync and the layout editor changes them.
 */
import { RULE_LIMITS, ruleText } from './rule';

/** The tags of each app, by package name. An app without tags has no key. */
export type Tags = Readonly<Record<string, ReadonlyArray<string>>>;

export const TAG_LIMITS = { perApp: 10, apps: 500, length: RULE_LIMITS.tag } as const;

type Fail = (message: string) => never;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One tag as the person typed it: no spaces at the ends. Null for text that is no tag. */
export function cleanTag(text: string): string | null {
  const tag = text.trim();
  return tag.length === 0 || tag.length > TAG_LIMITS.length ? null : tag;
}

/** Tags compare in any case: "Work" and "work" are one tag. */
export function sameTag(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

export function parseTags(value: unknown, what: string, fail: Fail): Tags {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const entries = Object.entries(value);
  if (entries.length > TAG_LIMITS.apps) {
    fail(`${what} has tags for more than ${TAG_LIMITS.apps} apps`);
  }
  return Object.fromEntries(
    entries.map(([packageName, tags]) => {
      if (!Array.isArray(tags) || tags.length === 0 || tags.length > TAG_LIMITS.perApp) {
        fail(`${what}.${packageName} is not a list of 1 to ${TAG_LIMITS.perApp} tags`);
      }
      const list = tags.map((tag, index) => {
        const text = ruleText(tag, TAG_LIMITS.length, `${what}.${packageName}[${index}]`, fail);
        if (cleanTag(text) !== text) {
          fail(`${what}.${packageName}[${index}] has spaces at an end`);
        }
        return text;
      });
      if (list.some((tag, index) => list.findIndex(other => sameTag(other, tag)) !== index)) {
        fail(`${what}.${packageName} has a tag twice`);
      }
      return [packageName, list];
    }),
  );
}

/** The tags with new tags for one app; no key when the list is empty. */
export function withAppTags(tags: Tags, packageName: string, list: ReadonlyArray<string>): Tags {
  const next = { ...tags };
  delete next[packageName];
  return list.length === 0 ? next : { ...next, [packageName]: list };
}

/** Every tag of every app once (the first spelling), A to Z. */
export function allTags(tags: Tags): string[] {
  const seen: string[] = [];
  for (const list of Object.values(tags)) {
    for (const tag of list) {
      if (!seen.some(other => sameTag(other, tag))) {
        seen.push(tag);
      }
    }
  }
  return seen.sort((a, b) => a.localeCompare(b));
}

export function hasTag(tags: Tags, packageName: string, tag: string): boolean {
  return (tags[packageName] ?? []).some(other => sameTag(other, tag));
}
