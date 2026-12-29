/**
 * The At a Glance tile (README R74): the date and the weather on the first row, the next event under it, then the
 * status lines of panes. Every row has its height from the first frame (the box and `tile.lines`), so nothing moves
 * when the events, the weather or a line come. The tile itself takes no touches of its own: the grid's press handler
 * runs `glanceTap` with the part under the finger.
 */
import { useEffect, useState } from 'preact/hooks';
import {
  dateText,
  degrees,
  eventWhen,
  needsRefresh,
  nextEvent,
  orderedLines,
  parseWeatherCache,
  shownWeather,
  weatherKey,
  weatherLook,
  weatherSearch,
  type WeatherCache,
} from '../glance';
import type { GlanceTile } from '../model';
import { parseEvents, parseWeather, type Bounds, type CalendarEvent, type LauncherState } from '../protocol';
import { ask, call } from '../store';

const WEATHER_STORE = 'florb.glance.weather';
const EVENTS_STORE = 'florb.glance.events';
/** The tile asks for events again this often while it shows: a new or moved event comes within this time. */
const EVENTS_REFRESH_MS = 5 * 60_000;
const MINUTE = 60_000;

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be off or full: the tile then asks again next time, which costs one request.
  }
}

function readEvents(): CalendarEvent[] {
  try {
    return parseEvents(JSON.parse(readStore(EVENTS_STORE) ?? '[]'));
  } catch {
    return [];
  }
}

/** The time now, again every minute while `live`, so "In 5 min" and the date stay right. */
function useMinute(live: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, [live]);
  return now;
}

/** One request per weather key at a time, for every tile of every page. */
const asking = new Set<string>();

function useWeather(tile: GlanceTile, live: boolean, located: boolean, now: number) {
  const key = weatherKey(tile);
  const [cache, setCache] = useState<WeatherCache>(() => parseWeatherCache(readStore(WEATHER_STORE)));
  const [problem, setProblem] = useState<string | null>(null);
  const weather = cache[key] ?? null;
  const canAsk = tile.city !== undefined || located;
  useEffect(() => {
    if (!live || !canAsk || !needsRefresh(weather, now) || asking.has(key)) {
      return;
    }
    asking.add(key);
    ask({ type: 'weather', fahrenheit: tile.units === 'fahrenheit', ...(tile.city === undefined ? {} : { city: tile.city }) })
      .then(value => {
        const next = { ...parseWeatherCache(readStore(WEATHER_STORE)), [key]: parseWeather(value) };
        writeStore(WEATHER_STORE, JSON.stringify(next));
        setCache(next);
        setProblem(null);
      })
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => asking.delete(key));
  }, [live, canAsk, key, weather, now, tile.city, tile.units]);
  return { weather: shownWeather(weather, now), problem, canAsk };
}

function useEvents(live: boolean, allowed: boolean): CalendarEvent[] {
  const [events, setEvents] = useState<CalendarEvent[]>(readEvents);
  useEffect(() => {
    if (!live || !allowed) {
      return;
    }
    // A refusal (the permission went away) keeps the last events; the next visit asks again.
    const load = () =>
      ask({ type: 'upcomingEvents' })
        .then(value => {
          const next = parseEvents(value);
          writeStore(EVENTS_STORE, JSON.stringify(next));
          setEvents(next);
        })
        .catch(() => undefined);
    load();
    const timer = setInterval(load, EVENTS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, allowed]);
  return allowed ? events : [];
}

export function GlanceView({ tile, width, height, state }: { tile: GlanceTile; width: number; height: number; state: LauncherState }) {
  const live = state.visible;
  const now = useMinute(live);
  const { weather, problem, canAsk } = useWeather(tile, live, state.access.location, now);
  const events = useEvents(live, state.access.calendar);
  const event = nextEvent(events, now);
  const lines = orderedLines(state.glance, state.panes, state.offMap, tile.lines);
  // Row heights: the first row 1.4 units, the event row and each status line 1 unit. They fill the box at most.
  const unit = `min(2.6rem, ${height / (2.4 + tile.lines)}px)`;
  const look = weather === null ? null : weatherLook(weather);
  return (
    <div class="glance" style={{ width: `${width}px`, height: `${height}px`, '--glance-unit': unit }}>
      <div class="glance-head">
        <span class="glance-part glance-date" data-glance-part="date">
          {dateText(new Date(now))}
        </span>
        <span class={`glance-part glance-weather${canAsk ? '' : ' allow'}`} data-glance-part={canAsk ? 'weather' : 'allowLocation'} title={look?.name ?? problem ?? undefined}>
          {weather !== null && look !== null ? (
            <>
              <span aria-hidden="true">{look.sign}</span> {degrees(weather.temperature)}
            </>
          ) : canAsk ? (
            '—'
          ) : (
            'Allow location'
          )}
        </span>
      </div>
      <div class="glance-row">
        {!state.access.calendar ? (
          <span class="glance-part" data-glance-part="allowCalendar">
            Allow calendar
          </span>
        ) : event === null ? (
          <span class="glance-part glance-quiet" data-glance-part="date">
            {weather === null ? 'No events today' : `${look?.name ?? ''} · ${degrees(weather.high)} / ${degrees(weather.low)}`}
          </span>
        ) : (
          <span class="glance-part" data-glance-part="event" data-event={`${event.id}:${event.begin}:${event.end}`}>
            {event.color !== undefined && <span class="glance-dot" style={{ background: event.color }} aria-hidden="true" />}
            <span class="glance-title">{event.title}</span>
            <span class="glance-when">{eventWhen(event, now)}</span>
          </span>
        )}
      </div>
      {Array.from({ length: tile.lines }, (_, index) => {
        const line = lines[index];
        return (
          <div key={index} class="glance-row glance-line">
            {line !== undefined && (
              <span class="glance-part" data-glance-part="line" data-pane={line.paneId}>
                <span class="glance-source">{line.label}</span> {line.text}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The mini pane of a status line of an off-map pane (README R57, Medium). */
const LINE_MINI = { width: 340, height: 400 } as const;

/** A tap on the tile: what the part under the finger (`target`) does. */
export function glanceTap(target: EventTarget | null, tile: GlanceTile, state: LauncherState, anchor: Bounds): void {
  const part = target instanceof Element ? target.closest('[data-glance-part]') : null;
  switch (part?.getAttribute('data-glance-part')) {
    case 'date':
      call({ type: 'openCalendar' });
      return;
    case 'event': {
      const [eventId, begin, end] = (part.getAttribute('data-event') ?? '').split(':').map(Number);
      if (![eventId, begin, end].every(Number.isSafeInteger)) {
        throw new TypeError('The event of the glance tile has no id');
      }
      call({ type: 'openEvent', eventId, begin, end });
      return;
    }
    case 'weather':
      call(tile.weatherApp === undefined ? { type: 'webSearch', query: weatherSearch(tile) } : { type: 'launch', packageName: tile.weatherApp });
      return;
    case 'allowLocation':
      call({ type: 'requestPermission', permission: 'location' });
      return;
    case 'allowCalendar':
      call({ type: 'requestPermission', permission: 'calendar' });
      return;
    case 'line': {
      const paneId = part.getAttribute('data-pane');
      const onMap = state.panes.find(pane => pane.id === paneId);
      if (onMap !== undefined) {
        call({ type: 'showPane', x: onMap.x, y: onMap.y });
      } else if (paneId !== null && state.offMap.some(pane => pane.id === paneId)) {
        call({ type: 'openMiniPane', paneId, ...LINE_MINI, anchor });
      }
      return;
    }
    default:
      call({ type: 'openCalendar' });
  }
}
