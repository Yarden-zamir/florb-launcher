/**
 * The plan of the add sheet (README R61): the new pane's hosts from the live preview, the warnings before placing, the
 * free map cells, and the one `addSite` request for each place. SheetActivity.kt checks the request again.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import { COMMON_SIGN_IN_HOSTS, defaultAppHosts, hostMatches, httpsHost, newSitePane, siteDomain, type MapCell } from '../../../src/config';
import { GLOBAL_TRIGGERS, MINI_PANE_SIZES, type Action, type GlobalTrigger } from './actions';
import { addPortal, addTile } from './grid';
import { KEYS, newId, toJson, type GridItem, type LauncherData, type LinkTile } from './model';
import type { Json, MapPane, MiniSizeName, Request, SitePaneJson, SitePreview } from './protocol';

/** Sign-in pages of identity providers. A start page that goes there needs a sign-in in the pane. */
export const SIGN_IN_HOSTS: ReadonlyArray<string> = [...COMMON_SIGN_IN_HOSTS, 'accounts.google.com', '*.onelogin.com', 'id.atlassian.com', 'login.salesforce.com', '*.b2clogin.com'];

/** Google refuses embedded browsers (README, Known limits). */
const GOOGLE_SIGN_IN = 'accounts.google.com';

export type Warning =
  | { readonly kind: 'error'; readonly text: string }
  | { readonly kind: 'redirect'; readonly from: string; readonly to: string }
  | { readonly kind: 'signIn'; readonly host: string }
  | { readonly kind: 'google' };

export function warningText(warning: Warning): string {
  switch (warning.kind) {
    case 'error':
      return warning.text;
    case 'redirect':
      return `${warning.from} sends you to ${warning.to}. The pane starts there.`;
    case 'signIn':
      return `It needs a sign-in on ${warning.host}. Sign in inside the pane once.`;
    case 'google':
      return 'It asks for a Google sign-in. Google refuses sign-ins inside a pane, so this site may not work here.';
  }
}

const isSignIn = (host: string) => SIGN_IN_HOSTS.some(pattern => hostMatches(host, pattern));

/** What the sheet sets up for a site: the start address, the hosts, and the warnings to show before placing. */
export type SiteSetup = {
  readonly url: string;
  readonly appHosts: ReadonlyArray<string>;
  readonly signInHosts: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<Warning>;
};

/**
 * The setup from the typed address and the preview so far. App hosts: the whole domain of the start page and of the
 * final page after redirects. Sign-in hosts: the common ones, and each identity provider that the start page went to.
 * When the start page goes to another domain that is not a sign-in page, the pane starts on the final page.
 */
export function siteSetup(url: string, preview: SitePreview | null): SiteSetup {
  const start = httpsHost(url);
  if (start === null) {
    throw new TypeError(`${url} is not an https address`);
  }
  const hosts = preview?.url === url ? preview.hosts : [start];
  // The site's own pages are never its sign-in: github.com is a sign-in page of other sites, not of itself.
  const signIns = hosts.filter(host => isSignIn(host) && siteDomain(host) !== siteDomain(start));
  const final = preview?.url === url ? preview.finalUrl : null;
  const finalHost = final === null ? null : httpsHost(final);
  const moved = finalHost !== null && !isSignIn(finalHost) && siteDomain(finalHost) !== siteDomain(start);
  const warnings: Warning[] = [];
  if (preview?.url === url && preview.error !== null) {
    warnings.push({ kind: 'error', text: preview.error });
  }
  if (moved) {
    warnings.push({ kind: 'redirect', from: siteDomain(start), to: finalHost });
  }
  if (signIns.includes(GOOGLE_SIGN_IN)) {
    warnings.push({ kind: 'google' });
  } else if (signIns.length > 0) {
    warnings.push({ kind: 'signIn', host: signIns[signIns.length - 1] });
  }
  const appHosts = [...new Set([...defaultAppHosts(start), ...(moved ? defaultAppHosts(finalHost) : [])])];
  const signInHosts = [...new Set([...COMMON_SIGN_IN_HOSTS, ...signIns.filter(host => !COMMON_SIGN_IN_HOSTS.some(pattern => hostMatches(host, pattern)))])];
  return { url: moved && final !== null ? final : url, appHosts, signInHosts, warnings };
}

/** A name for the site: the manifest's name, else the page title, else the domain's first label. */
export function suggestedName(url: string, preview: SitePreview | null): string {
  const fromPage = preview?.url === url ? (preview.name ?? preview.title) : null;
  if (fromPage !== null && fromPage.trim() !== '') {
    return fromPage.trim().slice(0, NAME_LIMIT);
  }
  const host = httpsHost(url);
  return host === null ? 'Site' : newSitePane(url, null, 'x')?.label ?? host;
}

export const NAME_LIMIT = 40;

// --- Places -----------------------------------------------------------------------------------------------------

/** An empty cell next to a pane on the map: a new pane there can be reached by a swipe. */
export function freeCells(panes: ReadonlyArray<MapPane>): MapCell[] {
  const taken = new Set(panes.map(pane => `${pane.x},${pane.y}`));
  const cells = new Map<string, MapCell>();
  for (const pane of panes) {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
      const cell = { x: pane.x + dx, y: pane.y + dy };
      const key = `${cell.x},${cell.y}`;
      if (!taken.has(key)) {
        cells.set(key, cell);
      }
    }
  }
  return [...cells.values()];
}

/** The first suggestion: left of the leftmost pane in Home's row, as Settings did before. */
export function defaultCell(panes: ReadonlyArray<MapPane>): MapCell {
  const row = panes.filter(pane => pane.y === 0).map(pane => pane.x);
  return { x: (row.length === 0 ? 0 : Math.min(...row)) - 1, y: 0 };
}

