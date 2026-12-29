/**
 * Search settings (README R54, R64): the sources, their order and size, what contacts show, the web search engine,
 * recent results, behaviour, the apps that handle actions, and the swipe actions of rows. They are launcher data
 * (`searchSettings`), so they sync like the grid settings; they hold package names and choices, no private data. The
 * phone reads `handlers` and `engine` again when it builds an intent (`SearchPolicy.kt`), so a page cannot go around
 * them.
 *
 * Every field but `off` is optional: a layout of 2.10 and earlier stays valid, and a missing field is its default.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { isPackageName, type ContactDetailKind, type Json, type SearchHandlerKind } from '../protocol';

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

/**
 * The groups of rows that the page knows at once, in their default order. Contacts, events and provider rows come
 * later, so they always go after these: a late answer never moves a row that shows (README R34).
 */
export const ORDERED_GROUPS = [
  { id: 'typed', label: 'Typed actions' },
  { id: 'math', label: 'Sums and units' },
  { id: 'apps', label: 'Apps' },
  { id: 'settings', label: 'Settings pages' },
  { id: 'shortcuts', label: 'App shortcuts' },
  { id: 'web', label: 'Web search and maps' },
] as const;
export type OrderedGroup = (typeof ORDERED_GROUPS)[number]['id'];

/**
 * The groups with a row limit: the default and the most. The phone answers at most 8 contacts and 6 events, and a
 * launcher pane at most 8 rows, so those cannot go higher.
 */
export const LIMITED_GROUPS = [
  { id: 'apps', label: 'Apps', initial: 12, most: 20 },
  { id: 'shortcuts', label: 'App shortcuts', initial: 6, most: 20 },
  { id: 'settings', label: 'Settings pages', initial: 4, most: 20 },
  { id: 'contacts', label: 'Contacts', initial: 8, most: 8 },
  { id: 'events', label: 'Calendar events', initial: 6, most: 6 },
  { id: 'providerItems', label: 'Rows of each launcher pane', initial: 8, most: 8 },
] as const;
export type LimitedGroup = (typeof LIMITED_GROUPS)[number]['id'];

/** The detail kinds that contacts can show. `app` (WhatsApp, Telegram…) has its own switch: `contactApps`. */
export const CONTACT_DETAIL_CHOICES = [
  { id: 'phone', label: 'Phone numbers' },
  { id: 'email', label: 'Emails' },
  { id: 'address', label: 'Addresses' },
  { id: 'website', label: 'Websites' },
  { id: 'event', label: 'Birthdays and dates' },
  { id: 'note', label: 'Notes' },
] as const satisfies ReadonlyArray<{ readonly id: Exclude<ContactDetailKind, 'app'>; readonly label: string }>;
export type ShownDetailKind = (typeof CONTACT_DETAIL_CHOICES)[number]['id'];

/** The kinds of actions that search hands to other apps. The same list as `SearchPolicy.Kind` in SearchPolicy.kt. */
export const HANDLER_KINDS = [
  { id: 'call', label: 'Call' },
  { id: 'message', label: 'Message' },
  { id: 'email', label: 'Email' },
  { id: 'navigate', label: 'Navigate' },
  { id: 'link', label: 'Open link' },
  { id: 'web', label: 'Web search' },
] as const satisfies ReadonlyArray<{ readonly id: SearchHandlerKind; readonly label: string }>;
export type HandlerKind = SearchHandlerKind;

/** At most this many apps in each list of `handlers`. The same limit as `SearchPolicy.APPS_LIMIT`. */
export const HANDLER_APPS_LIMIT = 100;

export type Handlers = {
  /** The app for each kind; a missing kind: Android's default app. */
  readonly defaults: Readonly<Partial<Record<HandlerKind, string>>>;
  /** Apps that never handle that kind: no button of theirs shows, and the phone never picks them. */
  readonly blocked: Readonly<Partial<Record<HandlerKind, ReadonlyArray<string>>>>;
  /** Apps that never show in search: no row, no button, no handler. */
  readonly hidden: ReadonlyArray<string>;
};

