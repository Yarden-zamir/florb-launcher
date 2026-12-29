/**
 * Words and dates of search rows (README R53, R54). Plain TypeScript without DOM types: the tests use it.
 */
import type { CalendarEvent } from '../protocol';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * A contact's date as Android stores it: `1990-03-04` gives "4 Mar 1990", `--03-04` (no year) gives "4 Mar". Other
 * text stays as it is: some accounts store free text.
 */
export function formatContactDate(value: string): string {
  const parts = value.startsWith('--') ? ['', ...value.slice(2).split('-')] : value.split('-');
  if (parts.length !== 3) {
    return value;
  }
  const [year, month, day] = parts;
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12 || !Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 31) {
    return value;
  }
  const date = `${dayNumber} ${MONTHS[monthNumber - 1]}`;
  return year === '' ? date : `${date} ${year}`;
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function startOfDay(time: Date): number {
  return new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime();
}

/**
 * When an event is, in the phone's time zone: "Today 14:00", "Tomorrow 09:30", "Yesterday", "Mon 4 Nov 14:00", and
 * the year when it is not this year. All-day events have no time. Android stores an all-day event at midnight UTC.
 */
export function formatEventTime(event: CalendarEvent, now: number): string {
  const begin = event.allDay ? new Date(new Date(event.begin).getUTCFullYear(), new Date(event.begin).getUTCMonth(), new Date(event.begin).getUTCDate()) : new Date(event.begin);
  const today = new Date(now);
  const days = Math.round((startOfDay(begin) - startOfDay(today)) / 86_400_000);
  const named = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : null;
  const year = begin.getFullYear() === today.getFullYear() ? '' : ` ${begin.getFullYear()}`;
  const day = named ?? `${WEEKDAYS[begin.getDay()]} ${begin.getDate()} ${MONTHS[begin.getMonth()]}${year}`;
  return event.allDay ? day : `${day} ${twoDigits(begin.getHours())}:${twoDigits(begin.getMinutes())}`;
}
