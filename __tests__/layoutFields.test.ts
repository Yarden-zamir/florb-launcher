import { newAndroidWidgetPane, launcherPane, newSitePane, newWidgetPane, parseConfig, withCode, type SitePaneSpec } from '../src/config';
import { sameConfig } from '../src/remote/protocol';
import { seedConfig } from '../src/seed';
import { EXAMPLE_WIDGET } from '../web/launcher/src/widget';

/** A layout with each kind of pane and each optional field, as plain JSON. */
function fullLayout() {
  const seed = seedConfig([]);
  const site = newSitePane('https://www.example.com/a?b#c', { x: 5, y: 0 }, 'site') as SitePaneSpec;
  const box = { id: 'w1', col: 0, row: 0, w: 2, h: 2, widgets: ['a.b/.C', 'a.b/.D'], padding: true, radius: 12 };
  const layout = {
    ...seed,
    panes: [
      ...seed.panes,
      launcherPane('search', { x: 0, y: 1 }, 'search'),
      launcherPane('canvas', null, 'canvas'),
      { ...withCode(site, 'body{}', 'void 0'), desktopMode: true, launcher: true, hiddenElements: ['#ad'] },
      newWidgetPane({ ...EXAMPLE_WIDGET, hosts: ['api.example.com'] }, null, 'widget'),
      { ...newAndroidWidgetPane({ x: 6, y: 0 }, 'android'), appWidgets: { columns: 4, rows: 8, screenRows: 6, gap: 4, margin: 0, padding: false, radius: 8, background: '#10203080', items: [box] } },
    ],
    settings: {
      hiddenApps: ['a.b'],
      appLabels: { 'a.b': 'B' },
      iconPack: 'florb:neo',
      iconOverrides: { 'a.b': { kind: 'original' }, 'a.c': { kind: 'pack', pack: 'android:x.y', icon: 'c' } },
      iconPackSources: { 'florb:neo': 'https://example.com/neo.json' },
      pageDots: { shown: false, holdMs: 700 },
      launcherBundle: 'https://example.com/bundle.json',
    },
  };
  return JSON.parse(JSON.stringify(layout)) as Record<string, any>;
}

/** The same layout from a newer Florb: each object that this version reads has a field that it does not know. */
function newerLayout() {
  const layout = fullLayout();
  const extra = { zz: { deep: [1, null] }, later: 'yes' };
  Object.assign(layout, extra);
  Object.assign(layout.settings, extra);
  Object.assign(layout.settings.pageDots, extra);
  Object.values(layout.settings.iconOverrides).forEach(override => Object.assign(override as object, extra));
  for (const pane of layout.panes) {
    Object.assign(pane, extra);
    if (pane.widget !== undefined) {
      Object.assign(pane.widget, extra);
    }
    if (pane.appWidgets !== undefined) {
      Object.assign(pane.appWidgets, extra);
      Object.assign(pane.appWidgets.items[0], extra);
    }
  }
  return layout;
}

describe('stored layouts', () => {
  it('round-trips every kind of pane and every optional field', () => {
    expect(JSON.parse(JSON.stringify(parseConfig(JSON.stringify(fullLayout()))))).toEqual(fullLayout());
  });

  it('keeps the fields of a newer Florb that this version does not know', () => {
    const newer = newerLayout();
    const read = JSON.parse(JSON.stringify(parseConfig(JSON.stringify(newer)))) as object;
    expect(read).toEqual(newer);
    expect(read).not.toEqual(fullLayout());
  });

  it('compares layouts by content when another writer put unknown fields in another order', () => {
    const newer = parseConfig(JSON.stringify(newerLayout()));
    const { later, zz, ...rest } = newerLayout();
    expect(sameConfig(newer, parseConfig(JSON.stringify({ later, ...rest, zz })))).toBe(true);
    expect(sameConfig(newer, parseConfig(JSON.stringify({ ...rest, zz })))).toBe(false);
  });

  it('refuses a known field with a value that it cannot read, so the stored layout stays', () => {
    const layout = fullLayout();
    layout.settings.iconOverrides['a.b'] = { kind: 'animated' };
    expect(() => parseConfig(JSON.stringify(layout))).toThrow('iconOverrides.a.b.kind is unknown');
    const pane = { id: 'new', at: null, label: 'A kind of a newer Florb', film: {} };
    expect(() => parseConfig(JSON.stringify({ ...fullLayout(), panes: [...fullLayout().panes, pane] }))).toThrow('.url is not text');
  });
});