export const ENGINES = [
  { id: 'google', label: 'Google', template: 'https://www.google.com/search?q=%s' },
  { id: 'duckduckgo', label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  { id: 'kagi', label: 'Kagi', template: 'https://kagi.com/search?q=%s' },
] as const;
export type Engine = { readonly kind: (typeof ENGINES)[number]['id'] } | { readonly kind: 'custom'; readonly template: string };
/** The longest custom template. The same limit as `SearchPolicy.TEMPLATE_LIMIT`. */
export const TEMPLATE_LIMIT = 500;

export const RECENTS_KEEP = { min: 0, max: 100, initial: 40 } as const;

/** The result types that have swipe actions, and the actions that each one offers. */
export const SWIPE_TYPES = {
  contact: { label: 'Contacts', actions: ['call', 'message', 'email', 'navigate', 'open', 'addToHome'] },
  app: { label: 'Apps', actions: ['open', 'appInfo', 'addToHome', 'uninstall'] },
  shortcut: { label: 'Shortcuts', actions: ['open', 'addToHome'] },
  event: { label: 'Calendar events', actions: ['open', 'navigate'] },
  number: { label: 'Typed numbers', actions: ['call', 'message', 'whatsapp', 'copy'] },
  email: { label: 'Typed emails', actions: ['email', 'copy'] },
  web: { label: 'Web search and links', actions: ['open', 'addToHome', 'copy'] },
  provider: { label: 'Launcher pane rows', actions: ['open', 'addToHome'] },
} as const;
export type SwipeType = keyof typeof SWIPE_TYPES;
export type SwipeAction = (typeof SWIPE_TYPES)[SwipeType]['actions'][number];
export type SwipePair = { readonly right: SwipeAction | null; readonly left: SwipeAction | null };
export const SWIPE_ACTION_NAMES: { readonly [A in SwipeAction]: string } = {
  call: 'Call',
  message: 'Message',
  email: 'Email',
  navigate: 'Navigate',
  open: 'Open',
  addToHome: 'Add to Home',
  appInfo: 'App info',
  uninstall: 'Uninstall',
  whatsapp: 'WhatsApp',
  copy: 'Copy',
};

export const DEFAULT_SWIPES: { readonly [T in SwipeType]: SwipePair } = {
  contact: { right: 'call', left: 'message' },
  app: { right: 'appInfo', left: 'addToHome' },
  shortcut: { right: null, left: null },
  event: { right: 'open', left: 'navigate' },
  number: { right: 'call', left: 'message' },
  email: { right: null, left: null },
  web: { right: null, left: null },
  provider: { right: null, left: null },
};

export type SearchSettings = {
  /** The sources that are off. Every source is on by default. */
  readonly off: ReadonlySet<SearchSource>;
  readonly order: ReadonlyArray<OrderedGroup>;
  readonly max: { readonly [G in LimitedGroup]: number };
  readonly contactDetails: ReadonlySet<ShownDetailKind>;
  /** Buttons and rows of apps on contacts (WhatsApp, Telegram…) and the person shortcuts of apps. */
  readonly contactApps: boolean;
  readonly engine: Engine;
  readonly recents: { readonly keep: number; readonly record: boolean };
  readonly enterOpensFirst: boolean;
  readonly keyboardAtOnce: boolean;
  /** `start`: an app or a shortcut matches at the start of a word only. */
  readonly match: 'anywhere' | 'start';
  readonly handlers: Handlers;
  readonly swipes: { readonly [T in SwipeType]: SwipePair };
  /** Fields that this version does not know: a newer Florb or the layout editor wrote them, and `toStored` keeps them. */
  readonly unknown: Readonly<Record<string, Json>>;
};

export const SEARCH_SETTINGS_KEY = 'searchSettings';

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  off: new Set(),
  order: ORDERED_GROUPS.map(group => group.id),
  max: Object.fromEntries(LIMITED_GROUPS.map(group => [group.id, group.initial])) as SearchSettings['max'],
  contactDetails: new Set(CONTACT_DETAIL_CHOICES.map(choice => choice.id)),
  contactApps: true,
  engine: { kind: 'google' },
  recents: { keep: RECENTS_KEEP.initial, record: true },
  enterOpensFirst: true,
  keyboardAtOnce: true,
  match: 'anywhere',
  handlers: { defaults: {}, blocked: {}, hidden: [] },
  swipes: DEFAULT_SWIPES,
  unknown: {},
};
// --- Reading ---------------------------------------------------------------------------------------------------------

type JsonObject = { readonly [key: string]: Json };

function fail(what: string): never {
  throw new TypeError(`${SEARCH_SETTINGS_KEY}.${what}`);
}

