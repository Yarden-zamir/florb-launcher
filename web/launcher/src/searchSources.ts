/**
 * The sources of the search pane (README R34, R53, R54) that need no launcher: the calculator, unit conversion, typed
 * numbers, emails and links, settings pages, app actions, maps, and the order of all results. The panel
 * (ui/SearchPanel.tsx) adds the sources that the launcher answers later: contacts, calendar events and the search
 * providers of launcher panes.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { TILE_LIMITS, type IconTile } from './model';
import {
  DETAIL_ACTIONS,
  isHttpsAddress,
  type AppEntry,
  type AppShortcut,
  type CalendarEvent,
  type Contact,
  type ContactAction,
  type ContactDetail,
  type ContactDetailKind,
  type ProviderItem,
  type QuickAction,
  type SettingsPage,
} from './protocol';
import { matchRank, searchApps } from './search';
import { formatContactDate } from './searchFormat';
import {
  DEFAULT_SEARCH_SETTINGS,
  isHidden,
  isOn,
  mayHandle,
  webSearchAddress,
  type Engine,
  type HandlerKind,
  type OrderedGroup,
  type SearchSettings,
  type SwipeAction,
  type SwipeType,
} from './searchSettings';

/** A shortcut with its app. */
export type ShortcutOfApp = { readonly shortcut: AppShortcut; readonly app: AppEntry };

/** The contact of a detail row: its lookup key and its name. */
export type ContactName = { readonly key: string; readonly name: string };

/** Where a settings row goes: an Android settings page, Florb's settings, or the search settings sheet. */
export type SettingTarget = { readonly kind: 'android'; readonly page: SettingsPage } | { readonly kind: 'florb' } | { readonly kind: 'search' };

/** A settings row. `id` is unique. */
export type SettingEntry = { readonly id: string; readonly title: string; readonly target: SettingTarget };

/** One row of the search results. `key` is unique within one result list. */
export type SearchResult =
  | { readonly kind: 'calc'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'convert'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'app'; readonly key: string; readonly app: AppEntry }
  | { readonly kind: 'shortcut'; readonly key: string; readonly shortcut: AppShortcut; readonly app: AppEntry }
  | { readonly kind: 'web'; readonly key: string; readonly query: string }
  /** The head of a contact's group: a tap opens the card. `shortcuts`: the person's app shortcuts, as buttons. */
  | { readonly kind: 'contact'; readonly key: string; readonly contact: Contact; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }
  /** A detail of a contact and what a tap does with it (README R53). */
  | { readonly kind: 'detail'; readonly key: string; readonly contact: ContactName; readonly detail: ContactDetail; readonly action: ContactAction }
  /** App shortcuts of one person who is not in the contacts (or with contacts off), as buttons. */
  | { readonly kind: 'people'; readonly key: string; readonly name: string; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }
  | { readonly kind: 'event'; readonly key: string; readonly event: CalendarEvent }
  | { readonly kind: 'setting'; readonly key: string; readonly setting: SettingEntry }
  | { readonly kind: 'appAction'; readonly key: string; readonly app: AppEntry; readonly action: 'uninstall' | 'info' }
  /** A typed phone number, email address or link, or a place (README R54). */
  | { readonly kind: 'quick'; readonly key: string; readonly action: QuickAction; readonly value: string }
  | {
      readonly kind: 'provider';
      readonly key: string;
      readonly paneId: string;
      readonly providerName: string;
      /** The provider's own icon (`searchProvider`): it shows when the item has none. */
      readonly providerIcon?: string;
      readonly item: ProviderItem;
    };

/** The most rows of each source. */
export const SEARCH_LIMITS = { apps: 12, shortcuts: 6, contacts: 8, providerItems: 8, settings: 4, appActions: 3, events: 6 } as const;

// --- Calculator -------------------------------------------------------------------------------------------------

type Token = { readonly kind: 'number'; readonly value: number } | { readonly kind: 'op'; readonly op: string };

const OPERATORS = '+-*/^%()';
const DIGITS = '0123456789.';

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === ' ') {
      index++;
    } else if (DIGITS.includes(char)) {
      let end = index;
      while (end < text.length && DIGITS.includes(text[end])) {
        end++;
      }
      const part = text.slice(index, end);
      // `Number('.')` and `Number('1.2.3')` are NaN; `Number('')` cannot happen here.
      const value = Number(part);
      if (!Number.isFinite(value)) {
        return null;
      }
      tokens.push({ kind: 'number', value });
      index = end;
    } else {
      const op = char === '×' || char === 'x' ? '*' : char === '÷' ? '/' : char === '−' ? '-' : char;
      if (!OPERATORS.includes(op)) {
        return null;
      }
      tokens.push({ kind: 'op', op });
      index++;
    }
  }
  return tokens;
}

/**
 * A recursive descent parser: `sum = product (('+' | '-') product)*`, `product = power (('*' | '/') power)*`,
 * `unary = ('-' | '+') unary | power`, `power = postfix ('^' unary)?`, `postfix = atom '%'?`, `atom = number | '(' sum ')'`.
 * So `-2^2` is -4 and `2^-1` is 0.5, as on a calculator.
 * Throws on a syntax problem.
 */
