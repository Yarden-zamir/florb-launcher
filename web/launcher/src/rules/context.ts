/**
 * Context rules (docs/rules.md): conditions that test the moment, not an app. A focus mode (README R81, R82) holds one
 * in `when`; the phone turns the mode on while the rule matches. The phone tests them (FocusRules.kt), so Wi-Fi and
 * Bluetooth names never leave it; this file has the types, the parser and the words, for the layout editor and the
 * pages. Pure TypeScript without DOM types.
 */
import { MATCHES, ruleText, type Match } from './rule';

/** Days as JavaScript's `Date.getDay`: 0 is Sunday. */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_NAMES: Readonly<Record<Weekday, string>> = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };

/** Minutes since midnight: 0 to 1439. */
export const DAY_MINUTES = 1440;

export type ContextCondition =
  /**
   * From `from` to `to` (minutes since midnight, `to` not included) on `days`. A window with `to` before `from` runs
   * past midnight: `days` are the days on which it starts. `from` equal to `to` is the whole day.
   */
  | { readonly kind: 'time'; readonly from: number; readonly to: number; readonly days: ReadonlyArray<Weekday> }
  /** The phone is on the Wi-Fi network `ssid` (any case). Android shows the name only with Location access. */
  | { readonly kind: 'wifi'; readonly ssid: string }
  /** A Bluetooth device named `name` (any case) is connected. Needs the Nearby devices access. */
  | { readonly kind: 'bluetooth'; readonly name: string }
  | { readonly kind: 'charging' }
  /** Wired, USB or Bluetooth headphones are connected. */
  | { readonly kind: 'headphones' };
export type ContextConditionKind = ContextCondition['kind'];
export const CONTEXT_CONDITION_KINDS: ReadonlyArray<ContextConditionKind> = ['time', 'wifi', 'bluetooth', 'charging', 'headphones'];

/** `conditions` combine by `match`; a rule has 1 to `CONTEXT_LIMITS.conditions`. */
export type ContextRule = { readonly match: Match; readonly conditions: ReadonlyArray<ContextCondition> };

export const CONTEXT_LIMITS = { conditions: 10, name: 64 } as const;

/** The Android access that a rule needs on the phone: Location for Wi-Fi names, Nearby devices for Bluetooth names. */
export type ContextNeeds = { readonly location: boolean; readonly bluetooth: boolean };

export function contextNeeds(rule: ContextRule): ContextNeeds {
  return { location: rule.conditions.some(each => each.kind === 'wifi'), bluetooth: rule.conditions.some(each => each.kind === 'bluetooth') };
}

type Fail = (message: string) => never;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function minute(value: unknown, what: string, fail: Fail): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= DAY_MINUTES) {
    fail(`${what} is not a minute of the day from 0 to ${DAY_MINUTES - 1}`);
  }
  return value;
}

function parseCondition(value: unknown, what: string, fail: Fail): ContextCondition {
  if (!isObject(value) || !(CONTEXT_CONDITION_KINDS as ReadonlyArray<unknown>).includes(value.kind)) {
    fail(`${what}.kind is not one of ${CONTEXT_CONDITION_KINDS.join(', ')}`);
  }
  const kind = value.kind as ContextConditionKind;
  switch (kind) {
    case 'time': {
      const days = value.days;
      if (!Array.isArray(days) || days.length === 0 || days.some(day => !(WEEKDAYS as ReadonlyArray<unknown>).includes(day)) || new Set(days).size !== days.length) {
        fail(`${what}.days is not a list of 1 to 7 days from 0 (Sunday) to 6`);
      }
      return { kind, from: minute(value.from, `${what}.from`, fail), to: minute(value.to, `${what}.to`, fail), days: days as Weekday[] };
    }
    case 'wifi':
      return { kind, ssid: ruleText(value.ssid, CONTEXT_LIMITS.name, `${what}.ssid`, fail) };
    case 'bluetooth':
      return { kind, name: ruleText(value.name, CONTEXT_LIMITS.name, `${what}.name`, fail) };
    case 'charging':
    case 'headphones':
      return { kind };
  }
}

export function parseContextRule(value: unknown, what: string, fail: Fail): ContextRule {
  if (!isObject(value) || !Array.isArray(value.conditions) || value.conditions.length === 0 || value.conditions.length > CONTEXT_LIMITS.conditions) {
    fail(`${what} is not {match, conditions} with 1 to ${CONTEXT_LIMITS.conditions} conditions`);
  }
  if (!(MATCHES as ReadonlyArray<unknown>).includes(value.match)) {
    fail(`${what}.match is not one of ${MATCHES.join(', ')}`);
  }
  return { match: value.match as Match, conditions: value.conditions.map((each, index) => parseCondition(each, `${what}.conditions[${index}]`, fail)) };
}

// --- Words ----------------------------------------------------------------------------------------------------------

export const CONTEXT_LABELS: Readonly<Record<ContextConditionKind, string>> = {
  time: 'Time',
  wifi: 'Wi-Fi',
  bluetooth: 'Bluetooth device',
  charging: 'Charging',
  headphones: 'Headphones',
};

/** `HH:MM` of a minute of the day. */
export function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** The minute of the day of `HH:MM`, or null. */
export function parseClock(text: string): number | null {
  const [hours, minutes, ...rest] = text.split(':');
  const h = Number(hours);
  const m = Number(minutes);
  if (rest.length > 0 || hours === '' || minutes === undefined || minutes.length !== 2 || !Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function contextText(condition: ContextCondition): string {
  switch (condition.kind) {
    case 'time': {
      const days = condition.days.length === 7 ? 'every day' : [...condition.days].sort().map(day => WEEKDAY_NAMES[day]).join(', ');
      return condition.from === condition.to ? `All day, ${days}` : `${clock(condition.from)} to ${clock(condition.to)}, ${days}`;
    }
    case 'wifi':
      return `On Wi-Fi ${condition.ssid}`;
    case 'bluetooth':
      return `${condition.name} connected`;
    case 'charging':
      return 'Charging';
    case 'headphones':
      return 'Headphones connected';
  }
}

/** A new condition of `kind` for the editor forms. */
export function newContextCondition(kind: ContextConditionKind): ContextCondition {
  switch (kind) {
    case 'time':
      return { kind, from: 9 * 60, to: 17 * 60, days: [1, 2, 3, 4, 5] };
    case 'wifi':
      return { kind, ssid: 'Office' };
    case 'bluetooth':
      return { kind, name: 'Car' };
    case 'charging':
    case 'headphones':
      return { kind };
  }
}
