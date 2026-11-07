import { InvalidConfigError, isWidgetPane, newWidgetPane, parseConfig } from '../src/config';
import { seedConfig } from '../src/seed';
import { addWidget } from '../web/launcher/src/grid';
import { applyDrop } from '../web/launcher/src/drop';
import { InvalidDataError, parseGridPane } from '../web/launcher/src/model';
import { EXAMPLE_WIDGET, WIDGET_LIMITS, WIDGET_TILE_ORIGIN, isWidgetHost, widgetFrameSrc, widgetPolicy, widgetTileSrc } from '../web/launcher/src/widget';

describe('widgets', () => {
  // The same text as WidgetTest.kt: the native copy of the policy must stay equal.
  it('allows inline code and https loads only from the listed hosts', () => {
    expect(widgetPolicy([])).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; " +
        "connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'",
    );
    expect(widgetPolicy(['api.example.com', '*.cdn.net'])).toBe(
      "default-src 'none'; script-src 'unsafe-inline' https://api.example.com https://*.cdn.net; style-src 'unsafe-inline' https://api.example.com https://*.cdn.net; " +
        'img-src data: blob: https://api.example.com https://*.cdn.net; font-src data: https://api.example.com https://*.cdn.net; ' +
        'media-src data: blob: https://api.example.com https://*.cdn.net; connect-src https://api.example.com https://*.cdn.net; ' +
        "frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'",
    );
  });

  it('refuses hosts that could add a directive or name a host of Florb', () => {
    for (const bad of ['a.com; script-src *', 'A.com', '*', '*.com x', '-a.com', 'appassets.androidplatform.net', '*.androidplatform.net', 'x.widget.florb.invalid', 'invalid', '']) {
      expect([bad, isWidgetHost(bad)]).toEqual([bad, false]);
    }
    expect(isWidgetHost('*.example.co.il')).toBe(true);
  });

  it('keeps a widget pane free of website fields and within the limits', () => {
    const config = seedConfig([]);
    const withWidget = (widget: unknown, extra: object = {}) =>
      JSON.stringify({ ...config, panes: [...config.panes, { id: 'clock', at: { x: 9, y: 9 }, label: 'Clock', widget, ...extra }] });
    const pane = parseConfig(withWidget(EXAMPLE_WIDGET)).panes.find(candidate => candidate.id === 'clock');
    expect(pane !== undefined && isWidgetPane(pane) && pane.widget).toEqual(EXAMPLE_WIDGET);
    expect(() => parseConfig(withWidget(EXAMPLE_WIDGET, { launcher: true }))).toThrow('has no launcher');
    expect(() => parseConfig(withWidget({ html: 'x'.repeat(WIDGET_LIMITS.html + 1), hosts: [] }))).toThrow(InvalidConfigError);
    expect(() => parseConfig(withWidget({ html: '', hosts: ['evil.com; script-src *'] }))).toThrow('hosts[0]');
    const fake = { ...newWidgetPane(EXAMPLE_WIDGET, { x: 9, y: 9 }, 'x'), widget: undefined, url: 'https://w1.widget.florb.invalid/', appHosts: ['w1.widget.florb.invalid'], signInHosts: [], desktopMode: false, hiddenElements: [], launcher: false };
    expect(() => parseConfig(JSON.stringify({ ...config, panes: [...config.panes, fake] }))).toThrow('widget address');
  });

  it('gives a tile an address that changes with its widget', () => {
    const src = widgetTileSrc('home', 'w 1', EXAMPLE_WIDGET);
    expect(src.startsWith(`${WIDGET_TILE_ORIGIN}/home/w%201?v=`)).toBe(true);
    expect(widgetTileSrc('home', 'w 1', { ...EXAMPLE_WIDGET, hosts: ['a.com'] })).not.toBe(src);
    expect(widgetTileSrc('home', 'w 1', EXAMPLE_WIDGET)).toBe(src);
  });

  it('puts the policy in front of a widget in a data document, for the editor', () => {
    const src = widgetFrameSrc({ html: '<p>"hi"</p>', hosts: [] });
    expect(src.startsWith('data:text/html;charset=utf-8,')).toBe(true);
    const page = decodeURIComponent(src.slice(src.indexOf(',') + 1));
    expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<p>"hi"</p>'));
    expect(page).toContain(`content="${widgetPolicy([])}"`);
  });

  it('places a widget tile, checks it, and drops no app on it', () => {
    const size = { columns: 4, rows: 4 };
    const items = addWidget([], size, EXAMPLE_WIDGET);
    expect(items).toEqual([expect.objectContaining({ col: 0, row: 0, w: 4, h: 2, tile: { kind: 'widget', widget: EXAMPLE_WIDGET } })]);
    expect(parseGridPane({ items }).items).toEqual(items);
    expect(() => parseGridPane({ items: [{ ...items?.[0], tile: { kind: 'widget', widget: { html: 1, hosts: [] } } }] })).toThrow(InvalidDataError);
    const dockEntry = { id: 'd', tile: { kind: 'app', packageName: 'a.b' } } as const;
    const layout = { items: items ?? [], dock: [dockEntry] };
    const widgetId = items?.[0].id ?? '';
    expect(applyDrop(layout, { from: 'dock', entry: dockEntry }, { kind: 'merge', itemId: widgetId }, size, 5)).toBeNull();
  });
});
