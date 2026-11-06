import { isDataKey, isPackageName, parseNotifications } from '../web/launcher/src/protocol';

/** The same examples as LauncherBridgeTest.kt: the page and the launcher agree on what a package name is. */
describe('bridge checks on the page side', () => {
  it('accepts package names and refuses everything else', () => {
    expect(isPackageName('com.android.chrome')).toBe(true);
    for (const bad of ['../../etc', 'intent://x', 'com', 'com.a b', 'x'.repeat(256) + '.a', 7]) {
      expect(isPackageName(bad)).toBe(false);
    }
  });

  it('accepts data keys of 1 to 100 characters', () => {
    expect(isDataKey('pane:home')).toBe(true);
    expect(isDataKey('')).toBe(false);
    expect(isDataKey('k'.repeat(101))).toBe(false);
  });
});

describe('notifications in the long-press menu', () => {
  it('reads the reply of a notifications request and refuses a wrong shape', () => {
    const note = { key: '0|com.chat|1|null|10123', title: 'Dana', text: 'Hi', time: 1, clearable: true };
    expect(parseNotifications([note])).toEqual([note]);
    expect(() => parseNotifications([{ ...note, time: 'now' }])).toThrow(TypeError);
  });
});
