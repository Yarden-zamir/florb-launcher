/**
 * The rule model (docs/rules.md): conditions, how they combine, the order and the limit. Pure TypeScript without DOM
 * types, so the tests, the layout editor and React Native use it too. A dynamic folder (README R70) holds one
 * `AppRule`; the phone computes its apps (match.ts), the layout holds only the rule.
 */
import { keep } from '../keep';
import { APP_CATEGORIES, USAGE_WINDOWS, type AppCategory, type UsageWindow } from '../protocol';

/** How a list of conditions combines. An empty list matches everything in both modes. */
export const MATCHES = ['all', 'any'] as const;
export type Match = (typeof MATCHES)[number];

/** True when `conditions` match by `match`. Every kind of rule (apps now, contexts later) combines its conditions here. */
export function matches<C>(match: Match, conditions: ReadonlyArray<C>, test: (condition: C) => boolean): boolean {
  if (conditions.length === 0) {
    return true;
  }
  return match === 'all' ? conditions.every(test) : conditions.some(test);
}

/** The days of `used`: Android keeps events for some days and daily stats for about a week, monthly stats longer. */
export const USED_DAYS = [1, 3, 7, 30] as const;
export type UsedDays = (typeof USED_DAYS)[number];

/** One test on one app. Each kind names the facts that it reads in match.ts (`needs`). */
export type AppCondition =
  /** On screen in the last `days` days (`AppUsage.last`). Needs usage access. */
  | { readonly kind: 'used'; readonly days: UsedDays }
  /** Installed in the last `days` days, or with `updates` also updated in them. */
  | { readonly kind: 'installed'; readonly days: number; readonly updates: boolean }
  /** Android's category, else the built-in category of categories.ts. */
  | { readonly kind: 'category'; readonly category: AppCategory }
  /** A tag that the person gave the app (tags.ts). */
  | { readonly kind: 'tag'; readonly tag: string }
  /** The shown name holds `text`, in any case. */
  | { readonly kind: 'label'; readonly text: string }
  /** The package name holds `text`, in any case. */
  | { readonly kind: 'package'; readonly text: string }
  /** On no app grid, in no folder and not in the dock. */
  | { readonly kind: 'notOnHome' }
  /** Has a notification now. Needs notification access. */
  | { readonly kind: 'notifications' };
export type AppConditionKind = AppCondition['kind'];
export const APP_CONDITION_KINDS: ReadonlyArray<AppConditionKind> = ['used', 'installed', 'category', 'tag', 'label', 'package', 'notOnHome', 'notifications'];

/**
 * The order of the apps after the pinned apps. Ties go by name, then package name, so the order never jumps.
 * `recent`: last use first. `usage`: most time on screen in `window` first. `name`: A to Z. `installed`, `updated`:
 * newest first.
 */
export type AppSort =
  | { readonly by: 'recent' }
  | { readonly by: 'usage'; readonly window: UsageWindow }
  | { readonly by: 'name' }
  | { readonly by: 'installed' }
  | { readonly by: 'updated' };
export type AppSortBy = AppSort['by'];
export const APP_SORTS: ReadonlyArray<AppSortBy> = ['recent', 'usage', 'name', 'installed', 'updated'];

export type AppRule = {
  readonly match: Match;
  readonly conditions: ReadonlyArray<AppCondition>;
  /** Package names that never show. */
  readonly exclude: ReadonlyArray<string>;
  /** Package names that always show first, in this order, also when no condition matches them or they are hidden. */
  readonly pinned: ReadonlyArray<string>;
  /** Hidden apps (the app list's Hide) can match. Missing in the layout: false. */
  readonly hidden: boolean;
  readonly sort: AppSort;
  /** The most apps, pinned apps too. */
  readonly limit: number;
};

export const RULE_LIMITS = {
  conditions: 10,
  /** Package names in `exclude` and in `pinned`. */
  apps: 100,
  limit: [1, 100],
  installedDays: [1, 365],
  text: 60,
  tag: 30,
} as const;

/** The error of `parseAppRule`; model.ts passes its own, so a broken rule is broken layout data. */
type Fail = (message: string) => never;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T extends string | number>(value: unknown, options: ReadonlyArray<T>, what: string, fail: Fail): T {
  if (!(options as ReadonlyArray<unknown>).includes(value)) {
    fail(`${what} is not one of ${options.join(', ')}`);
  }
  return value as T;
}

