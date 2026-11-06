import { InvalidConfigError, defaultAppHosts, hostMatches, httpsHost, httpsOrigin, launcherPage, launcherPageKind, newSitePage, parseConfig, reachablePages, siteDomain } from '../src/config';
import { seedConfig } from '../src/seed';
import type { LauncherApp } from '../src/apps';
import { fits } from '../web/launcher/src/grid';
import { KEYS, parseLauncherData } from '../web/launcher/src/model';
import { DATA_LIMITS, LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

const apps: LauncherApp[] = ['Chrome', 'Camera', 'GitHub', 'Claude', 'Slack', 'Discord', 'Maps', 'Waze', 'YouTube', 'Instagram'].map(
  label => ({ label, packageName: `pkg.${label.toLowerCase()}`, icon: '' }),
);

describe('configuration', () => {
  it('accepts the starting layout and round-trips it', () => {
    const config = seedConfig(apps);
    expect(parseConfig(JSON.stringify(config))).toEqual(config);
  });

  it('places every starting tile inside the grid without overlaps, as data of the bundled launcher pages', () => {
    const config = seedConfig(apps);
    const home = config.pages.find(page => page.id === 'home');
    expect(home && launcherPageKind(home)).toBe('grid');
    const data = parseLauncherData(config.appData[LAUNCHER_ORIGIN]);
    const items = data.pages.home.items;
    const size = { columns: data.grid.columns, rows: data.grid.rows };
    items.forEach((item, index) => {
      expect(fits(items.slice(0, index), item, size)).toBe(true);
    });
    expect(items.find(item => item.tile.kind === 'folder' && item.tile.name === 'Chat')?.tile).toMatchObject({
      apps: ['pkg.discord', 'pkg.slack'],
    });
    expect(data.dock).toEqual(['pkg.camera', 'pkg.chrome']);
  });

  it('checks the stored data of launcher pages: origins, keys and size', () => {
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

  it('keeps the bundled launcher pages launchers', () => {
    const config = seedConfig(apps);
    const notLauncher = { ...launcherPage('drawer', { x: 0, y: 1 }, 'up'), launcher: false };
    expect(() => parseConfig(JSON.stringify({ ...config, pages: [...config.pages, notLauncher] }))).toThrow('launcher must be true');
  });

  it('rejects broken configurations with a reason', () => {
    const config = seedConfig(apps);
    const without = (change: object) => JSON.stringify({ ...config, ...change });
    expect(() => parseConfig('{')).toThrow(InvalidConfigError);
    expect(() => parseConfig(without({ pages: config.pages.filter(page => page.id !== 'home') }))).toThrow('no Home page');
    expect(() => parseConfig(without({ version: 1 }))).toThrow('version 2');
    expect(() => parseConfig(without({ settings: { ...config.settings, iconOverrides: undefined } }))).toThrow('iconOverrides');
    expect(() =>
      parseConfig(without({ pages: [...config.pages, { ...config.pages[1], id: 'other' }] })),
    ).toThrow('share a map position');
    expect(() =>
      parseConfig(without({ pages: config.pages.map(page => (page.kind === 'site' ? { ...page, url: 'http://x.test/' } : page)) })),
    ).toThrow('https');
  });

  it('reads hosts with plain string rules, like SitePage.kt', () => {
    expect(httpsHost('https://User@Example.com:8443/a?b#c')).toBe('example.com');
    expect(httpsHost('http://example.com')).toBeNull();
    expect(hostMatches('team.cloudflareaccess.com', '*.cloudflareaccess.com')).toBe(true);
    expect(hostMatches('cloudflareaccess.com.evil.test', '*.cloudflareaccess.com')).toBe(false);
    expect(newSitePage('https://www.news.example/x', { x: -3, y: 0 }, 's')).toMatchObject({
      label: 'News',
      appHosts: ['www.news.example', 'news.example', '*.news.example'],
    });
    expect(newSitePage('ftp://x', { x: -3, y: 0 }, 's')).toBeNull();
    expect(httpsOrigin('https://User@Example.com:8443/a')).toBe('https://example.com:8443');
    expect(httpsOrigin('https://example.com:443/a')).toBe('https://example.com');
    expect(httpsOrigin('https://example.com:x/')).toBeNull();
  });
});

describe('site hosts and reachability', () => {
  it('lets a new site load its whole domain, so a start page that moves to www or consent still shows', () => {
    expect(siteDomain('www.google.com')).toBe('google.com');
    expect(siteDomain('mail.example.co.il')).toBe('example.co.il');
    expect(siteDomain('localhost')).toBe('localhost');
    const hosts = defaultAppHosts('google.com');
    expect(['www.google.com', 'consent.google.com', 'google.com'].every(host => hosts.some(pattern => hostMatches(host, pattern)))).toBe(true);
    expect(hosts.some(pattern => hostMatches('google.co.il', pattern))).toBe(false);
  });

  it('finds the pages that a swipe reaches from Home along rows and columns', () => {
    const config = seedConfig(apps);
    const island = launcherPage('drawer', { x: 2, y: 2 }, 'island');
    const withIsland = { ...config, pages: [...config.pages, island] };
    expect(reachablePages(config).size).toBe(config.pages.length);
    expect(reachablePages(withIsland).has('island')).toBe(false);
  });
});
