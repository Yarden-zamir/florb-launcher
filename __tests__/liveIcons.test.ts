import { changesEveryMinute, fillTemplate, liveLayers, untilNextChange } from '../web/launcher/src/liveIcons';
import { parseIconPack, parseLiveIcons } from '../src/iconPack';

// 2026-11-06 is a Friday. 15:42 local time.
const now = new Date(2026, 10, 6, 15, 42, 30);

describe('live icons', () => {
  it('fills the known placeholders and keeps other braces', () => {
    const template = '<svg><style>.d{fill:red}</style><text>{day}</text><text>{weekday} {month}</text><g transform="rotate({hourAngle} 50 50)"/><g transform="rotate({minuteAngle} 50 50)"/>{hour}:{minute}{unknown}</svg>';
    expect(fillTemplate(template, now)).toBe(
      '<svg><style>.d{fill:red}</style><text>6</text><text>Fri Nov</text><g transform="rotate(111 50 50)"/><g transform="rotate(252 50 50)"/>15:42{unknown}</svg>',
    );
  });

  it('shows the calendar image of the day, and turns clock hands like Launcher3', () => {
    const days = Array.from({ length: 31 }, (_, index) => `day-${index + 1}.png`);
    expect(liveLayers({ kind: 'calendar', days }, now)).toEqual([{ src: 'day-6.png', rotate: 0 }]);
    const hand = (image: string) => ({ image, from: 0, to: 3600 });
    const layers = liveLayers({ kind: 'clock', face: 'face.png', hour: hand('h.png'), minute: hand('m.png'), defaultHour: 0, defaultMinute: 0 }, now);
    // Hour level 3 * 60 + 42 = 222, minute level 42 + 3 * 60 = 222; 3600 degrees over 10000 levels.
    expect(layers.map(layer => [layer.src, Math.round(layer.rotate * 10) / 10])).toEqual([
      ['face.png', 0],
      ['h.png', 79.9],
      ['m.png', 79.9],
    ]);
  });

  it('ticks every minute only for icons that show the time, else at midnight', () => {
    expect(changesEveryMinute({ kind: 'svg', template: '<svg>{day}</svg>' })).toBe(false);
    expect(changesEveryMinute({ kind: 'svg', template: '<svg>{minuteAngle}</svg>' })).toBe(true);
    expect(untilNextChange(true, now)).toBe(30_000);
    expect(untilNextChange(false, now)).toBe((8 * 3600 + 17 * 60 + 30) * 1000);
  });

  it('refuses a live icon of the wrong shape from the native side', () => {
    expect(() => parseLiveIcons({ 'a.b': { kind: 'calendar', days: ['x'] } })).toThrow('a.b');
    expect(parseLiveIcons(undefined)).toEqual({});
  });

  it('reads the Neo minimal pack of this repo, with live Calendar and Clock icons', () => {
    const pack = parseIconPack(JSON.stringify(require('../packs/neo-minimal/pack.json')));
    expect(Object.keys(pack.live)).toEqual(['com.google.android.calendar', 'com.oneplus.deskclock']);
    expect(fillTemplate(pack.live['com.google.android.calendar'], now)).toContain('>6</text>');
    expect(pack.fallback?.monochrome).toBe('#000000');
  });
});
