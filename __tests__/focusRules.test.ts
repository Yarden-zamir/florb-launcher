import { parseFocus } from '../web/launcher/src/focus';
import { InvalidDataError } from '../web/launcher/src/model';
import { clock, contextNeeds, contextText, parseClock, parseContextRule, type ContextRule } from '../web/launcher/src/rules/context';

const fail = (message: string): never => {
  throw new Error(message);
};
const work: ContextRule = {
  match: 'any',
  conditions: [
    { kind: 'time', from: 22 * 60, to: 6 * 60, days: [5, 6] },
    { kind: 'wifi', ssid: 'Office' },
    { kind: 'bluetooth', name: 'Car' },
    { kind: 'charging' },
    { kind: 'headphones' },
  ],
};

describe('context rules of focus modes (R82)', () => {
  it('reads back, and a mode keeps its rule', () => {
    expect(parseContextRule(JSON.parse(JSON.stringify(work)), 'when', fail)).toEqual(work);
    const mode = { id: 'night', name: 'Night', panes: {}, grids: {}, hideApps: [], when: work };
    expect(parseFocus({ modes: [mode] }).modes[0].when).toEqual(work);
  });

  it('refuses rules that the phone cannot test', () => {
    const broken = (rule: unknown) => () => parseContextRule(rule, 'when', fail);
    expect(broken({ match: 'all', conditions: [] })).toThrow(/1 to 10 conditions/);
    expect(broken({ match: 'most', conditions: [{ kind: 'charging' }] })).toThrow(/match/);
    expect(broken({ match: 'all', conditions: [{ kind: 'time', from: 0, to: 1440, days: [1] }] })).toThrow(/minute of the day/);
    expect(broken({ match: 'all', conditions: [{ kind: 'time', from: 0, to: 60, days: [] }] })).toThrow(/days/);
    expect(broken({ match: 'all', conditions: [{ kind: 'time', from: 0, to: 60, days: [7] }] })).toThrow(/days/);
    expect(broken({ match: 'all', conditions: [{ kind: 'wifi', ssid: ' ' }] })).toThrow(/ssid/);
    expect(broken({ match: 'all', conditions: [{ kind: 'place' }] })).toThrow(/kind/);
    expect(() => parseFocus({ modes: [{ id: 'a', name: 'A', panes: {}, grids: {}, hideApps: [], when: { match: 'all', conditions: [] } }] })).toThrow(InvalidDataError);
  });

  it('names the access that the phone needs, and says each condition in words', () => {
    expect(contextNeeds(work)).toEqual({ location: true, bluetooth: true });
    expect(contextNeeds({ match: 'all', conditions: [{ kind: 'charging' }] })).toEqual({ location: false, bluetooth: false });
    expect(work.conditions.map(contextText)).toEqual(['22:00 to 06:00, Fri, Sat', 'On Wi-Fi Office', 'Car connected', 'Charging', 'Headphones connected']);
    expect(contextText({ kind: 'time', from: 0, to: 0, days: [0, 1, 2, 3, 4, 5, 6] })).toBe('All day, every day');
  });

  it('reads and writes HH:MM', () => {
    expect(clock(9 * 60 + 5)).toBe('09:05');
    expect(parseClock('09:05')).toBe(545);
    expect(['24:00', '9:5', '09:60', 'x', '09:05:00'].map(parseClock)).toEqual([null, null, null, null, null]);
  });
});
