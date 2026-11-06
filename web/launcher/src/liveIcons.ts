/**
 * Live icons (README R36): what a `LiveIcon` shows at a time, and when it changes next. Text substitution only: a
 * template never runs code, and the page shows it as an image.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import type { ClockHand, LiveIcon } from './protocol';

/** The placeholders of an SVG template and their values at `now`. */
export function templateValues(now: Date): Readonly<Record<string, string>> {
  const hour = now.getHours();
  const minute = now.getMinutes();
  return {
    day: String(now.getDate()),
    weekday: now.toLocaleDateString('en', { weekday: 'short' }),
    month: now.toLocaleDateString('en', { month: 'short' }),
    hour: String(hour),
    minute: String(minute).padStart(2, '0'),
    // Degrees from 12 o'clock, for `transform="rotate({hourAngle} 50 50)"`.
    hourAngle: String((hour % 12) * 30 + minute / 2),
    minuteAngle: String(minute * 6),
  };
}

/** The template with every known `{name}` replaced. Other braces, for example CSS rules in the SVG, stay. */
export function fillTemplate(template: string, now: Date): string {
  let text = template;
  for (const [name, value] of Object.entries(templateValues(now))) {
    text = text.split(`{${name}}`).join(value);
  }
  return text;
}

/** The angle of a hand at `level` (0 to 10000), as Android's `RotateDrawable` turns it. */
function handAngle(hand: ClockHand, level: number): number {
  return hand.from + ((hand.to - hand.from) * level) / 10000;
}

/** One image of a live icon, turned by `rotate` degrees around its centre. */
export type LiveLayer = { readonly src: string; readonly rotate: number };

/** The images that the icon shows at `now`, bottom first. */
export function liveLayers(live: LiveIcon, now: Date): ReadonlyArray<LiveLayer> {
  switch (live.kind) {
    case 'svg':
      return [{ src: `data:image/svg+xml,${encodeURIComponent(fillTemplate(live.template, now))}`, rotate: 0 }];
    case 'calendar': {
      const src = live.days[now.getDate() - 1];
      if (src === undefined) {
        throw new RangeError(`The calendar icon has no image for day ${now.getDate()}`);
      }
      return [{ src, rotate: 0 }];
    }
    case 'clock': {
      // Launcher3 ClockDrawableWrapper.AnimationInfo.applyTime: levels relative to the time that the face shows.
      const hour = now.getHours() % 12;
      const minute = now.getMinutes();
      const convertedHour = (hour + (12 - live.defaultHour)) % 12;
      const convertedMinute = (minute + (60 - live.defaultMinute)) % 60;
      const layers: LiveLayer[] = [{ src: live.face, rotate: 0 }];
      if (live.hour !== null) {
        layers.push({ src: live.hour.image, rotate: handAngle(live.hour, convertedHour * 60 + minute) });
      }
      if (live.minute !== null) {
        layers.push({ src: live.minute.image, rotate: handAngle(live.minute, convertedMinute + hour * 60) });
      }
      return layers;
    }
    default:
      throw new TypeError(`Unknown live icon ${JSON.stringify(live satisfies never)}`);
  }
}

/** True when the icon changes every minute; else it changes only at midnight. */
export function changesEveryMinute(live: LiveIcon): boolean {
  switch (live.kind) {
    case 'svg':
      return ['{hour}', '{minute}', '{hourAngle}', '{minuteAngle}'].some(name => live.template.includes(name));
    case 'calendar':
      return false;
    case 'clock':
      return true;
  }
}

/** Milliseconds from `now` to the next minute, or to the next midnight. */
export function untilNextChange(everyMinute: boolean, now: Date): number {
  const next = new Date(now);
  if (everyMinute) {
    next.setSeconds(60, 0);
  } else {
    next.setHours(24, 0, 0, 0);
  }
  return next.getTime() - now.getTime();
}