function objectOf(value: Json | undefined, what: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${what} is not an object`);
  }
  return value as JsonObject;
}

function oneOf<T extends string>(value: Json | undefined, options: ReadonlyArray<T>, what: string): T {
  if (typeof value !== 'string' || !(options as ReadonlyArray<string>).includes(value)) {
    fail(`${what} is not one of ${options.join(', ')}`);
  }
  return value as T;
}

function listOf<T extends string>(value: Json | undefined, options: ReadonlyArray<T>, what: string): T[] {
  if (!Array.isArray(value)) {
    fail(`${what} is not a list`);
  }
  const list = value.map((item, index) => oneOf(item, options, `${what}[${index}]`));
  if (new Set(list).size !== list.length) {
    fail(`${what} has an entry twice`);
  }
  return list;
}

function whole(value: Json | undefined, min: number, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${what} is not a whole number from ${min} to ${max}`);
  }
  return value;
}

function flag(value: Json | undefined, what: string): boolean {
  if (typeof value !== 'boolean') {
    fail(`${what} is not true or false`);
  }
  return value;
}

function packages(value: Json | undefined, what: string): string[] {
  if (!Array.isArray(value) || value.length > HANDLER_APPS_LIMIT || !value.every(isPackageName) || new Set(value).size !== value.length) {
    fail(`${what} is not a list of at most ${HANDLER_APPS_LIMIT} different package names`);
  }
  return value as string[];
}

/** A custom engine: an https address with `%s` where the query goes. The same rule as `SearchPolicy.isTemplate`. */
export function isEngineTemplate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= TEMPLATE_LIMIT &&
    value.startsWith('https://') &&
    value.length > 'https://'.length &&
    value.includes('%s') &&
    ![...value].some(char => char <= ' ' || char === '"' || char === '<' || char === '>' || char === '\\')
  );
}

const HANDLER_IDS = HANDLER_KINDS.map(kind => kind.id);

function parseHandlers(value: Json | undefined): Handlers {
  if (value === undefined) {
    return DEFAULT_SEARCH_SETTINGS.handlers;
  }
  const object = objectOf(value, 'handlers');
  const defaults: Partial<Record<HandlerKind, string>> = {};
  for (const [kind, app] of Object.entries(objectOf(object.defaults ?? {}, 'handlers.defaults'))) {
    const id = oneOf(kind, HANDLER_IDS, 'handlers.defaults key');
    if (!isPackageName(app)) {
      fail(`handlers.defaults.${kind} is not a package name`);
    }
    defaults[id] = app;
  }
  const blocked: Partial<Record<HandlerKind, ReadonlyArray<string>>> = {};
  for (const [kind, apps] of Object.entries(objectOf(object.blocked ?? {}, 'handlers.blocked'))) {
    blocked[oneOf(kind, HANDLER_IDS, 'handlers.blocked key')] = packages(apps, `handlers.blocked.${kind}`);
  }
  for (const [kind, app] of Object.entries(defaults)) {
    if (blocked[kind as HandlerKind]?.includes(app) === true) {
      fail(`handlers: ${app} is the default and blocked for ${kind}`);
    }
  }
  return { defaults, blocked, hidden: object.hidden === undefined ? [] : packages(object.hidden, 'handlers.hidden') };
}

function parseEngine(value: Json | undefined): Engine {
  if (value === undefined) {
    return DEFAULT_SEARCH_SETTINGS.engine;
  }
  const object = objectOf(value, 'engine');
  const kind = oneOf(object.kind, [...ENGINES.map(engine => engine.id), 'custom'] as const, 'engine.kind');
  if (kind !== 'custom') {
    return { kind };
  }
  if (!isEngineTemplate(object.template)) {
    fail(`engine.template is not an https address with %s, of at most ${TEMPLATE_LIMIT} characters`);
  }
  return { kind, template: object.template };
}

function parseSwipes(value: Json | undefined): SearchSettings['swipes'] {
  if (value === undefined) {
    return DEFAULT_SWIPES;
  }
  const object = objectOf(value, 'swipes');
  const swipes = { ...DEFAULT_SWIPES };
  for (const [type, pair] of Object.entries(object)) {
    const id = oneOf(type, Object.keys(SWIPE_TYPES) as SwipeType[], 'swipes key');
    const sides = objectOf(pair, `swipes.${type}`);
    const actions: ReadonlyArray<string> = SWIPE_TYPES[id].actions;
    const side = (name: 'right' | 'left'): SwipeAction | null => {
      const chosen = sides[name];
      if (chosen === undefined) {
        return DEFAULT_SWIPES[id][name];
      }
      return chosen === null ? null : (oneOf(chosen, actions, `swipes.${type}.${name}`) as SwipeAction);
    };
    swipes[id] = { right: side('right'), left: side('left') };
  }
  return swipes;
}

