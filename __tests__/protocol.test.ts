import { isDataKey, isPackageName } from '../web/launcher/src/protocol';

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
