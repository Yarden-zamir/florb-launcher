/**
 * The apps of a rule (docs/rules.md). Pure: the page passes the facts that it has, so the phone, the layout editor and
 * the tests compute the same apps. Usage and notifications come from the phone only; they never leave it.
 */
import type { AppEntry, NotificationState, Recents } from '../protocol';
import { categoryOf } from './categories';
import { matches, type AppCondition, type AppRule, type AppSort } from './rule';
import { hasTag, type Tags } from './tags';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What rules read. A page without some facts (the layout editor) passes empty ones and shows `needs`. */
export type RuleFacts = {
  readonly apps: ReadonlyArray<AppEntry>;
  readonly recents: Recents;
  readonly notifications: NotificationState;
  /** The package names on any app grid, in folders and in the dock (`packagesOn`). */
  readonly onHome: ReadonlySet<string>;
  readonly tags: Tags;
  /** Milliseconds since 1970. */
  readonly now: number;
};

/** The phone data that a rule reads, beyond the app list: each needs its Android access. */
export type RuleNeeds = { readonly usage: boolean; readonly notifications: boolean };

function conditionNeeds(condition: AppCondition): RuleNeeds {
  return { usage: condition.kind === 'used', notifications: condition.kind === 'notifications' };
}

function sortNeedsUsage(sort: AppSort): boolean {
  return sort.by === 'recent' || sort.by === 'usage';
}

export function ruleNeeds(rule: AppRule): RuleNeeds {
  const each = rule.conditions.map(conditionNeeds);
  return { usage: sortNeedsUsage(rule.sort) || each.some(needs => needs.usage), notifications: each.some(needs => needs.notifications) };
}

/** True when the rule reads data that the phone does not give yet: its tile shows an Allow note. */
export function missingAccess(rule: AppRule, facts: Pick<RuleFacts, 'recents' | 'notifications'>): RuleNeeds {
  const needs = ruleNeeds(rule);
  return { usage: needs.usage && !facts.recents.access, notifications: needs.notifications && !facts.notifications.access };
}

function holds(text: string, part: string): boolean {
  return text.toLocaleLowerCase().includes(part.trim().toLocaleLowerCase());
}

function test(condition: AppCondition, app: AppEntry, facts: RuleFacts): boolean {
  switch (condition.kind) {
    case 'used': {
      const last = facts.recents.usage[app.packageName]?.last;
      return last !== undefined && last >= facts.now - condition.days * DAY_MS;
    }
    case 'installed': {
      const since = facts.now - condition.days * DAY_MS;
      return (app.installed !== undefined && app.installed >= since) || (condition.updates && app.updated !== undefined && app.updated >= since);
    }
    case 'category':
      return categoryOf(app) === condition.category;
    case 'tag':
      return hasTag(facts.tags, app.packageName, condition.tag);
    case 'label':
      return holds(app.label, condition.text);
    case 'package':
      return holds(app.packageName, condition.text);
    case 'notOnHome':
      return !facts.onHome.has(app.packageName);
    case 'notifications':
      return (facts.notifications.counts[app.packageName] ?? 0) > 0;
  }
}

/** Larger first; a missing value last. */
function newest(a: number | undefined, b: number | undefined): number {
  return (b ?? -Infinity) - (a ?? -Infinity) || 0;
}

function compare(sort: AppSort, facts: RuleFacts): (a: AppEntry, b: AppEntry) => number {
  const byName = (a: AppEntry, b: AppEntry) => a.label.localeCompare(b.label) || a.packageName.localeCompare(b.packageName);
  const usage = facts.recents.usage;
  const first = (() => {
    switch (sort.by) {
      case 'recent':
        return (a: AppEntry, b: AppEntry) => newest(usage[a.packageName]?.last, usage[b.packageName]?.last);
      case 'usage':
        return (a: AppEntry, b: AppEntry) => newest(usage[a.packageName]?.[sort.window], usage[b.packageName]?.[sort.window]);
      case 'name':
        return () => 0;
      case 'installed':
        return (a: AppEntry, b: AppEntry) => newest(a.installed, b.installed);
      case 'updated':
        return (a: AppEntry, b: AppEntry) => newest(a.updated, b.updated);
    }
  })();
  return (a, b) => first(a, b) || byName(a, b);
}

/**
 * The apps of the rule: the pinned apps that are installed, in their order, then the apps that match, without excluded
 * apps and (unless `hidden`) hidden apps, in the rule's order. At most `limit` in all.
 */
export function ruleApps(rule: AppRule, facts: RuleFacts): AppEntry[] {
  const byPackage = new Map(facts.apps.map(app => [app.packageName, app]));
  const pinned = rule.pinned.flatMap(name => byPackage.get(name) ?? []);
  const skip = new Set([...rule.exclude, ...rule.pinned]);
  const matched = facts.apps
    .filter(app => !skip.has(app.packageName) && (rule.hidden || !app.hidden) && matches(rule.match, rule.conditions, condition => test(condition, app, facts)))
    .sort(compare(rule.sort, facts));
  return [...pinned, ...matched].slice(0, rule.limit);
}
