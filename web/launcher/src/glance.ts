/**
 * At a Glance (README R74): the logic of the tile without the page. The date, the next event, the weather with its
 * cache, and the status lines of panes. Plain TypeScript without DOM types, so the tests use it.
 */
import type { GlanceTile } from './model';
import { GLANCE_CITY_LIMIT, parseWeather, type CalendarEvent, type MapPane, type PaneRef, type Weather } from './protocol';

export const DEFAULT_GLANCE: GlanceTile = { kind: 'glance', lines: 1, units: 'celsius' };

/** The weather is fresh for 30 minutes; the tile asks again after that while it shows. */
export const WEATHER_REFRESH_MS = 30 * 60_000;
/** A weather older than this does not show at all. */
export const WEATHER_TOO_OLD_MS = 6 * 60 * 60_000;
/** An event shows when it begins in the next 24 hours, or runs now. */
const EVENT_AHEAD_MS = 24 * 60 * 60_000;
const MINUTE = 60_000;

/** "Sunday, November 8" in the phone's language. */
export function dateText(now: Date): string {
  return now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * The event that the tile shows: the first timed event that runs now or begins in the next 24 hours, else an all-day
 * event of today, else null. `events` come first begin first (`upcomingEvents`).
 */
export function nextEvent(events: ReadonlyArray<CalendarEvent>, now: number): CalendarEvent | null {
  const timed = events.find(event => !event.allDay && event.end > now && event.begin < now + EVENT_AHEAD_MS);
  if (timed !== undefined) {
    return timed;
  }
  // An all-day event is midnight to midnight in UTC: it is today when today's UTC date falls inside it.
  const today = new Date(now);
  const utcToday = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return events.find(event => event.allDay && event.begin <= utcToday && event.end > utcToday) ?? null;
}

/** When the event is: "Now", "In 20 min", "14:30", "Tomorrow 9:00", "Today" for an all-day event. */
export function eventWhen(event: CalendarEvent, now: number): string {
  if (event.allDay) {
    return 'Today';
  }
  if (event.begin <= now) {
    return 'Now';
  }
  const minutes = Math.ceil((event.begin - now) / MINUTE);
  if (minutes < 60) {
    return `In ${minutes} min`;
  }
  const begin = new Date(event.begin);
  const time = begin.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay(begin, new Date(now))) {
    return time;
  }
  return sameDay(begin, new Date(now + 24 * 60 * MINUTE)) ? `Tomorrow ${time}` : `${begin.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

/** The WMO weather codes of Open-Meteo, in groups: a sign and a short name. */
const WEATHER_GROUPS: ReadonlyArray<{ readonly codes: ReadonlyArray<number>; readonly day: string; readonly night: string; readonly name: string }> = [
  { codes: [0], day: '☀️', night: '🌙', name: 'Clear' },
  { codes: [1, 2], day: '🌤️', night: '☁️', name: 'Partly cloudy' },
  { codes: [3], day: '☁️', night: '☁️', name: 'Cloudy' },
  { codes: [45, 48], day: '🌫️', night: '🌫️', name: 'Fog' },
  { codes: [51, 53, 55, 56, 57], day: '🌦️', night: '🌧️', name: 'Drizzle' },
  { codes: [61, 63, 65, 66, 67, 80, 81, 82], day: '🌧️', night: '🌧️', name: 'Rain' },
  { codes: [71, 73, 75, 77, 85, 86], day: '🌨️', night: '🌨️', name: 'Snow' },
  { codes: [95, 96, 99], day: '⛈️', night: '⛈️', name: 'Thunderstorm' },
];

/** The sign and the name of a weather code. An unknown code gets a neutral sign, never an error. */
export function weatherLook(weather: Pick<Weather, 'code' | 'isDay'>): { readonly sign: string; readonly name: string } {
  const group = WEATHER_GROUPS.find(entry => entry.codes.includes(weather.code));
  return group === undefined ? { sign: '🌡️', name: 'Weather' } : { sign: weather.isDay ? group.day : group.night, name: group.name };
}

/** "18°" in the unit of the weather. */
export function degrees(value: number): string {
  return `${value}°`;
}

/** The cache key of a tile's weather: its place and its unit. */
export function weatherKey(tile: Pick<GlanceTile, 'city' | 'units'>): string {
  return `${tile.city ?? 'here'}|${tile.units}`;
}

export function needsRefresh(weather: Weather | null, now: number): boolean {
  return weather === null || now - weather.at >= WEATHER_REFRESH_MS || weather.at > now;
}

/** The weather to show: the cached one while it is less than `WEATHER_TOO_OLD_MS` old. */
export function shownWeather(weather: Weather | null, now: number): Weather | null {
  return weather !== null && now - weather.at < WEATHER_TOO_OLD_MS ? weather : null;
}

/** The cache as it is stored (in the bundled pages' own storage, never synced): weather by `weatherKey`. */
export type WeatherCache = Readonly<Record<string, Weather>>;

/** Reads the stored cache. A broken entry is left out, so a bad cache only costs one request. */
export function parseWeatherCache(text: string | null): WeatherCache {
  if (text === null) {
    return {};
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  const cache: Record<string, Weather> = {};
  for (const [key, entry] of Object.entries(value)) {
    try {
      cache[key] = parseWeather(entry);
    } catch (problem) {
      if (!(problem instanceof TypeError)) {
        throw problem;
      }
    }
  }
  return cache;
}

/** A status line of a pane, in the order of the panes: the map row by row, then the off-map panes. */
export type GlanceLine = { readonly paneId: string; readonly label: string; readonly text: string };

export function orderedLines(lines: Readonly<Record<string, string>>, panes: ReadonlyArray<MapPane>, offMap: ReadonlyArray<PaneRef>, most: number): GlanceLine[] {
  const onMap = [...panes].sort((a, b) => b.y - a.y || a.x - b.x);
  return [...onMap, ...offMap]
    .flatMap(pane => {
      const text = lines[pane.id];
      return text === undefined || text === '' ? [] : [{ paneId: pane.id, label: pane.label, text }];
    })
    .slice(0, most);
}

/** The text of a weather tap without a weather app: a web search with the person's engine. */
export function weatherSearch(tile: Pick<GlanceTile, 'city'>): string {
  return tile.city === undefined ? 'weather' : `weather ${tile.city}`;
}

/** The tile with a new city: trimmed, none when empty. Null when the text is too long. */
export function withCity(tile: GlanceTile, text: string): GlanceTile | null {
  const city = text.trim();
  if (city.length > GLANCE_CITY_LIMIT) {
    return null;
  }
  return glanceTile(tile, city === '' ? undefined : city, tile.weatherApp);
}

/** The tile with a weather app, or none (a web search) for null. */
export function withWeatherApp(tile: GlanceTile, app: string | null): GlanceTile {
  return glanceTile(tile, tile.city, app ?? undefined);
}

function glanceTile(tile: GlanceTile, city: string | undefined, weatherApp: string | undefined): GlanceTile {
  return { kind: 'glance', lines: tile.lines, units: tile.units, ...(city === undefined ? {} : { city }), ...(weatherApp === undefined ? {} : { weatherApp }) };
}
