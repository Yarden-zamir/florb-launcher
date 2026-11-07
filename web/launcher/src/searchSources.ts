/**
 * The sources of the search pane (README R34) that need no launcher: the calculator, unit conversion, and the order
 * of all results. The panel (ui/SearchPanel.tsx) adds the sources that the launcher answers later: contacts and the
 * search providers of launcher panes.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { TILE_LIMITS, type IconTile } from './model';
import { isHttpsAddress, type AppEntry, type AppShortcut, type Contact, type ProviderItem } from './protocol';
import { searchApps } from './search';

/** One row of the search results. `key` is unique within one result list. */
export type SearchResult =
  | { readonly kind: 'calc'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'convert'; readonly key: string; readonly title: string; readonly value: string }
  | { readonly kind: 'app'; readonly key: string; readonly app: AppEntry }
  | { readonly kind: 'shortcut'; readonly key: string; readonly shortcut: AppShortcut; readonly app: AppEntry }
  | { readonly kind: 'web'; readonly key: string; readonly query: string }
  | { readonly kind: 'contact'; readonly key: string; readonly contact: Contact }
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
export const SEARCH_LIMITS = { apps: 12, shortcuts: 6, contacts: 8, providerItems: 8 } as const;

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

// --- Results ----------------------------------------------------------------------------------------------------

/** Shortcuts whose name, or whose app's name, has a word that starts with the query. */
export function searchShortcuts(
  shortcuts: ReadonlyArray<AppShortcut>,
  apps: ReadonlyMap<string, AppEntry>,
  query: string,
): ReadonlyArray<{ readonly shortcut: AppShortcut; readonly app: AppEntry }> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return [];
  }
  const matches = (text: string) => text.toLocaleLowerCase().split(' ').some(word => word.startsWith(needle)) || text.toLocaleLowerCase().startsWith(needle);
  const found: { shortcut: AppShortcut; app: AppEntry }[] = [];
  for (const shortcut of shortcuts) {
    const app = apps.get(shortcut.packageName);
    if (app !== undefined && (matches(shortcut.label) || matches(app.label))) {
      found.push({ shortcut, app });
      if (found.length === SEARCH_LIMITS.shortcuts) {
        break;
      }
    }
  }
  return found;
}

/**
 * The results that the page knows at once, in their fixed order: the calculator, a conversion, apps, shortcuts, and
 * web search last. The results that come later (contacts, providers) go after these, so a late answer never moves a
 * row that shows. Enter opens the first row.
 */
export function localResults(query: string, apps: ReadonlyArray<AppEntry>, shortcuts: ReadonlyArray<AppShortcut>): ReadonlyArray<SearchResult> {
  const text = query.trim();
  if (text === '') {
    return [];
  }
  const results: SearchResult[] = [];
  const sum = calculate(text);
  if (sum !== null) {
    results.push({ kind: 'calc', key: 'calc', title: sum.expression, value: sum.value });
  }
  const conversion = convertUnits(text);
  if (conversion !== null) {
    results.push({ kind: 'convert', key: 'convert', title: conversion.title, value: conversion.value });
  }
  for (const app of searchApps(apps, text).slice(0, SEARCH_LIMITS.apps)) {
    results.push({ kind: 'app', key: `app:${app.packageName}`, app });
  }
  const byName = new Map(apps.map(app => [app.packageName, app]));
  for (const { shortcut, app } of searchShortcuts(shortcuts, byName, text)) {
    results.push({ kind: 'shortcut', key: `shortcut:${shortcut.packageName}/${shortcut.id}`, shortcut, app });
  }
  results.push({ kind: 'web', key: 'web', query: text });
  return results;
}

/**
 * Rows of an answer for an older query that still fit the new query, so they stay until the new answer comes:
 * a row whose title holds the new query. Nothing moves while the person types, and nothing shows that no longer fits.
 */
export function stillMatching<T>(rows: ReadonlyArray<T>, query: string, titleOf: (row: T) => string): ReadonlyArray<T> {
  const needle = query.trim().toLocaleLowerCase();
  return needle === '' ? [] : rows.filter(row => titleOf(row).toLocaleLowerCase().includes(needle));
}

/** The address of a web search for `query`. The same address as `MainActivity.WEB_SEARCH`, for a link tile. */
export function webSearchAddress(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/** A tile name within `TILE_LIMITS.label`. */
function tileLabel(text: string): string {
  return text.length <= TILE_LIMITS.label ? text : `${text.slice(0, TILE_LIMITS.label - 1)}…`;
}

/**
 * The Home tile of a result (README R47), or null when the result has none: a sum, a unit, a provider item without an
 * address, or a field that does not fit the tile limits (`TILE_LIMITS`), so a tile never breaks the stored grid.
 */
export function tileOf(result: SearchResult): IconTile | null {
  switch (result.kind) {
    case 'calc':
    case 'convert':
      return null;
    case 'app':
      return { kind: 'app', packageName: result.app.packageName };
    case 'shortcut':
      return result.shortcut.id.length > TILE_LIMITS.shortcutId
        ? null
        : { kind: 'shortcut', packageName: result.shortcut.packageName, shortcutId: result.shortcut.id, label: tileLabel(result.shortcut.label) };
    case 'contact':
      return result.contact.key.length > TILE_LIMITS.lookupKey ? null : { kind: 'contact', lookupKey: result.contact.key, label: tileLabel(result.contact.name) };
    case 'web': {
      const url = webSearchAddress(result.query);
      return isHttpsAddress(url) ? { kind: 'link', url, label: tileLabel(result.query) } : null;
    }
    case 'provider':
      return result.item.url === undefined ? null : { kind: 'link', url: result.item.url, label: tileLabel(result.item.title) };
  }
}