const SOURCE_IDS = SEARCH_SOURCES.map(source => source.id);

/** The stored settings; no value gives the defaults. Throws a `TypeError` with the first problem. */
export function parseSearchSettings(value: Json | undefined): SearchSettings {
  if (value === undefined) {
    return DEFAULT_SEARCH_SETTINGS;
  }
  const object = objectOf(value, '(settings)');
  const known = ['off', 'order', 'max', 'contactDetails', 'contactApps', 'engine', 'recents', 'enterOpensFirst', 'keyboardAtOnce', 'match', 'handlers', 'swipes'];
  const d = DEFAULT_SEARCH_SETTINGS;
  const order = object.order === undefined ? d.order : listOf(object.order, d.order, 'order');
  if (order.length !== d.order.length) {
    fail(`order does not name every group: ${d.order.join(', ')}`);
  }
  const max = { ...d.max };
  for (const [group, count] of Object.entries(object.max === undefined ? {} : objectOf(object.max, 'max'))) {
    const entry = LIMITED_GROUPS.find(limited => limited.id === group) ?? fail(`max.${group} is not a group with a limit`);
    max[entry.id] = whole(count, 1, entry.most, `max.${group}`);
  }
  const recents = object.recents === undefined ? undefined : objectOf(object.recents, 'recents');
  return {
    off: new Set(object.off === undefined ? [] : listOf(object.off, SOURCE_IDS, 'off')),
    order,
    max,
    contactDetails: object.contactDetails === undefined ? d.contactDetails : new Set(listOf(object.contactDetails, CONTACT_DETAIL_CHOICES.map(choice => choice.id), 'contactDetails')),
    contactApps: object.contactApps === undefined ? d.contactApps : flag(object.contactApps, 'contactApps'),
    engine: parseEngine(object.engine),
    recents:
      recents === undefined
        ? d.recents
        : {
            keep: recents.keep === undefined ? d.recents.keep : whole(recents.keep, RECENTS_KEEP.min, RECENTS_KEEP.max, 'recents.keep'),
            record: recents.record === undefined ? d.recents.record : flag(recents.record, 'recents.record'),
          },
    enterOpensFirst: object.enterOpensFirst === undefined ? d.enterOpensFirst : flag(object.enterOpensFirst, 'enterOpensFirst'),
    keyboardAtOnce: object.keyboardAtOnce === undefined ? d.keyboardAtOnce : flag(object.keyboardAtOnce, 'keyboardAtOnce'),
    match: object.match === undefined ? d.match : oneOf(object.match, ['anywhere', 'start'] as const, 'match'),
    handlers: parseHandlers(object.handlers),
    swipes: parseSwipes(object.swipes),
    unknown: Object.fromEntries(Object.entries(object).filter(([key]) => !known.includes(key))),
  };
}

// --- Writing ---------------------------------------------------------------------------------------------------------

/** The settings as stored data: only what differs from the defaults, so a layout stays short. */
export function toStored(settings: SearchSettings): Json {
  const d = DEFAULT_SEARCH_SETTINGS;
  const out: { [key: string]: Json } = { ...settings.unknown, off: SOURCE_IDS.filter(id => settings.off.has(id)) };
  if (settings.order.join() !== d.order.join()) {
    out.order = [...settings.order];
  }
  const max = Object.fromEntries(LIMITED_GROUPS.filter(group => settings.max[group.id] !== group.initial).map(group => [group.id, settings.max[group.id]]));
  if (Object.keys(max).length > 0) {
    out.max = max;
  }
  if (settings.contactDetails.size !== d.contactDetails.size) {
    out.contactDetails = CONTACT_DETAIL_CHOICES.map(choice => choice.id).filter(id => settings.contactDetails.has(id));
  }
  if (!settings.contactApps) {
    out.contactApps = false;
  }
  if (settings.engine.kind !== 'google') {
    out.engine = settings.engine.kind === 'custom' ? { kind: 'custom', template: settings.engine.template } : { kind: settings.engine.kind };
  }
  if (settings.recents.keep !== d.recents.keep || settings.recents.record !== d.recents.record) {
    out.recents = { keep: settings.recents.keep, record: settings.recents.record };
  }
  for (const key of ['enterOpensFirst', 'keyboardAtOnce'] as const) {
    if (settings[key] !== d[key]) {
      out[key] = settings[key];
    }
  }
  if (settings.match !== d.match) {
    out.match = settings.match;
  }
  const { defaults, blocked, hidden } = settings.handlers;
  const blockedLists = Object.fromEntries(Object.entries(blocked).filter(([, apps]) => apps !== undefined && apps.length > 0)) as { [key: string]: Json };
  if (Object.keys(defaults).length > 0 || Object.keys(blockedLists).length > 0 || hidden.length > 0) {
    out.handlers = { defaults: { ...defaults } as { [key: string]: Json }, blocked: blockedLists, hidden: [...hidden] };
  }
  const swipes = Object.fromEntries(
    (Object.keys(SWIPE_TYPES) as SwipeType[])
      .filter(type => settings.swipes[type].right !== DEFAULT_SWIPES[type].right || settings.swipes[type].left !== DEFAULT_SWIPES[type].left)
      .map(type => [type, { right: settings.swipes[type].right, left: settings.swipes[type].left }]),
  );
  if (Object.keys(swipes).length > 0) {
    out.swipes = swipes;
  }
  return out;
}