function wholeIn(value: unknown, [low, high]: readonly [number, number], what: string, fail: Fail): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) {
    fail(`${what} is not a whole number from ${low} to ${high}`);
  }
  return value;
}

/** Text of 1 to `limit` characters that is not only spaces. */
export function ruleText(value: unknown, limit: number, what: string, fail: Fail): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > limit) {
    fail(`${what} is not text of 1 to ${limit} characters`);
  }
  return value;
}

function packageList(value: unknown, what: string, fail: Fail): string[] {
  if (!Array.isArray(value) || value.length > RULE_LIMITS.apps) {
    fail(`${what} is not a list of at most ${RULE_LIMITS.apps} package names`);
  }
  const names = value.map((name, index) => ruleText(name, 255, `${what}[${index}]`, fail));
  if (new Set(names).size !== names.length) {
    fail(`${what} has a package name twice`);
  }
  return names;
}

function parseCondition(value: unknown, what: string, fail: Fail): AppCondition {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const kind = oneOf(value.kind, APP_CONDITION_KINDS, `${what}.kind`, fail);
  switch (kind) {
    case 'used':
      return keep(value, { kind, days: oneOf(value.days, USED_DAYS, `${what}.days`, fail) });
    case 'installed':
      if (typeof value.updates !== 'boolean') {
        fail(`${what}.updates is not true or false`);
      }
      return keep(value, { kind, days: wholeIn(value.days, RULE_LIMITS.installedDays, `${what}.days`, fail), updates: value.updates });
    case 'category':
      return keep(value, { kind, category: oneOf(value.category, APP_CATEGORIES, `${what}.category`, fail) });
    case 'tag':
      return keep(value, { kind, tag: ruleText(value.tag, RULE_LIMITS.tag, `${what}.tag`, fail) });
    case 'label':
    case 'package':
      return keep(value, { kind, text: ruleText(value.text, RULE_LIMITS.text, `${what}.text`, fail) });
    case 'notOnHome':
    case 'notifications':
      return keep(value, { kind });
  }
}

function parseSort(value: unknown, what: string, fail: Fail): AppSort {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  const by = oneOf(value.by, APP_SORTS, `${what}.by`, fail);
  return keep(value, by === 'usage' ? { by, window: oneOf(value.window, USAGE_WINDOWS, `${what}.window`, fail) } : { by });
}

export function parseAppRule(value: unknown, what: string, fail: Fail): AppRule {
  if (!isObject(value)) {
    fail(`${what} is not an object`);
  }
  if (!Array.isArray(value.conditions) || value.conditions.length > RULE_LIMITS.conditions) {
    fail(`${what}.conditions is not a list of at most ${RULE_LIMITS.conditions} conditions`);
  }
  const exclude = packageList(value.exclude, `${what}.exclude`, fail);
  const pinned = packageList(value.pinned, `${what}.pinned`, fail);
  if (pinned.some(name => exclude.includes(name))) {
    fail(`${what} pins an app that it excludes`);
  }
  if (value.hidden !== undefined && typeof value.hidden !== 'boolean') {
    fail(`${what}.hidden is not true or false`);
  }
  return keep(value, {
    match: oneOf(value.match, MATCHES, `${what}.match`, fail),
    conditions: value.conditions.map((condition, index) => parseCondition(condition, `${what}.conditions[${index}]`, fail)),
    exclude,
    pinned,
    hidden: value.hidden === true,
    sort: parseSort(value.sort, `${what}.sort`, fail),
    limit: wholeIn(value.limit, RULE_LIMITS.limit, `${what}.limit`, fail),
  });
}

/**
 * The rule with `packageName` pinned last, and out of `exclude`. The same rule when it is pinned already; null when
 * `pinned` is full.
 */
export function withPin(rule: AppRule, packageName: string): AppRule | null {
  if (rule.pinned.includes(packageName)) {
    return rule;
  }
  if (rule.pinned.length >= RULE_LIMITS.apps) {
    return null;
  }
  return { ...rule, pinned: [...rule.pinned, packageName], exclude: rule.exclude.filter(name => name !== packageName) };
}

/** The rule with `packageName` excluded, and out of `pinned`. The same rule when it is excluded already; null when `exclude` is full. */
export function withExclude(rule: AppRule, packageName: string): AppRule | null {
  if (rule.exclude.includes(packageName)) {
    return rule;
  }
  if (rule.exclude.length >= RULE_LIMITS.apps) {
    return null;
  }
  return { ...rule, exclude: [...rule.exclude, packageName], pinned: rule.pinned.filter(name => name !== packageName) };
}
