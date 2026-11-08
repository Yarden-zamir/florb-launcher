import { DEFAULT_GLANCE, eventWhen, needsRefresh, nextEvent, orderedLines, parseWeatherCache, shownWeather, weatherKey, weatherLook, weatherSearch, withCity, WEATHER_REFRESH_MS } from '../web/launcher/src/glance';
import { addGlance } from '../web/launcher/src/grid';
import { InvalidDataError, parseGridPane } from '../web/launcher/src/model';
import { parseWeather, type CalendarEvent, type Weather } from '../web/launcher/src/protocol';

const MIN = 60_000;
const NOW = new Date(2026, 10, 8, 9, 0).getTime();
const event = (id: number, begin: number, end: number, allDay = false): CalendarEvent => ({ id, title: `e${id}`, begin, end, allDay });
const weather: Weather = { temperature: 18, code: 3, isDay: true, high: 21, low: 12, unit: 'c', place: 'Amsterdam', at: NOW };

describe('At a Glance (R74)', () => {
  it('shows the first timed event that runs now or begins within a day, else an all-day event of today', () => {
    const today = Date.UTC(2026, 10, 8);
    const allDay = event(1, today, today + 24 * 60 * MIN, true);
    expect(nextEvent([allDay, event(2, NOW - 30 * MIN, NOW + 30 * MIN)], NOW)?.id).toBe(2);
    expect(nextEvent([allDay, event(3, NOW + 25 * 60 * MIN, NOW + 26 * 60 * MIN)], NOW)?.id).toBe(1);
    expect(nextEvent([event(4, NOW + 26 * 60 * MIN, NOW + 27 * 60 * MIN)], NOW)).toBeNull();
    expect(nextEvent([event(5, NOW - 60 * MIN, NOW)], NOW)).toBeNull();
  });

  it('says when an event is', () => {
    expect(eventWhen(event(1, NOW - MIN, NOW + MIN), NOW)).toBe('Now');
    expect(eventWhen(event(1, NOW + 20 * MIN, NOW + 30 * MIN), NOW)).toBe('In 20 min');
    expect(eventWhen(event(1, NOW + 18 * 60 * MIN, NOW + 19 * 60 * MIN), NOW)).toMatch(/^Tomorrow /);
    expect(eventWhen(event(1, 0, 1, true), NOW)).toBe('Today');
  });

  it('asks for the weather again after 30 minutes, and hides a weather that is too old', () => {
    expect(needsRefresh(null, NOW)).toBe(true);
    expect(needsRefresh(weather, NOW + WEATHER_REFRESH_MS - 1)).toBe(false);
    expect(needsRefresh(weather, NOW + WEATHER_REFRESH_MS)).toBe(true);
    expect(needsRefresh(weather, NOW - 1)).toBe(true);
    expect(shownWeather(weather, NOW + 60 * MIN)).toBe(weather);
    expect(shownWeather(weather, NOW + 7 * 60 * MIN)).toBeNull();
    expect(weatherKey({ units: 'celsius' })).not.toBe(weatherKey({ units: 'fahrenheit' }));
    expect(weatherLook({ code: 999, isDay: true }).name).toBe('Weather');
    expect(weatherSearch({ city: 'Amsterdam' })).toBe('weather Amsterdam');
  });

  it('reads the weather cache and drops broken entries', () => {
    expect(parseWeatherCache(JSON.stringify({ a: weather, b: { temperature: 'warm' } }))).toEqual({ a: weather });
    expect(parseWeatherCache('not json')).toEqual({});
    expect(parseWeatherCache(null)).toEqual({});
    expect(() => parseWeather({ ...weather, unit: 'k' })).toThrow(TypeError);
  });

  it('orders status lines by the map, top row first, then off-map panes, and keeps the tile lines', () => {
    const panes = [
      { id: 'low', label: 'Low', x: 0, y: -1, sameOrigin: false, kind: 'site' as const },
      { id: 'top', label: 'Top', x: 1, y: 1, sameOrigin: false, kind: 'site' as const },
    ];
    const offMap = [{ id: 'off', label: 'Off', sameOrigin: false, kind: 'site' as const }];
    const lines = { low: 'b', top: 'a', off: 'c', gone: 'x' };
    expect(orderedLines(lines, panes, offMap, 3).map(line => line.paneId)).toEqual(['top', 'low', 'off']);
    expect(orderedLines(lines, panes, offMap, 1)).toHaveLength(1);
  });

  it('stores the tile in the grid data with its rules, and adds it as a full-width row', () => {
    const item = (tile: unknown) => ({ items: [{ id: 'g', col: 0, row: 0, w: 5, h: 1, tile }] });
    expect(parseGridPane(item({ ...DEFAULT_GLANCE, city: 'Amsterdam', weatherApp: 'com.example.weather' })).items[0].tile).toEqual({ ...DEFAULT_GLANCE, city: 'Amsterdam', weatherApp: 'com.example.weather' });
    expect(() => parseGridPane(item({ ...DEFAULT_GLANCE, lines: 4 }))).toThrow(InvalidDataError);
    expect(() => parseGridPane(item({ ...DEFAULT_GLANCE, units: 'kelvin' }))).toThrow(InvalidDataError);
    expect(() => parseGridPane(item({ ...DEFAULT_GLANCE, city: '' }))).toThrow(InvalidDataError);
    expect(() => parseGridPane(item({ ...DEFAULT_GLANCE, weatherApp: 'not a package' }))).toThrow(InvalidDataError);
    const added = addGlance([{ id: 'a', col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: 'x.y' } }], { columns: 5, rows: 7 });
    expect(added?.at(-1)).toMatchObject({ col: 0, row: 1, w: 5, h: 1, tile: DEFAULT_GLANCE });
    expect(withCity(DEFAULT_GLANCE, '  Paris ')).toEqual({ ...DEFAULT_GLANCE, city: 'Paris' });
    expect(withCity({ ...DEFAULT_GLANCE, city: 'Paris' }, ' ')).toEqual(DEFAULT_GLANCE);
    expect(withCity(DEFAULT_GLANCE, 'x'.repeat(101))).toBeNull();
  });
});
