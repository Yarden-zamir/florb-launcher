import { PlaceError, addRequest, freeCells, siteSetup } from '../web/launcher/src/addSite';
import { FLORB_ACTIONS, florbUri } from '../web/launcher/src/florbActions';
import { parseLauncherData } from '../web/launcher/src/model';
import type { MapPane, SitePreview } from '../web/launcher/src/protocol';

const preview = (url: string, change: Partial<SitePreview>): SitePreview => ({
  url,
  finalUrl: url,
  hosts: [],
  title: null,
  name: null,
  themeColor: null,
  icon: null,
  error: null,
  done: true,
  existing: [],
  ...change,
});

describe('the add sheet setup (README R61)', () => {
  it('loads the whole domain, and starts on the final page when the site sends you to another domain', () => {
    const url = 'https://shop.example.com/';
    const setup = siteSetup(url, preview(url, { hosts: ['shop.example.com', 'app.shopcloud.io'], finalUrl: 'https://app.shopcloud.io/home' }));
    expect(setup.url).toBe('https://app.shopcloud.io/home');
    expect(setup.appHosts).toEqual(expect.arrayContaining(['shop.example.com', '*.example.com', 'app.shopcloud.io', '*.shopcloud.io']));
    expect(setup.warnings).toEqual([{ kind: 'redirect', from: 'example.com', to: 'app.shopcloud.io' }]);
  });

  it('keeps the start page when it only goes to a sign-in page, and adds that sign-in host', () => {
    const url = 'https://wiki.example.com/';
    const setup = siteSetup(url, preview(url, { hosts: ['wiki.example.com', 'id.atlassian.com'], finalUrl: 'https://id.atlassian.com/login' }));
    expect(setup.url).toBe(url);
    expect(setup.signInHosts).toContain('id.atlassian.com');
    expect(setup.warnings).toEqual([{ kind: 'signIn', host: 'id.atlassian.com' }]);
    const github = siteSetup('https://github.com/', preview('https://github.com/', { hosts: ['github.com'] }));
    expect(github.warnings).toEqual([]);
    const google = siteSetup(url, preview(url, { hosts: ['wiki.example.com', 'accounts.google.com'], finalUrl: 'https://accounts.google.com/x' }));
    expect(google.warnings).toEqual([{ kind: 'google' }]);
  });

  it('ignores a preview of another address, and refuses an address that is not https', () => {
    const setup = siteSetup('https://a.example.com/', preview('https://b.example.org/', { error: 'The site answered 500', hosts: ['b.example.org'] }));
    expect(setup.warnings).toEqual([]);
    expect(() => siteSetup('http://a.example.com/', null)).toThrow(TypeError);
  });

  it('offers the empty cells next to a pane', () => {
    const panes: MapPane[] = [
      { id: 'home', label: 'Home', sameOrigin: true, kind: 'grid', x: 0, y: 0 },
      { id: 'a', label: 'A', sameOrigin: false, kind: 'site', x: 1, y: 0 },
    ];
    const cells = freeCells(panes).map(cell => `${cell.x},${cell.y}`);
    expect(cells.sort()).toEqual(['-1,0', '0,-1', '0,1', '1,-1', '1,1', '2,0']);
  });

  it('says so when the grid has no room for a tile', () => {
    const items = Array.from({ length: 16 }, (_, index) => ({ id: `a${index}`, col: index % 4, row: Math.floor(index / 4), w: 1, h: 1, tile: { kind: 'app', packageName: 'com.example.a' } }));
    const data = parseLauncherData({ grid: { columns: 4, rows: 4, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: false, lockLayout: false }, 'pane:home': { items } });
    const site = { setup: siteSetup('https://example.com/', null), name: 'Example', icon: null };
    expect(() => addRequest(site, { kind: 'tile', paneId: 'home', folderId: null, mini: null }, data)).toThrow(PlaceError);
    expect(() => addRequest({ ...site, name: '  ' }, { kind: 'map', at: { x: 1, y: 0 } }, data)).toThrow(PlaceError);
    expect(() => addRequest(site, { kind: 'portal', paneId: 'home' }, data)).toThrow(PlaceError);
  });

  it('adds the site off the map with a portal of it on the grid (README R68)', () => {
    const data = parseLauncherData({ grid: { columns: 5, rows: 7, iconSize: 54, showLabels: true, iconShape: 'rounded', dockEnabled: false, lockLayout: false } });
    const site = { setup: siteSetup('https://example.com/', null), name: 'Example', icon: null };
    const request = addRequest(site, { kind: 'portal', paneId: 'home' }, data, 'site-1');
    expect(request.pane).toEqual(expect.objectContaining({ id: 'site-1', at: null, launcher: false }));
    expect(request.open).toEqual({ kind: 'home' });
    const items = parseLauncherData({ 'pane:home': request.writes['pane:home'] ?? null }).panes.home?.items;
    expect(items).toEqual([expect.objectContaining({ col: 0, row: 0, w: 4, h: 2, tile: { kind: 'portal', paneId: 'site-1' } })]);
  });
});

describe('florb:// addresses (README R60)', () => {
  it('match the addresses that FlorbActions.kt reads (the same examples as FlorbActionsTest.kt)', () => {
    const kind = (name: string) => {
      const action = FLORB_ACTIONS.find(entry => entry.kind === name);
      if (action === undefined) {
        throw new Error(name);
      }
      return action;
    };
    expect(florbUri(kind('search'), { needs: 'none' })).toBe('florb://action/search');
    expect(florbUri(kind('add'), { needs: 'none' })).toBe('florb://add');
    expect(florbUri(kind('pane'), { needs: 'pane', paneId: 'site 1' })).toBe('florb://action/pane?pane=site%201');
    expect(florbUri(kind('miniPane'), { needs: 'miniPane', paneId: 'site-1 ü&=?', size: 'tall' })).toBe('florb://action/miniPane?pane=site-1%20%C3%BC%26%3D%3F&size=tall');
    expect(florbUri(kind('folder'), { needs: 'folder', paneId: 'home', itemId: 'folder:a b' })).toBe('florb://action/folder?pane=home&item=folder%3Aa%20b');
    expect(() => florbUri(kind('search'), { needs: 'pane', paneId: 'home' })).toThrow(TypeError);
  });
});