function evaluate(tokens: ReadonlyArray<Token>): number {
  let position = 0;
  const peek = (): Token | undefined => tokens[position];
  const takeOp = (ops: string): string | null => {
    const token = peek();
    if (token?.kind === 'op' && ops.includes(token.op)) {
      position++;
      return token.op;
    }
    return null;
  };
  const atom = (): number => {
    const token = peek();
    if (token === undefined) {
      throw new SyntaxError('The expression ends early');
    }
    position++;
    if (token.kind === 'number') {
      return token.value;
    }
    if (token.op !== '(') {
      throw new SyntaxError(`Unexpected ${token.op}`);
    }
    const value = sum();
    if (takeOp(')') === null) {
      throw new SyntaxError('A bracket is not closed');
    }
    return value;
  };
  const postfix = (): number => {
    const value = atom();
    return takeOp('%') === null ? value : value / 100;
  };
  const power = (): number => {
    const base = postfix();
    return takeOp('^') === null ? base : base ** unary();
  };
  const unary = (): number => (takeOp('-') !== null ? -unary() : takeOp('+') !== null ? unary() : power());
  const product = (): number => {
    let value = unary();
    for (let op = takeOp('*/'); op !== null; op = takeOp('*/')) {
      const right = unary();
      value = op === '*' ? value * right : value / right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    for (let op = takeOp('+-'); op !== null; op = takeOp('+-')) {
      const right = product();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };
  const value = sum();
  if (position !== tokens.length) {
    throw new SyntaxError('Text after the expression');
  }
  return value;
}

/** A number for people: at most `digits` significant digits (12 for sums, 6 for units), no exponent below 1e21. */
export function formatNumber(value: number, digits = 12): string {
  const rounded = Number(value.toPrecision(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * The value of a sum such as `12*(3+4)`, `2^10`, `15% * 80` or `7 ÷ 2`. Null for text that is not a sum, for a single
 * number, and for a result that is not a finite number (`1/0`).
 */
export function calculate(query: string): { readonly expression: string; readonly value: string } | null {
  const trimmed = query.trim();
  // "2+2=" is the same sum.
  const expression = (trimmed.endsWith('=') ? trimmed.slice(0, -1) : trimmed).trim();
  const tokens = tokenize(expression);
  if (tokens === null || !tokens.some(token => token.kind === 'op' && token.op !== '(' && token.op !== ')')) {
    return null;
  }
  // "-5" alone is a number, not a sum.
  if (tokens.length === 2 && tokens[0].kind === 'op' && tokens[0].op === '-') {
    return null;
  }
  try {
    const value = evaluate(tokens);
    return Number.isFinite(value) ? { expression, value: formatNumber(value) } : null;
  } catch (problem) {
    if (problem instanceof SyntaxError) {
      return null;
    }
    throw problem;
  }
}

// --- Units ------------------------------------------------------------------------------------------------------

type Dimension = 'length' | 'mass' | 'volume' | 'temperature' | 'speed' | 'data';

/** A unit: its dimension, the factor to the base unit of the dimension, and the unit it converts to by default. */
type Unit = { readonly symbol: string; readonly dimension: Dimension; readonly factor: number; readonly to: string };

/** Base units: metre, kilogram, litre, metre per second, byte. Temperature has its own rule (`toCelsius`). */
const UNITS: ReadonlyArray<Unit & { readonly names: ReadonlyArray<string> }> = [
  { symbol: 'mm', names: ['mm', 'millimetre', 'millimetres', 'millimeter', 'millimeters'], dimension: 'length', factor: 0.001, to: 'in' },
  { symbol: 'cm', names: ['cm', 'centimetre', 'centimetres', 'centimeter', 'centimeters'], dimension: 'length', factor: 0.01, to: 'in' },
  { symbol: 'm', names: ['m', 'metre', 'metres', 'meter', 'meters'], dimension: 'length', factor: 1, to: 'ft' },
  { symbol: 'km', names: ['km', 'kilometre', 'kilometres', 'kilometer', 'kilometers'], dimension: 'length', factor: 1000, to: 'mi' },
  { symbol: 'in', names: ['in', 'inch', 'inches', '"'], dimension: 'length', factor: 0.0254, to: 'cm' },
  { symbol: 'ft', names: ['ft', 'foot', 'feet', "'"], dimension: 'length', factor: 0.3048, to: 'm' },
  { symbol: 'yd', names: ['yd', 'yard', 'yards'], dimension: 'length', factor: 0.9144, to: 'm' },
  { symbol: 'mi', names: ['mi', 'mile', 'miles'], dimension: 'length', factor: 1609.344, to: 'km' },
  { symbol: 'mg', names: ['mg', 'milligram', 'milligrams'], dimension: 'mass', factor: 0.000001, to: 'g' },
  { symbol: 'g', names: ['g', 'gram', 'grams'], dimension: 'mass', factor: 0.001, to: 'oz' },
  { symbol: 'kg', names: ['kg', 'kilo', 'kilos', 'kilogram', 'kilograms'], dimension: 'mass', factor: 1, to: 'lb' },
  { symbol: 'oz', names: ['oz', 'ounce', 'ounces'], dimension: 'mass', factor: 0.028349523125, to: 'g' },
  { symbol: 'lb', names: ['lb', 'lbs', 'pound', 'pounds'], dimension: 'mass', factor: 0.45359237, to: 'kg' },
  { symbol: 'st', names: ['st', 'stone', 'stones'], dimension: 'mass', factor: 6.35029318, to: 'kg' },
  { symbol: 'ml', names: ['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters'], dimension: 'volume', factor: 0.001, to: 'fl oz' },
  { symbol: 'l', names: ['l', 'litre', 'litres', 'liter', 'liters'], dimension: 'volume', factor: 1, to: 'gal' },
  { symbol: 'fl oz', names: ['floz', 'fluidounce', 'fluidounces'], dimension: 'volume', factor: 0.0295735295625, to: 'ml' },
  { symbol: 'cup', names: ['cup', 'cups'], dimension: 'volume', factor: 0.2365882365, to: 'ml' },
  { symbol: 'tbsp', names: ['tbsp', 'tablespoon', 'tablespoons'], dimension: 'volume', factor: 0.01478676478125, to: 'ml' },
  { symbol: 'tsp', names: ['tsp', 'teaspoon', 'teaspoons'], dimension: 'volume', factor: 0.00492892159375, to: 'ml' },
  { symbol: 'gal', names: ['gal', 'gallon', 'gallons'], dimension: 'volume', factor: 3.785411784, to: 'l' },
  { symbol: '°C', names: ['c', '°c', 'celsius'], dimension: 'temperature', factor: 1, to: '°F' },
  { symbol: '°F', names: ['f', '°f', 'fahrenheit'], dimension: 'temperature', factor: 1, to: '°C' },
  { symbol: 'K', names: ['k', 'kelvin'], dimension: 'temperature', factor: 1, to: '°C' },
  { symbol: 'km/h', names: ['km/h', 'kmh', 'kph'], dimension: 'speed', factor: 1 / 3.6, to: 'mph' },
  { symbol: 'mph', names: ['mph'], dimension: 'speed', factor: 0.44704, to: 'km/h' },
  { symbol: 'm/s', names: ['m/s'], dimension: 'speed', factor: 1, to: 'km/h' },
  { symbol: 'kn', names: ['kn', 'knot', 'knots'], dimension: 'speed', factor: 1852 / 3600, to: 'km/h' },
  { symbol: 'KB', names: ['kb'], dimension: 'data', factor: 1e3, to: 'B' },
  { symbol: 'MB', names: ['mb'], dimension: 'data', factor: 1e6, to: 'KB' },
  { symbol: 'GB', names: ['gb'], dimension: 'data', factor: 1e9, to: 'MB' },
  { symbol: 'TB', names: ['tb'], dimension: 'data', factor: 1e12, to: 'GB' },
  { symbol: 'B', names: ['b', 'byte', 'bytes'], dimension: 'data', factor: 1, to: 'KB' },
];

const UNIT_BY_NAME: ReadonlyMap<string, Unit> = new Map(UNITS.flatMap(unit => unit.names.map(name => [name, unit] as const)));
const UNIT_BY_SYMBOL: ReadonlyMap<string, Unit> = new Map(UNITS.map(unit => [unit.symbol, unit]));

function unitNamed(text: string): Unit | null {
  // Spaces inside a unit do not count: "fl oz" is "floz".
  return UNIT_BY_NAME.get(text.split(' ').join('').toLocaleLowerCase()) ?? null;
}

function toCelsius(value: number, unit: Unit): number {
  return unit.symbol === '°F' ? ((value - 32) * 5) / 9 : unit.symbol === 'K' ? value - 273.15 : value;
}

function fromCelsius(value: number, unit: Unit): number {
  return unit.symbol === '°F' ? (value * 9) / 5 + 32 : unit.symbol === 'K' ? value + 273.15 : value;
}

/** The number at the start of `text` and the rest: "5km" and "5 km" give 5 and "km". */
function leadingNumber(text: string): { readonly value: number; readonly rest: string } | null {
  let end = 0;
  while (end < text.length && (DIGITS.includes(text[end]) || (end === 0 && text[end] === '-'))) {
    end++;
  }
  const part = text.slice(0, end);
  const value = Number(part);
  return part === '' || part === '-' || !Number.isFinite(value) ? null : { value, rest: text.slice(end).trim() };
}

/**
 * A conversion such as `5 km to mi`, `5km in miles`, `20 c to f` or just `3 lb` (to the unit's usual partner).
 * Null when the text is not a conversion or the two units measure different things.
 */
export function convertUnits(query: string): { readonly title: string; readonly value: string } | null {
  const text = query.trim();
  // " to " wins over " in ", so "5 in to cm" means inches.
  const split = text.toLocaleLowerCase().lastIndexOf(' to ') >= 0 ? ' to ' : ' in ';
  const at = text.toLocaleLowerCase().lastIndexOf(split);
  const left = at >= 0 ? text.slice(0, at) : text;
  const right = at >= 0 ? text.slice(at + split.length).trim() : null;
  const number = leadingNumber(left);
  if (number === null || number.rest === '') {
    return null;
  }
  const from = unitNamed(number.rest);
  const to = right === null ? (from === null ? null : (UNIT_BY_SYMBOL.get(from.to) ?? null)) : unitNamed(right);
  if (from === null || to === null || from.dimension !== to.dimension || from === to) {
    return null;
  }
  const value =
    from.dimension === 'temperature' ? fromCelsius(toCelsius(number.value, from), to) : (number.value * from.factor) / to.factor;
  return { title: `${formatNumber(number.value)} ${from.symbol}`, value: `${formatNumber(value, 6)} ${to.symbol}` };
}

// --- Typed text -------------------------------------------------------------------------------------------------

const PHONE_CHARS = '0123456789+-() .';
/** A typed number gets Call and Message from this many digits; fewer is more likely a sum. */
const TYPED_PHONE_DIGITS = 7;

function digitCount(text: string): number {
  return [...text].filter(char => char >= '0' && char <= '9').length;
}

/** The rule of `SearchRules.isPhoneNumber`: digits, spaces, `+ - ( ) .`, a `+` only at the start, 3 to 20 digits. */
export function isPhoneNumber(text: string): boolean {
  if (text.length > 40 || [...text].some(char => !PHONE_CHARS.includes(char)) || text.indexOf('+', 1) >= 0) {
    return false;
  }
  const digits = digitCount(text);
  return digits >= 3 && digits <= 20;
}

/** The rule of `SearchRules.isEmailAddress`. */
export function isEmailAddress(text: string): boolean {
  if (text.length > 254 || [...text].some(char => char <= ' ' || char === '\u007f' || '?&#/\\<>",'.includes(char))) {
    return false;
  }
  const at = text.indexOf('@');
  if (at <= 0 || at !== text.lastIndexOf('@')) {
    return false;
  }
  const domain = text.slice(at + 1);
  return domain.length >= 3 && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * The https address of typed text that looks like one: `https://…` as typed, `http://…` and a bare host such as
 * `example.com/page` with https. Null for anything else: a host needs a dot and a top level domain of letters, so
 * `1.5` and `e.g` are no address.
 */
export function typedAddress(text: string): string | null {
  if (text.includes(' ') || text.includes('@')) {
    return null;
  }
  const lower = text.toLocaleLowerCase();
  let address: string;
  if (lower.startsWith('https://')) {
    address = text;
  } else if (lower.startsWith('http://')) {
    address = `https://${text.slice('http://'.length)}`;
  } else if (text.includes(':')) {
    return null;
  } else {
    const host = lower.split('/')[0];
    const top = host.slice(host.lastIndexOf('.') + 1);
    if (!host.includes('.') || top.length < 2 || ![...top].every(char => LETTERS.includes(char))) {
      return null;
    }
    address = `https://${text}`;
  }
  return isHttpsAddress(address) ? address : null;
}

/** The text after one of these words at the start of the query, or null. */
function afterVerb(text: string, verbs: ReadonlyArray<string>): string | null {
  const lower = text.toLocaleLowerCase();
  const verb = verbs.find(word => lower.startsWith(`${word} `));
  const rest = verb === undefined ? '' : text.slice(verb.length).trim();
  return rest === '' ? null : rest;
}

const NAVIGATE_VERBS = ['navigate to', 'directions to', 'navigate'];
const UNINSTALL_VERBS = ['uninstall', 'remove'];
const INFO_VERBS = ['app info', 'info'];

// --- Settings pages ---------------------------------------------------------------------------------------------

/** Settings pages that search finds, with the words that find them besides the title. */
export const SETTING_ENTRIES: ReadonlyArray<SettingEntry & { readonly words: string }> = [
  { id: 'wifi', title: 'Wi-Fi', words: 'wifi wireless internet network hotspot', target: { kind: 'android', page: 'wifi' } },
  { id: 'bluetooth', title: 'Bluetooth', words: 'bt pair headphones earbuds', target: { kind: 'android', page: 'bluetooth' } },
  { id: 'battery', title: 'Battery', words: 'power saver charge charging', target: { kind: 'android', page: 'battery' } },
  { id: 'display', title: 'Display', words: 'screen brightness dark theme font size timeout rotate', target: { kind: 'android', page: 'display' } },
  { id: 'sound', title: 'Sound and vibration', words: 'volume ringtone vibrate do not disturb dnd', target: { kind: 'android', page: 'sound' } },
  { id: 'notifications', title: 'Notifications', words: 'alerts', target: { kind: 'android', page: 'notifications' } },
  { id: 'apps', title: 'Apps', words: 'applications installed', target: { kind: 'android', page: 'apps' } },
  { id: 'defaultApps', title: 'Default apps', words: 'browser home launcher phone sms', target: { kind: 'android', page: 'defaultApps' } },
  { id: 'location', title: 'Location', words: 'gps', target: { kind: 'android', page: 'location' } },
  { id: 'security', title: 'Security', words: 'lock screen fingerprint face unlock pin password', target: { kind: 'android', page: 'security' } },
  { id: 'privacy', title: 'Privacy', words: 'permissions', target: { kind: 'android', page: 'privacy' } },
  { id: 'storage', title: 'Storage', words: 'space disk memory', target: { kind: 'android', page: 'storage' } },
  { id: 'date', title: 'Date and time', words: 'clock timezone time zone', target: { kind: 'android', page: 'date' } },
  { id: 'language', title: 'Languages and input', words: 'keyboard locale', target: { kind: 'android', page: 'language' } },
  { id: 'accessibility', title: 'Accessibility', words: 'talkback', target: { kind: 'android', page: 'accessibility' } },
  { id: 'network', title: 'Network and internet', words: 'mobile data sim cellular', target: { kind: 'android', page: 'network' } },
  { id: 'airplane', title: 'Airplane mode', words: 'flight', target: { kind: 'android', page: 'airplane' } },
  { id: 'nfc', title: 'NFC', words: 'contactless pay', target: { kind: 'android', page: 'nfc' } },
  { id: 'vpn', title: 'VPN', words: '', target: { kind: 'android', page: 'vpn' } },
  { id: 'cast', title: 'Cast', words: 'screen mirror chromecast', target: { kind: 'android', page: 'cast' } },
  { id: 'nightLight', title: 'Night light', words: 'blue eye comfort', target: { kind: 'android', page: 'nightLight' } },
  { id: 'developer', title: 'Developer options', words: 'adb usb debugging', target: { kind: 'android', page: 'developer' } },
  { id: 'about', title: 'About phone', words: 'device info model android version', target: { kind: 'android', page: 'about' } },
  { id: 'all', title: 'Android settings', words: 'system', target: { kind: 'android', page: 'all' } },
  { id: 'florb', title: 'Florb settings', words: 'launcher home panes icons', target: { kind: 'florb' } },
  { id: 'search', title: 'Search settings', words: 'sources', target: { kind: 'search' } },
];

/** Settings pages whose title or words have a word that starts with the query (2 characters or more). */
export function searchSettingPages(query: string): ReadonlyArray<SettingEntry> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle.length < 2) {
    return [];
  }
  return SETTING_ENTRIES.filter(entry => ` ${entry.title.toLocaleLowerCase().split('-').join(' ')} ${entry.title.toLocaleLowerCase()} ${entry.words}`.includes(` ${needle}`))
    .slice(0, SEARCH_LIMITS.settings)
    .map(({ id, title, target }) => ({ id, title, target }));
}

// --- Shortcuts --------------------------------------------------------------------------------------------------

function shortcutKey(shortcut: AppShortcut): string {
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

function wordStarts(text: string, needle: string): boolean {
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

// --- Contacts ---------------------------------------------------------------------------------------------------

/** All text of a contact that a query can match, so rows of an older answer stay while they still fit. */
export function contactText(contact: Contact): string {
  const values = contact.details.flatMap(detail => [detail.value, ...detail.apps.map(app => app.value)]);
  const numbers = contact.details.filter(detail => detail.kind === 'phone').map(detail => [...detail.value].filter(char => char >= '0' && char <= '9').join(''));
  return [contact.name, contact.nickname ?? '', contact.organization ?? '', ...values, ...numbers].join(' ');
}

/** The row of one contact (README R65): its details and the person's app shortcuts are chips of the row (`chipsOf`). */
export function contactRows(contact: Contact, shortcuts: ReadonlyArray<ShortcutOfApp>): ReadonlyArray<SearchResult> {
  return [{ kind: 'contact', key: `contact:${contact.key}`, contact, shortcuts }];
}

export function detailResult(contact: ContactName, detail: ContactDetail, action: ContactAction): SearchResult {
  return { kind: 'detail', key: `detail:${contact.key}/${detail.kind}/${detail.label}/${detail.index}/${action}`, contact, detail, action };
}

/**
 * The late rows of contacts and calendar events, in a fixed order: each contact's group, then person shortcuts with no
 * contact (as one row per person), then events. `contacts` null: the contacts are off, so every person row shows.
 * `settled` false: the contacts of this query are not here yet, so a person row waits; it could belong to a contact
 * that comes, and would then move into that contact's group.
 */
export function phoneRows(
  query: string,
  contacts: ReadonlyArray<Contact> | null,
  people: ReadonlyMap<string, { readonly name: string; readonly shortcuts: ReadonlyArray<ShortcutOfApp> }>,
  events: ReadonlyArray<CalendarEvent>,
  settled = true,
  settings: SearchSettings = DEFAULT_SEARCH_SETTINGS,
): ReadonlyArray<SearchResult> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return [];
  }
  // Person shortcuts of a hidden app, or of an app that may not message, never show (README R64).
  const allowed = (list: ReadonlyArray<ShortcutOfApp>) => (settings.contactApps ? list.filter(({ app }) => mayHandle(settings, 'message', app.packageName)) : []);
  const shown = (contacts ?? []).slice(0, settings.max.contacts);
  const names = new Set((contacts ?? []).map(contact => contact.name.trim().toLocaleLowerCase()));
  const rows: SearchResult[] = shown.flatMap(contact => contactRows(contact, allowed(people.get(contact.name.trim().toLocaleLowerCase())?.shortcuts ?? [])));
  for (const [key, person] of contacts === null || settled ? people : []) {
    const shortcuts = allowed(person.shortcuts);
    if (!names.has(key) && shortcuts.length > 0 && wordStarts(person.name, needle)) {
      rows.push({ kind: 'people', key: `people:${key}`, name: person.name, shortcuts });
    }
  }
  for (const event of events.slice(0, settings.max.events)) {
    rows.push({ kind: 'event', key: `event:${event.id}`, event });
  }
  return rows;
}

// --- Results ----------------------------------------------------------------------------------------------------

/** What the order of local results knows besides the query. */
export type LocalOptions = {
  readonly settings: SearchSettings;
  /** Keys of the recent results, newest first (searchRecents.ts `recentKey`): a recent app goes first within its rank. */
  readonly recentKeys: ReadonlyArray<string>;
};

/**
 * The results that the page knows at once, in groups (`ORDERED_GROUPS`) in the order of the settings. By default: what
 * typed text does (a call, an email, a link, directions, app actions), the calculator and a conversion, apps (the whole
 * name first, then by rank, then the ones that the person opened last), settings pages, shortcuts, web search and maps
 * last (not for a typed number, email or link). The results that come later (contacts, events, providers) go after
 * these, so a late answer never moves a row that shows. Enter opens the first row. Person shortcuts (`personShortcuts`)
 * are not here: they go with the contacts. Hidden apps (README R64) give no row.
 */
export function localResults(
  query: string,
  apps: ReadonlyArray<AppEntry>,
  shortcuts: ReadonlyArray<AppShortcut>,
  options: LocalOptions = { settings: DEFAULT_SEARCH_SETTINGS, recentKeys: [] },
): ReadonlyArray<SearchResult> {
  const text = query.trim();
  if (text === '') {
    return [];
  }
  const { settings } = options;
  const on = (source: Parameters<typeof isOn>[1]) => isOn(settings, source);
  const visible = apps.filter(app => !isHidden(settings, app.packageName));
  const groups: { [G in OrderedGroup]: SearchResult[] } = { typed: [], math: [], apps: [], settings: [], shortcuts: [], web: [] };
  const quick = (group: SearchResult[], action: QuickAction, value: string) => group.push({ kind: 'quick', key: `quick:${action}:${value}`, action, value });
  const phone = on('typed') && isPhoneNumber(text) && digitCount(text) >= TYPED_PHONE_DIGITS;
  if (phone) {
    quick(groups.typed, 'call', text);
  } else if (on('typed') && isEmailAddress(text)) {
    quick(groups.typed, 'email', text);
  } else if (on('typed') && typedAddress(text) !== null) {
    quick(groups.typed, 'browse', typedAddress(text) as string);
  }
  const typedValue = groups.typed.length > 0;
  const place = afterVerb(text, NAVIGATE_VERBS);
  if (on('maps') && place !== null) {
    quick(groups.typed, 'navigate', place);
  }
  const byName = new Map(visible.map(app => [app.packageName, app]));
  if (on('appActions')) {
    for (const [verbs, action] of [
      [UNINSTALL_VERBS, 'uninstall'],
      [INFO_VERBS, 'info'],
    ] as const) {
      const name = afterVerb(text, verbs);
      for (const app of name === null ? [] : searchApps(visible, name).slice(0, SEARCH_LIMITS.appActions)) {
        groups.typed.push({ kind: 'appAction', key: `appAction:${action}:${app.packageName}`, app, action });
      }
    }
  }
  // A number such as 054-123-4567 is no sum.
  const sum = on('math') && !phone ? calculate(text) : null;
  if (sum !== null) {
    groups.math.push({ kind: 'calc', key: 'calc', title: sum.expression, value: sum.value });
  }
  const conversion = on('math') ? convertUnits(text) : null;
  if (conversion !== null) {
    groups.math.push({ kind: 'convert', key: 'convert', title: conversion.title, value: conversion.value });
  }
  const needle = text.toLocaleLowerCase();
  const recent = new Map(options.recentKeys.map((key, index) => [key, index]));
  // `start`: only the start of the name or of a word; rank 2 is a match inside a word or the package name.
  const ranked = searchApps(visible, text)
    .map((app, order) => ({
      app,
      order,
      exact: app.label.toLocaleLowerCase() === needle ? 0 : 1,
      rank: matchRank(app, needle) ?? 3,
      recent: recent.get(`app:${app.packageName}`) ?? Number.MAX_SAFE_INTEGER,
    }))
    .filter(entry => settings.match === 'anywhere' || entry.rank < 2)
    .sort((a, b) => a.exact - b.exact || a.rank - b.rank || a.recent - b.recent || a.order - b.order);
  for (const { app } of ranked.slice(0, settings.max.apps)) {
    groups.apps.push({ kind: 'app', key: `app:${app.packageName}`, app });
  }
  if (on('settings')) {
    for (const setting of searchSettingPages(text).slice(0, settings.max.settings)) {
      groups.settings.push({ kind: 'setting', key: `setting:${setting.id}`, setting });
    }
  }
  if (on('shortcuts')) {
    const people = personShortcuts(shortcuts);
    for (const { shortcut, app } of searchShortcuts(
      shortcuts.filter(entry => !people.has(shortcutKey(entry))),
      byName,
      text,
      settings.max.shortcuts,
      settings.match === 'anywhere',
    )) {
      groups.shortcuts.push({ kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app });
    }
  }
  if (on('web')) {
    groups.web.push({ kind: 'web', key: 'web', query: text });
  }
  // A number, an email or a link is no place.
  if (on('maps') && place === null && !typedValue) {
    quick(groups.web, 'maps', text);
  }
  return settings.order.flatMap(group => groups[group]);
}

/**
 * A chip under a row (README R65): another action on the same thing, with a short label that tells it apart from the
 * other chips of the row. It opens `result`. `handler`: the kind of action that its app does (README R64).
 */
export type Chip = {
  readonly key: string;
  readonly label: string;
  readonly glyph?: string;
  readonly packageName?: string;
  readonly handler: HandlerKind | null;
  readonly result: SearchResult;
};

/** The old name of a chip. */
export type RowButton = Chip;

/** Glyphs of the actions, for chips and detail rows. */
export const ACTION_GLYPHS = { call: '✆', message: '✉︎', email: '@', navigate: '➤', maps: '⌖', browse: '↗', waze: 'W', whatsapp: 'W' } as const;

/** Signs of the detail kinds, for chips and contact tiles with a detail (README R55). */
export const DETAIL_GLYPHS: { readonly [K in ContactDetailKind]: string } = {
  phone: ACTION_GLYPHS.call,
  email: ACTION_GLYPHS.email,
  address: ACTION_GLYPHS.navigate,
  website: ACTION_GLYPHS.browse,
  event: '★',
  note: '✎',
  app: ACTION_GLYPHS.message,
};

/** The sign of an action on a detail: Message and Waze have their own. */
export function detailGlyph(kind: ContactDetailKind, action: ContactAction): string {
  return action === 'message' ? ACTION_GLYPHS.message : action === 'waze' ? ACTION_GLYPHS.waze : DETAIL_GLYPHS[kind];
}

/** The kind of action of a detail's action, for the handler settings; null for one that opens the contact card. */
export function handlerOf(kind: ContactDetailKind, action: ContactAction): HandlerKind | null {
  switch (kind) {
    case 'phone':
      return action === 'call' ? 'call' : 'message';
    case 'email':
      return 'email';
    case 'address':
      return 'navigate';
    case 'website':
      return 'link';
    case 'app':
      return 'message';
    case 'event':
    case 'note':
      return null;
  }
}

/** What a chip needs besides its row. */
export type ChipContext = {
  readonly settings: SearchSettings;
  readonly installed: ReadonlySet<string>;
  readonly apps: ReadonlyMap<string, AppEntry>;
  /** The shortcuts of an app that are no person shortcuts, by rank. */
  readonly shortcutsOf: (packageName: string) => ReadonlyArray<AppShortcut>;
};

/** The chips of an app row: its shortcuts, at most this many. */
export const APP_CHIPS = 4;

function lastDigits(text: string): string {
  const digits = [...text].filter(char => char >= '0' && char <= '9').join('');
  return digits.length <= 4 ? digits : `…${digits.slice(-4)}`;
}

function short(text: string, length = 24): string {
  return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}

/** The chips of one contact: one per detail, with the apps of a number after it. */
function contactChips(contact: Contact, shortcuts: ReadonlyArray<ShortcutOfApp>, context: ChipContext): Chip[] {
  const { settings, apps } = context;
  const name: ContactName = { key: contact.key, name: contact.name };
  // `same`: chips of one kind and label (two Mobile numbers, WhatsApp on two numbers); `tell` tells them apart.
  const chips: Array<Chip & { readonly same: string; readonly tell: string }> = [];
  const add = (detail: ContactDetail, label: string, tell: string) => {
    const action = DETAIL_ACTIONS[detail.kind][0];
    const handler = handlerOf(detail.kind, action);
    if (detail.packageName !== undefined && (handler === null ? isHidden(settings, detail.packageName) : !mayHandle(settings, handler, detail.packageName))) {
      return;
    }
    const result = detailResult(name, detail, action);
    chips.push({
      key: result.key,
      label,
      same: `${detail.kind}/${detail.packageName ?? detail.label}`,
      tell,
      handler,
      result,
      ...(detail.packageName === undefined ? { glyph: detailGlyph(detail.kind, action) } : { packageName: detail.packageName }),
    });
  };
  const appName = (detail: ContactDetail) => (detail.packageName === undefined ? undefined : apps.get(detail.packageName)?.label) ?? detail.value;
  for (const detail of contact.details) {
    if (detail.kind === 'app') {
      if (settings.contactApps) {
        add(detail, appName(detail), detail.value);
      }
      continue;
    }
    if (!settings.contactDetails.has(detail.kind)) {
      continue;
    }
    const base = [detail.label, ...(detail.primary ? ['Default'] : [])].join(' · ');
    switch (detail.kind) {
      case 'phone':
        add(detail, base, lastDigits(detail.value));
        if (settings.contactApps) {
          for (const app of detail.apps) {
            add(app, appName(app), lastDigits(detail.value));
          }
        }
        break;
      case 'event':
        add(detail, `${detail.label} · ${formatContactDate(detail.value)}`, detail.value);
        break;
      case 'note':
        add(detail, short(detail.value), detail.value);
        break;
      case 'website':
        add(detail, short(detail.value.replace('https://', '').replace('http://', '')), detail.value);
        break;
      case 'address': {
        add(detail, base, short(detail.value));
        if (context.installed.has(WAZE) && mayHandle(settings, 'navigate', WAZE)) {
          const result = detailResult(name, detail, 'waze');
          chips.push({ key: result.key, label: 'Waze', same: `waze/${WAZE}`, tell: short(detail.value), handler: 'navigate', packageName: WAZE, result });
        }
        break;
      }
      default:
        add(detail, base, short(detail.value));
    }
  }
  for (const { shortcut, app } of shortcuts) {
    const result: SearchResult = { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app };
    chips.push({ key: result.key, label: app.label, same: `shortcut/${app.packageName}`, tell: '', handler: 'message', packageName: app.packageName, result });
  }
  // Chips of the same kind and label act on different numbers or addresses: the label says which.
  const counts = new Map<string, number>();
  for (const chip of chips) {
    counts.set(chip.same, (counts.get(chip.same) ?? 0) + 1);
  }
  return chips.map(({ same, tell, ...chip }) => ((counts.get(same) ?? 0) > 1 && tell !== '' ? { ...chip, label: `${chip.label} ${tell}` } : chip));
}

/**
 * The chips of a row: the details of a contact and the person's apps; the apps of a person; Message and WhatsApp for a
 * typed number; Navigate and Waze for a place; Navigate for an event's place; the shortcuts of an app. Waze and WhatsApp
 * show only when they are installed, and no chip shows an app that the search settings hide or block for its action.
 */
export function chipsOf(result: SearchResult, context: ChipContext): ReadonlyArray<Chip> {
  const { settings, installed } = context;
  const quick = (action: QuickAction, value: string): SearchResult => ({ kind: 'quick', key: `quick:${action}:${value}`, action, value });
  const chip = (label: string, target: SearchResult, handler: HandlerKind | null, look: { glyph: string } | { packageName: string }): Chip => ({
    key: target.key,
    label,
    handler,
    result: target,
    ...look,
  });
  const appAllowed = (handler: HandlerKind, packageName: string) => installed.has(packageName) && mayHandle(settings, handler, packageName);
  switch (result.kind) {
    case 'contact':
      return contactChips(result.contact, result.shortcuts, context);
    case 'people':
      return result.shortcuts.map(({ shortcut, app }) =>
        chip(app.label, { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app }, 'message', { packageName: app.packageName }),
      );
    case 'quick':
      if (result.action === 'call') {
        return [
          chip('Message', quick('message', result.value), 'message', { glyph: ACTION_GLYPHS.message }),
          ...(result.value.startsWith('+') && appAllowed('message', WHATSAPP) ? [chip('WhatsApp', quick('whatsapp', result.value), 'message', { packageName: WHATSAPP })] : []),
        ];
      }
      if (result.action === 'maps' || result.action === 'navigate') {
        return [
          ...(result.action === 'maps' ? [chip('Navigate', quick('navigate', result.value), 'navigate', { glyph: ACTION_GLYPHS.navigate })] : []),
          ...(appAllowed('navigate', WAZE) ? [chip('Waze', quick('waze', result.value), 'navigate', { packageName: WAZE })] : []),
        ];
      }
      return [];
    case 'event':
      return result.event.location === undefined ? [] : [chip('Navigate', quick('navigate', result.event.location.slice(0, 500)), 'navigate', { glyph: ACTION_GLYPHS.navigate })];
    case 'app':
      return context
        .shortcutsOf(result.app.packageName)
        .slice(0, APP_CHIPS)
        .map(shortcut => chip(shortcut.label, { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app: result.app }, null, { glyph: '›' }));
    default:
      return [];
  }
}

/** The app of a row: an app, a shortcut or an app action. Long press offers to hide it from search (README R64). */
export function appOfRow(result: SearchResult): AppEntry | null {
  return result.kind === 'app' || result.kind === 'shortcut' || result.kind === 'appAction' ? result.app : null;
}

// --- Swipes ------------------------------------------------------------------------------------------------------

/** The type of a row for its swipe actions (README R66), or null for a row without them. */
export function swipeTypeOf(result: SearchResult): SwipeType | null {
  switch (result.kind) {
    case 'contact':
    case 'detail':
      return 'contact';
    case 'app':
      return 'app';
    case 'shortcut':
      return 'shortcut';
    case 'event':
      return 'event';
    case 'quick':
      return result.action === 'call' ? 'number' : result.action === 'email' ? 'email' : result.action === 'browse' ? 'web' : null;
    case 'web':
      return 'web';
    case 'provider':
      return 'provider';
    default:
      return null;
  }
}

/** What a swipe does: open a result, or one of the row's own actions. */
export type SwipeRun =
  | { readonly kind: 'open'; readonly result: SearchResult }
  | { readonly kind: 'addToHome'; readonly tile: IconTile }
  | { readonly kind: 'appInfo' | 'uninstall'; readonly packageName: string }
  | { readonly kind: 'copy'; readonly text: string };

/** The first detail of a kind, the default one first. */
function firstDetail(contact: Contact, kind: ContactDetailKind): ContactDetail | undefined {
  const all = contact.details.filter(detail => detail.kind === kind);
  return all.find(detail => detail.primary) ?? all[0];
}

/**
 * What `action` does on `result`, or null when the row cannot do it (a contact without a number for Call, an event
 * without a place for Navigate). A contact's Call, Message, Email and Navigate act on its default detail of that kind.
 */
export function swipeRun(result: SearchResult, action: SwipeAction, apps: ReadonlyMap<string, AppEntry>, engine: Engine): SwipeRun | null {
  const open = (target: SearchResult): SwipeRun => ({ kind: 'open', result: target });
  const home = (): SwipeRun | null => {
    const tile = tileOf(result, apps, engine);
    return tile === null ? null : { kind: 'addToHome', tile };
  };
  const quick = (quickAction: QuickAction, value: string): SearchResult => ({ kind: 'quick', key: `quick:${quickAction}:${value}`, action: quickAction, value });
  switch (result.kind) {
    case 'contact': {
      const name: ContactName = { key: result.contact.key, name: result.contact.name };
      const on = (kind: ContactDetailKind, detailAction: ContactAction): SwipeRun | null => {
        const detail = firstDetail(result.contact, kind);
        return detail === undefined ? null : open(detailResult(name, detail, detailAction));
      };
      switch (action) {
        case 'call':
          return on('phone', 'call');
        case 'message':
          return on('phone', 'message');
        case 'email':
          return on('email', 'email');
        case 'navigate':
          return on('address', 'navigate');
        case 'open':
          return open(result);
        case 'addToHome':
          return home();
        default:
          return null;
      }
    }
    case 'detail': {
      const wanted: ContactAction | null = action === 'call' || action === 'message' || action === 'email' || action === 'navigate' ? action : null;
      if (action === 'addToHome') {
        return home();
      }
      if (action === 'open') {
        return open(result);
      }
      return wanted !== null && DETAIL_ACTIONS[result.detail.kind].includes(wanted) ? open(detailResult(result.contact, result.detail, wanted)) : null;
    }
    case 'app':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : action === 'appInfo' || action === 'uninstall' ? { kind: action, packageName: result.app.packageName } : null;
    case 'shortcut':
    case 'provider':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : null;
    case 'event':
      return action === 'open' ? open(result) : action === 'navigate' && result.event.location !== undefined ? open(quick('navigate', result.event.location.slice(0, 500))) : null;
    case 'web':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : action === 'copy' ? { kind: 'copy', text: result.query } : null;
    case 'quick':
      switch (action) {
        case 'call':
          return result.action === 'call' ? open(result) : null;
        case 'message':
          return result.action === 'call' ? open(quick('message', result.value)) : null;
        case 'whatsapp':
          return result.action === 'call' && result.value.startsWith('+') ? open(quick('whatsapp', result.value)) : null;
        case 'email':
          return result.action === 'email' ? open(result) : null;
        case 'open':
          return result.action === 'browse' ? open(result) : null;
        case 'addToHome':
          return home();
        case 'copy':
          return { kind: 'copy', text: result.value };
        default:
          return null;
      }
    default:
      return null;
  }
}

const WAZE = 'com.waze';
const WHATSAPP = 'com.whatsapp';

/**
 * Rows of an answer for an older query that still fit the new query, so they stay until the new answer comes:
 * a row whose text holds the new query. Nothing moves while the person types, and nothing shows that no longer fits.
 */
export function stillMatching<T>(rows: ReadonlyArray<T>, query: string, titleOf: (row: T) => string): ReadonlyArray<T> {
  const needle = query.trim().toLocaleLowerCase();
  return needle === '' ? [] : rows.filter(row => titleOf(row).toLocaleLowerCase().includes(needle));
}


/** A tile name within `TILE_LIMITS.label`. */
function tileLabel(text: string): string {
  return text.length <= TILE_LIMITS.label ? text : `${text.slice(0, TILE_LIMITS.label - 1)}…`;
}

/** The name of a detail for people: its type label, or for an app row the app's name. */
export function detailLabel(detail: ContactDetail, apps: ReadonlyMap<string, AppEntry>): string {
  if (detail.kind === 'app') {
    return (detail.packageName === undefined ? undefined : apps.get(detail.packageName)?.label) ?? 'App';
  }
  return detail.label;
}

/**
 * The Home tile of a result (README R47, R55), or null when the result has none: a sum, a unit, an event, a settings
 * page, an app action, a typed number, email or place, a provider item without an address, or a field that does not
 * fit the tile limits (`TILE_LIMITS`), so a tile never breaks the stored grid. A contact detail gives a contact tile
 * with the detail's kind, label and place, never its number or address (README R55).
 */
/** The tile of Add to Home. A web search becomes a link to the search of `engine`. */
export function tileOf(result: SearchResult, apps: ReadonlyMap<string, AppEntry> = new Map(), engine: Engine = DEFAULT_SEARCH_SETTINGS.engine): IconTile | null {
  switch (result.kind) {
    case 'calc':
    case 'convert':
    case 'event':
    case 'setting':
    case 'appAction':
    case 'people':
      return null;
    case 'app':
      return result.app.private === true ? null : { kind: 'app', packageName: result.app.packageName };
    case 'shortcut': {
      // A shortcut that stands for a contact gives a contact tile: it opens without the shortcut (README R63).
      const contactKey = result.shortcut.contactKey;
      if (contactKey !== undefined && contactKey.length <= TILE_LIMITS.lookupKey) {
        return { kind: 'contact', lookupKey: contactKey, label: tileLabel(result.shortcut.label) };
      }
      return result.shortcut.id.length > TILE_LIMITS.shortcutId
        ? null
        : { kind: 'shortcut', packageName: result.shortcut.packageName, shortcutId: result.shortcut.id, label: tileLabel(result.shortcut.label) };
    }
    case 'contact':
      return result.contact.key.length > TILE_LIMITS.lookupKey ? null : { kind: 'contact', lookupKey: result.contact.key, label: tileLabel(result.contact.name) };
    case 'detail': {
      const { contact, detail, action } = result;
      return contact.key.length > TILE_LIMITS.lookupKey
        ? null
        : {
            kind: 'contact',
            lookupKey: contact.key,
            label: tileLabel(`${contact.name} · ${detailLabel(detail, apps)}`),
            detail: { kind: detail.kind, label: detail.label, index: detail.index, action },
          };
    }
    case 'quick':
      return result.action === 'browse' ? { kind: 'link', url: result.value, label: tileLabel(result.value.slice('https://'.length)) } : null;
    case 'web': {
      const url = webSearchAddress(result.query, engine);
      return isHttpsAddress(url) ? { kind: 'link', url, label: tileLabel(result.query) } : null;
    }
    case 'provider':
      return result.item.url === undefined ? null : { kind: 'link', url: result.item.url, label: tileLabel(result.item.title) };
  }
}