/** A trigger that opens an off-map pane as a mini pane: a global gesture, or a swipe on an app tile of a grid. */
export type MiniTrigger =
  | { readonly kind: 'global'; readonly trigger: GlobalTrigger }
  | { readonly kind: 'item'; readonly paneId: string; readonly itemId: string; readonly trigger: 'swipeUp' | 'swipeDown' };

export type Place =
  | { readonly kind: 'map'; readonly at: MapCell }
  | { readonly kind: 'offMap'; readonly size: MiniSizeName; readonly trigger: MiniTrigger | null }
  /** A link tile on a grid, or in a folder of it. `mini`: a tap opens the site as a mini pane, not in the browser. */
  | { readonly kind: 'tile'; readonly paneId: string; readonly folderId: string | null; readonly mini: MiniSizeName | null }
  /** The site as an off-map pane, shown in a portal tile on the grid `paneId` (README R68). */
  | { readonly kind: 'portal'; readonly paneId: string };

const MINI_DP: Readonly<Record<MiniSizeName, { readonly width: number; readonly height: number }>> = {
  small: MINI_PANE_SIZES[0],
  medium: MINI_PANE_SIZES[1],
  tall: MINI_PANE_SIZES[2],
  large: MINI_PANE_SIZES[3],
};

export function miniAction(paneId: string, size: MiniSizeName): Action {
  return { kind: 'miniPane', paneId, width: MINI_DP[size].width, height: MINI_DP[size].height };
}

/** The global triggers that do nothing now: the sheet offers these first. */
export function freeGlobalTriggers(data: LauncherData): GlobalTrigger[] {
  return GLOBAL_TRIGGERS.filter(trigger => data.gestures[trigger].kind === 'none');
}

export class PlaceError extends Error {}

/** The `addSite` request for a site in a place. Throws `PlaceError` when the place has no room. */
export function addRequest(site: { readonly setup: SiteSetup; readonly name: string; readonly icon: string | null }, place: Place, data: LauncherData, paneId = newId('site')): Extract<Request, { type: 'addSite' }> {
  const name = site.name.trim().slice(0, NAME_LIMIT);
  if (name === '') {
    throw new PlaceError('Give the site a name.');
  }
  const pane = (at: MapCell | null): SitePaneJson => ({
    id: paneId,
    at,
    label: name,
    url: site.setup.url,
    appHosts: site.setup.appHosts,
    signInHosts: site.setup.signInHosts,
    desktopMode: false,
    hiddenElements: [],
    launcher: false,
  });
  switch (place.kind) {
    case 'map':
      return { type: 'addSite', label: name, pane: pane(place.at), writes: {}, open: { kind: 'pane' } };
    case 'offMap': {
      const writes: Record<string, Json> = {};
      const action = miniAction(paneId, place.size);
      const trigger = place.trigger;
      if (trigger?.kind === 'global') {
        writes[KEYS.gestures] = toJson({ ...data.gestures, [trigger.trigger]: action });
      } else if (trigger?.kind === 'item') {
        const items = data.panes[trigger.paneId]?.items ?? [];
        if (!items.some(item => item.id === trigger.itemId)) {
          throw new PlaceError('That app is not on the grid any more.');
        }
        const next = items.map(item => (item.id === trigger.itemId ? { ...item, gestures: { ...item.gestures, [trigger.trigger]: action } } : item));
        writes[KEYS.pane(trigger.paneId)] = toJson({ ...data.panes[trigger.paneId], items: next });
      }
      return { type: 'addSite', label: name, pane: pane(null), writes, open: { kind: 'mini', size: place.size } };
    }
    case 'tile': {
      const tile: LinkTile = { kind: 'link', url: site.setup.url, label: name, ...(site.icon === null ? {} : { icon: site.icon }) };
      const gestures = place.mini === null ? undefined : { tap: miniAction(paneId, place.mini) };
      const items = data.panes[place.paneId]?.items ?? [];
      let next: GridItem[];
      if (place.folderId === null) {
        const added = addTile(items, tile, data.grid);
        if (added === null) {
          throw new PlaceError('That grid is full. Pick a folder, or another place.');
        }
        next = gestures === undefined ? added : added.map((item, index) => (index === added.length - 1 ? { ...item, gestures } : item));
      } else {
        if (gestures !== undefined) {
          // In a folder, a tile's gestures wait until it leaves the folder (README R50).
          throw new PlaceError('A tile in a folder opens in the browser. Put it on the grid to open it as a mini pane.');
        }
        const folder = items.find(item => item.id === place.folderId);
        if (folder?.tile.kind !== 'folder') {
          throw new PlaceError('That folder is gone.');
        }
        const entry = { id: newId('link'), tile };
        next = items.map(item => (item === folder && item.tile.kind === 'folder' ? { ...item, tile: { ...item.tile, tiles: [...item.tile.tiles, entry] } } : item));
      }
      return {
        type: 'addSite',
        label: name,
        pane: place.mini === null ? null : pane(null),
        writes: { [KEYS.pane(place.paneId)]: toJson({ ...data.panes[place.paneId], items: next }) },
        open: { kind: 'home' },
      };
    }
    case 'portal': {
      const items = addPortal(data.panes[place.paneId]?.items ?? [], { columns: data.grid.columns, rows: data.grid.rows }, paneId, { col: 0, row: 0 });
      if (items === null) {
        throw new PlaceError('That grid is full. Pick another place.');
      }
      return { type: 'addSite', label: name, pane: pane(null), writes: { [KEYS.pane(place.paneId)]: toJson({ ...data.panes[place.paneId], items }) }, open: { kind: 'home' } };
    }
  }
}
