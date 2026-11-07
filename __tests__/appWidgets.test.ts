import { APP_WIDGETS_LIMIT, isAndroidWidgetPane, isLauncherPane, isProviderName, isSitePane, launcherPaneKind, newAndroidWidgetPane, parseConfig } from '../src/config';
import { seedConfig } from '../src/seed';

describe('Android widget panes (README R44)', () => {
  const config = seedConfig([]);
  const withPane = (pane: object) => JSON.stringify({ ...config, panes: [...config.panes, { id: 'aw', at: { x: 9, y: 9 }, label: 'Widgets', ...pane }] });

  it('keeps the provider names in order and is no website', () => {
    const providers = ['com.google.android.deskclock/com.android.alarmclock.DigitalAppWidgetProvider', 'com.example/.Widget$Inner'];
    const pane = parseConfig(withPane({ appWidgets: providers })).panes.find(candidate => candidate.id === 'aw');
    expect(pane !== undefined && isAndroidWidgetPane(pane) && pane.appWidgets).toEqual(providers);
    expect(pane !== undefined && [isSitePane(pane), isLauncherPane(pane), launcherPaneKind(pane)]).toEqual([false, false, null]);
  });

  it('refuses website fields, bad provider names and too many widgets', () => {
    expect(() => parseConfig(withPane({ appWidgets: [], url: 'https://a.com/' }))).toThrow('has no url');
    expect(() => parseConfig(withPane({ appWidgets: ['com.example'] }))).toThrow('appWidgets[0]');
    expect(() => parseConfig(withPane({ appWidgets: Array.from({ length: APP_WIDGETS_LIMIT + 1 }, () => 'a/b') }))).toThrow(`more than ${APP_WIDGETS_LIMIT}`);
  });

  it('accepts only package/class names', () => {
    for (const bad of ['', 'a', '/b', 'a/', 'a/b/c', 'a b/c', 'a/b;c', `a/${'b'.repeat(300)}`]) {
      expect([bad, isProviderName(bad)]).toEqual([bad, false]);
    }
    expect(isProviderName('com.android.calendar/.widget.CalendarAppWidgetProvider')).toBe(true);
  });

  it('starts empty', () => {
    const pane = newAndroidWidgetPane({ x: 1, y: 1 }, 'id');
    expect(parseConfig(withPane({ ...pane, id: 'aw', at: { x: 9, y: 9 } })).panes.some(candidate => candidate.id === 'aw' && isAndroidWidgetPane(candidate) && candidate.appWidgets.length === 0)).toBe(true);
  });
});
