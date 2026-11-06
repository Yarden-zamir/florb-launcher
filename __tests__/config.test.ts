import { DEFAULT_SETTINGS, InvalidConfigError, defaultAppHosts, hostMatches, httpsHost, newSitePage, parseConfig, reachablePages, siteDomain } from '../src/config';
import { seedConfig } from '../src/seed';
import type { LauncherApp } from '../src/apps';
import { fits } from '../src/grid';

const apps: LauncherApp[] = ['Chrome', 'Camera', 'GitHub', 'Claude', 'Slack', 'Discord', 'Maps', 'Waze', 'YouTube', 'Instagram'].map(
  label => ({ label, packageName: `pkg.${label.toLowerCase()}`, icon: '' }),
);

describe('configuration', () => {
  it('accepts the starting layout and round-trips it', () => {
    const config = seedConfig(apps);
    expect(parseConfig(JSON.stringify(config))).toEqual(config);
  });

  it('places every starting tile inside the grid without overlaps', () => {
    const home = seedConfig(apps).pages.find(page => page.id === 'home');
    if (home?.kind !== 'grid') {
      throw new Error('Home is not a grid');
    }
    const size = { columns: 5, rows: 7 };
    home.items.forEach((item, index) => {
      expect(fits(home.items.slice(0, index), item, size)).toBe(true);
    });
    expect(home.items.find(item => item.tile.kind === 'folder' && item.tile.name === 'Chat')?.tile).toMatchObject({
      apps: ['pkg.discord', 'pkg.slack'],
    });
  });

  it('rejects broken configurations with a reason', () => {
    const config = seedConfig(apps);
    const without = (change: object) => JSON.stringify({ ...config, ...change });
    expect(() => parseConfig('{')).toThrow(InvalidConfigError);
    expect(() => parseConfig(without({ pages: config.pages.filter(page => page.id !== 'home') }))).toThrow('no Home page');
    expect(() => parseConfig(without({ settings: { ...DEFAULT_SETTINGS, columns: 99 } }))).toThrow('columns');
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
    const island = { id: 'island', at: { x: 2, y: 2 }, kind: 'drawer' as const };
    const withIsland = { ...config, pages: [...config.pages, island] };
    expect(reachablePages(config).size).toBe(config.pages.length);
    expect(reachablePages(withIsland).has('island')).toBe(false);
  });
});