export function isOn(settings: SearchSettings, source: SearchSource): boolean {
  return !settings.off.has(source);
}

/** The settings with one source turned on or off, as stored data. */
export function withSource(settings: SearchSettings, source: SearchSource, on: boolean): Json {
  const off = new Set(settings.off);
  if (on) {
    off.delete(source);
  } else {
    off.add(source);
  }
  return toStored({ ...settings, off });
}

// --- Handlers ----------------------------------------------------------------------------------------------------------

/** True when `app` may show or act for `kind`: not hidden and not blocked for it. */
export function mayHandle(settings: SearchSettings, kind: HandlerKind, app: string): boolean {
  return !settings.handlers.hidden.includes(app) && settings.handlers.blocked[kind]?.includes(app) !== true;
}

export function isHidden(settings: SearchSettings, app: string): boolean {
  return settings.handlers.hidden.includes(app);
}

/** The settings with `app` blocked for `kind` (or hidden in all of search, for `kind` null). A default for it goes. */
export function withBlocked(settings: SearchSettings, kind: HandlerKind | null, app: string): SearchSettings {
  const { defaults, blocked, hidden } = settings.handlers;
  if (kind === null) {
    const without = Object.fromEntries(Object.entries(defaults).filter(([, chosen]) => chosen !== app));
    return { ...settings, handlers: { defaults: without, blocked, hidden: hidden.includes(app) ? hidden : [...hidden, app].slice(-HANDLER_APPS_LIMIT) } };
  }
  const list = blocked[kind] ?? [];
  const nextDefaults = { ...defaults };
  if (nextDefaults[kind] === app) {
    delete nextDefaults[kind];
  }
  return { ...settings, handlers: { defaults: nextDefaults, blocked: { ...blocked, [kind]: list.includes(app) ? list : [...list, app].slice(-HANDLER_APPS_LIMIT) }, hidden } };
}

/** The settings with `app` allowed again for `kind` (or shown again in search, for `kind` null). */
export function withAllowed(settings: SearchSettings, kind: HandlerKind | null, app: string): SearchSettings {
  const { defaults, blocked, hidden } = settings.handlers;
  if (kind === null) {
    return { ...settings, handlers: { defaults, blocked, hidden: hidden.filter(entry => entry !== app) } };
  }
  return { ...settings, handlers: { defaults, blocked: { ...blocked, [kind]: (blocked[kind] ?? []).filter(entry => entry !== app) }, hidden } };
}

/** The settings with `app` as the default for `kind`, or Android's default for null. It leaves the blocked list. */
export function withDefault(settings: SearchSettings, kind: HandlerKind, app: string | null): SearchSettings {
  const defaults = { ...settings.handlers.defaults };
  if (app === null) {
    delete defaults[kind];
    return { ...settings, handlers: { ...settings.handlers, defaults } };
  }
  defaults[kind] = app;
  return withAllowed(withAllowed({ ...settings, handlers: { ...settings.handlers, defaults } }, kind, app), null, app);
}

// --- Web search --------------------------------------------------------------------------------------------------------

/** The address of a web search for `query` with the chosen engine. The same rule as `SearchPolicy.webAddress`. */
export function webSearchAddress(query: string, engine: Engine = DEFAULT_SEARCH_SETTINGS.engine): string {
  const template = engine.kind === 'custom' ? engine.template : ENGINES.find(entry => entry.id === engine.kind)?.template;
  if (template === undefined) {
    throw new TypeError(`Unknown engine ${engine.kind}`);
  }
  return template.split('%s').join(encodeURIComponent(query));
}
