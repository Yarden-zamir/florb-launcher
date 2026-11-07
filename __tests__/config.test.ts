import { InvalidConfigError, DEFAULT_PAGE_DOTS, isSitePane, type SitePaneSpec, PANE_CODE_LIMIT, withCode, defaultAppHosts, PAGE_DOTS_HEIGHT, pageDotsHeight, hostMatches, httpsHost, httpsOrigin, launcherPane, launcherPaneKind, newAndroidWidgetPane, newSitePane, parseConfig, reachablePanes, siteDomain } from '../src/config';
import { seedConfig } from '../src/seed';
import type { LauncherApp } from '../src/apps';
import { fits, tileApps } from '../web/launcher/src/grid';
import { KEYS, parseLauncherData } from '../web/launcher/src/model';
import { DATA_LIMITS, LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

const apps: LauncherApp[] = ['Chrome', 'Camera', 'GitHub', 'Claude', 'Slack', 'Discord', 'Maps', 'Waze', 'YouTube', 'Instagram'].map(
  label => ({ label, packageName: `pkg.${label.toLowerCase()}`, icon: '' }),
);

describe('configuration', () => {
  it('shows the page dots when the layout does not say, and checks the hold time', () => {
    const config = seedConfig(apps);
    const settings: Record<string, unknown> = { ...config.settings };
    delete settings.pageDots;
    expect(parseConfig(JSON.stringify({ ...config, settings })).settings.pageDots).toEqual({ shown: true, holdMs: 400 });
    expect(() => parseConfig(JSON.stringify({ ...config, settings: { ...settings, pageDots: { shown: true, holdMs: 50 } } }))).toThrow('holdMs');
  });

  it('gives the collapsed page dots one height for every map (PageDotsView.overlayHeight), none without dots', () => {
    const at = (x: number, y: number) => ({ at: { x, y } });
    const column = Array.from({ length: 11 }, (_, y) => at(0, -y));
    expect(pageDotsHeight([at(0, 0), at(1, 0), at(-1, 0)], DEFAULT_PAGE_DOTS)).toBe(PAGE_DOTS_HEIGHT);
    expect(pageDotsHeight(column, DEFAULT_PAGE_DOTS)).toBe(PAGE_DOTS_HEIGHT);
    expect(PAGE_DOTS_HEIGHT).toBe(28);
    expect(pageDotsHeight([at(0, 0)], DEFAULT_PAGE_DOTS)).toBe(0);
    // Off-map panes have no dot (README R56).
    expect(pageDotsHeight([at(0, 0), { at: null }], DEFAULT_PAGE_DOTS)).toBe(0);
    expect(pageDotsHeight([at(0, 0), at(1, 0)], { ...DEFAULT_PAGE_DOTS, shown: false })).toBe(0);
  });

  it('accepts the starting layout and round-trips it', () => {
    const config = seedConfig(apps);
    expect(parseConfig(JSON.stringify(config))).toEqual(config);
  });

  it('places every starting tile inside the grid without overlaps, as data of the bundled launcher panes', () => {
    const config = seedConfig(apps);
    const home = config.panes.find(pane => pane.id === 'home');
    expect(home && launcherPaneKind(home)).toBe('grid');
    const data = parseLauncherData(config.appData[LAUNCHER_ORIGIN]);
    const items = data.panes.home.items;
    const size = { columns: data.grid.columns, rows: data.grid.rows };
    items.forEach((item, index) => {
      expect(fits(items.slice(0, index), item, size)).toBe(true);
    });
    const chat = items.find(item => item.tile.kind === 'folder' && item.tile.name === 'Chat');
    expect(chat === undefined ? [] : tileApps(chat.tile)).toEqual(['pkg.discord', 'pkg.slack']);
    expect(data.dock.flatMap(entry => tileApps(entry.tile))).toEqual(['pkg.camera', 'pkg.chrome']);
  });

  it('checks the stored data of launcher panes: origins, keys and size', () => {
    const config = seedConfig(apps);
    const withData = (appData: object) => JSON.stringify({ ...config, appData });
    expect(() => parseConfig(withData({ 'https://Example.com/': {} }))).toThrow('origin');
    expect(() => parseConfig(withData({ 'http://example.com': {} }))).toThrow('origin');
    expect(() => parseConfig(withData({ 'https://example.com': { '': 1 } }))).toThrow('key');
    expect(() => parseConfig(withData({ 'https://example.com': { big: 'x'.repeat(DATA_LIMITS.stored) } }))).toThrow('larger');
    expect(parseConfig(withData({ 'https://example.com:8443': { [KEYS.dock]: ['a.b'] } })).appData).toEqual({
      'https://example.com:8443': { dock: ['a.b'] },
    });
  });

  it('keeps own CSS and scripts of a pane within the limit, and stores none when they are empty', () => {
    const config = seedConfig(apps);
    const withCss = { ...config, panes: config.panes.map(pane => (pane.id === 'groceries' && isSitePane(pane) ? withCode(pane, 'body{margin:0}', 'console.log(1)') : pane)) };
    const groceries = parseConfig(JSON.stringify(withCss)).panes.find((pane): pane is SitePaneSpec => pane.id === 'groceries' && isSitePane(pane));
    expect(groceries?.css).toBe('body{margin:0}');
    expect(groceries?.script).toBe('console.log(1)');
    expect(groceries && Object.keys(withCode(groceries, '', ''))).not.toContain('css');
    const tooLong = { ...config, panes: config.panes.map(pane => (pane.id === 'groceries' ? { ...pane, script: 'x'.repeat(PANE_CODE_LIMIT + 1) } : pane)) };
    expect(() => parseConfig(JSON.stringify(tooLong))).toThrow('script');
    const notText = { ...config, panes: config.panes.map(pane => (pane.id === 'groceries' ? { ...pane, css: 7 } : pane)) };
    expect(() => parseConfig(JSON.stringify(notText))).toThrow(InvalidConfigError);
  });

  it('reads off-map panes: any number of them, never Home, never without at (R56)', () => {
    const config = seedConfig(apps);
    const offMap = [launcherPane('search', null, 'mini-search'), newAndroidWidgetPane(null, 'calendar')];
    const parsed = parseConfig(JSON.stringify({ ...config, panes: [...config.panes, ...offMap] }));
    expect(parsed.panes.filter(pane => pane.at === null).map(pane => pane.id)).toEqual(['mini-search', 'calendar']);
    expect(reachablePanes(parsed).has('calendar')).toBe(false);
    const withoutAt: Record<string, unknown> = { ...offMap[0] };
    delete withoutAt.at;
    expect(() => parseConfig(JSON.stringify({ ...config, panes: [...config.panes, withoutAt] }))).toThrow('is not a pane');
    const homeOff = config.panes.map(pane => (pane.at?.x === 0 && pane.at.y === 0 ? { ...pane, at: null } : pane));
    expect(() => parseConfig(JSON.stringify({ ...config, panes: homeOff }))).toThrow('no Home pane');
    expect(() => parseConfig(JSON.stringify({ ...config, panes: [...config.panes, { ...offMap[0], at: { x: 0 } }] }))).toThrow('at.y');
  });

  it('keeps the bundled launcher panes launchers', () => {
    const config = seedConfig(apps);
    const notLauncher = { ...launcherPane('drawer', { x: 0, y: 1 }, 'up'), launcher: false };
    expect(() => parseConfig(JSON.stringify({ ...config, panes: [...config.panes, notLauncher] }))).toThrow('launcher must be true');
  });

  it('rejects broken configurations with a reason', () => {
    const config = seedConfig(apps);
    const without = (change: object) => JSON.stringify({ ...config, ...change });
    expect(() => parseConfig('{')).toThrow(InvalidConfigError);
    expect(() => parseConfig(without({ panes: config.panes.filter(pane => pane.id !== 'home') }))).toThrow('no Home pane');
    expect(() => parseConfig(without({ version: 1 }))).toThrow('version 2');
    expect(() => parseConfig(without({ settings: { ...config.settings, iconOverrides: undefined } }))).toThrow('iconOverrides');
    expect(() =>
      parseConfig(without({ panes: [...config.panes, { ...config.panes[1], id: 'other' }] })),
    ).toThrow('share a map position');
    expect(() =>
      parseConfig(without({ panes: config.panes.map(pane => ({ ...pane, url: 'http://x.test/' })) })),
    ).toThrow('https');
  });

  it('reads hosts with plain string rules, like SitePage.kt', () => {
    expect(httpsHost('https://User@Example.com:8443/a?b#c')).toBe('example.com');
    expect(httpsHost('http://example.com')).toBeNull();
    expect(hostMatches('team.cloudflareaccess.com', '*.cloudflareaccess.com')).toBe(true);
    expect(hostMatches('cloudflareaccess.com.evil.test', '*.cloudflareaccess.com')).toBe(false);
    expect(newSitePane('https://www.news.example/x', { x: -3, y: 0 }, 's')).toMatchObject({
      label: 'News',
      appHosts: ['www.news.example', 'news.example', '*.news.example'],
    });
    expect(newSitePane('ftp://x', { x: -3, y: 0 }, 's')).toBeNull();
    expect(httpsOrigin('https://User@Example.com:8443/a')).toBe('https://example.com:8443');
    expect(httpsOrigin('https://example.com:443/a')).toBe('https://example.com');
    expect(httpsOrigin('https://example.com:x/')).toBeNull();
  });
});

describe('site hosts and reachability', () => {
  it('lets a new site load its whole domain, so a start pane that moves to www or consent still shows', () => {
    expect(siteDomain('www.google.com')).toBe('google.com');
    expect(siteDomain('mail.example.co.il')).toBe('example.co.il');
    expect(siteDomain('localhost')).toBe('localhost');
    const hosts = defaultAppHosts('google.com');
    expect(['www.google.com', 'consent.google.com', 'google.com'].every(host => hosts.some(pattern => hostMatches(host, pattern)))).toBe(true);
    expect(hosts.some(pattern => hostMatches('google.co.il', pattern))).toBe(false);
  });

  it('finds the panes that a swipe reaches from Home along rows and columns', () => {
    const config = seedConfig(apps);
    const island = launcherPane('drawer', { x: 2, y: 2 }, 'island');
    const withIsland = { ...config, panes: [...config.panes, island] };
    expect(reachablePanes(config).size).toBe(config.panes.length);
    expect(reachablePanes(withIsland).has('island')).toBe(false);
  });
});
