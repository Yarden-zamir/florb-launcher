/** The unit conversion of the search pane (README R34). */
import { DIGITS, formatNumber } from './calculator';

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
