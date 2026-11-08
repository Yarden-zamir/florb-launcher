import { parseAction } from '../web/launcher/src/actions';
import { AUTOMATION_ACTIONS, actionKindOf, parseFocus } from '../web/launcher/src/focus';
import { InvalidDataError } from '../web/launcher/src/model';

const automation = (then: string) => ({ id: 'car', name: 'Car', when: { match: 'all', conditions: [{ kind: 'bluetooth', name: 'Car' }] }, then });

describe('automations (R83)', () => {
  it('reads back, and a layout without automations has none', () => {
    const focus = parseFocus({ modes: [], automations: [automation('florb://action/focus?mode=drive')] });
    expect(focus.automations).toEqual([automation('florb://action/focus?mode=drive')]);
    expect(parseFocus({ modes: [] }).automations).toEqual([]);
  });

  it('runs only Florb actions, and never the add sheet or the layout editor', () => {
    for (const then of ['https://example.com', 'florb://add', 'florb://action/editor', 'florb://action/unknown']) {
      expect(() => parseFocus({ modes: [], automations: [automation(then)] })).toThrow(InvalidDataError);
    }
    expect(() => parseFocus({ modes: [], automations: [automation('florb://action/lastApp'), automation('florb://action/lock')] })).toThrow(/same id/);
    expect(AUTOMATION_ACTIONS.map(action => action.kind)).toEqual(expect.arrayContaining(['lastApp', 'app', 'focus', 'miniPane']));
    expect(actionKindOf('florb://action/miniPane?pane=a&size=small')).toBe('miniPane');
  });

  it('"Open the last app" is a gesture action too', () => {
    expect(parseAction({ kind: 'lastApp' }, 'tap')).toEqual({ kind: 'lastApp' });
  });
});
