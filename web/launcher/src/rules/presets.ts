/** The rules that Add dynamic folder offers (README R70), and the words that the rule editors show. */
import type { AppCategory, UsageWindow } from '../protocol';
import { CATEGORY_LABELS } from './categories';
import type { AppCondition, AppConditionKind, AppRule, AppSort, AppSortBy } from './rule';

/** The base of every preset: newest use first, 20 apps. */
const BASE: AppRule = { match: 'all', conditions: [], exclude: [], pinned: [], hidden: false, sort: { by: 'recent' }, limit: 20 };

/**
 * The recent apps (README R31): opened in the last 3 days, newest first, at most 20. `bin/convert-dynamic-folders.mjs`
 * writes the same rule; `__tests__/rules.test.ts` checks that both are the same.
 */
export const RECENT_RULE: AppRule = { ...BASE, conditions: [{ kind: 'used', days: 3 }] };

export type Preset = { readonly name: string; readonly rule: AppRule };

export const PRESET_CATEGORIES: ReadonlyArray<AppCategory> = ['game', 'social', 'maps', 'productivity', 'audio', 'video', 'image', 'news'];

/** The presets in menu order. A tag preset needs a tag: `tagPreset`. */
export const PRESETS: ReadonlyArray<Preset> = [
  { name: 'Recent', rule: RECENT_RULE },
  { name: 'Most used', rule: { ...BASE, conditions: [{ kind: 'used', days: 7 }], sort: { by: 'usage', window: 'week' } } },
  { name: 'New apps', rule: { ...BASE, conditions: [{ kind: 'installed', days: 14, updates: false }], sort: { by: 'installed' } } },
  ...PRESET_CATEGORIES.map(category => ({ name: CATEGORY_LABELS[category], rule: { ...BASE, conditions: [{ kind: 'category', category } as const], sort: { by: 'name' } as const } })),
  { name: 'With notifications', rule: { ...BASE, conditions: [{ kind: 'notifications' }] } },
];

export function tagPreset(tag: string): Preset {
  return { name: tag, rule: { ...BASE, conditions: [{ kind: 'tag', tag }], sort: { by: 'name' } } };
}

// --- Words of the rule editors -------------------------------------------------------------------------------------

export const CONDITION_LABELS: Readonly<Record<AppConditionKind, string>> = {
  used: 'Used in the last',
  installed: 'Installed in the last',
  category: 'Category',
  tag: 'Tag',
  label: 'Name has',
  package: 'Package name has',
  notOnHome: 'Not on Home',
  notifications: 'Has notifications',
};

export const SORT_LABELS: Readonly<Record<AppSortBy, string>> = {
  recent: 'Last used',
  usage: 'Most used',
  name: 'A to Z',
  installed: 'Newest install',
  updated: 'Newest update',
};

export const WINDOW_LABELS: Readonly<Record<UsageWindow, string>> = { day: 'today', week: 'this week', month: 'this month' };

export function daysLabel(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

/** A new condition of a kind, with defaults. `tags`: the tags that apps have; a tag condition starts with the first. */
export function newCondition(kind: AppConditionKind, tags: ReadonlyArray<string>): AppCondition {
  switch (kind) {
    case 'used':
      return { kind, days: 3 };
    case 'installed':
      return { kind, days: 14, updates: false };
    case 'category':
      return { kind, category: 'game' };
    case 'tag':
      return { kind, tag: tags[0] ?? 'Tag' };
    case 'label':
    case 'package':
      return { kind, text: 'a' };
    case 'notOnHome':
    case 'notifications':
      return { kind };
  }
}

export function newSort(by: AppSortBy): AppSort {
  return by === 'usage' ? { by, window: 'week' } : { by };
}

/** One line that says what the condition tests, for lists and the layout editor. */
export function conditionText(condition: AppCondition): string {
  switch (condition.kind) {
    case 'used':
    case 'installed':
      return `${CONDITION_LABELS[condition.kind]} ${daysLabel(condition.days)}${condition.kind === 'installed' && condition.updates ? ', or updated' : ''}`;
    case 'category':
      return `${CONDITION_LABELS.category}: ${CATEGORY_LABELS[condition.category]}`;
    case 'tag':
      return `${CONDITION_LABELS.tag}: ${condition.tag}`;
    case 'label':
    case 'package':
      return `${CONDITION_LABELS[condition.kind]} "${condition.text}"`;
    case 'notOnHome':
    case 'notifications':
      return CONDITION_LABELS[condition.kind];
  }
}
