/**
 * A website that shows as a launcher page to the left of Home, like a feed page.
 * `src/SitePageView.tsx` shows it.
 */
export type SitePage = {
  readonly id: string;
  readonly label: string;
  /** Start page. It must be https and on one of `appHosts`. */
  readonly url: string;
  /** Pages on these hosts load in the launcher page. */
  readonly appHosts: ReadonlyArray<string>;
  /** Sign-in pages that also load in the launcher page, with a visible address bar. */
  readonly signInHosts: ReadonlyArray<string>;
  /** Colour behind the status bar. The status bar icons are light, so use a dark colour. */
  readonly themeColor: string;
};

const GROCERIES: SitePage = {
  id: 'groceries',
  label: 'Groceries',
  // The live address still has the old spelling. The renamed app moves to groceries.yarden-zamir.com and sends
  // visits from the old address there. Change `url` to the new address when that address is live.
  url: 'https://grocries.yarden-zamir.com/',
  appHosts: ['grocries.yarden-zamir.com', 'groceries.yarden-zamir.com'],
  // Groceries signs in with GitHub (OAuth).
  signInHosts: ['github.com'],
  themeColor: '#6C5CE7',
};

/** Left to right. Home is to the right of the last page. */
export const SITE_PAGES: ReadonlyArray<SitePage> = [GROCERIES];

export type Destination = 'page' | 'sign-in' | 'outside';

/** Lower-case scheme with its colon, for example `https:`. Plain string parsing: React Native's `URL` is a loose polyfill. */
function schemeOf(url: string): string | null {
  const colon = url.indexOf(':');
  if (colon <= 0) {
    return null;
  }
  const scheme = url.slice(0, colon).toLowerCase();
  const valid = [...scheme].every(
    (char, index) =>
      (char >= 'a' && char <= 'z') ||
      (index > 0 && ((char >= '0' && char <= '9') || '+-.'.includes(char))),
  );
  return valid ? `${scheme}:` : null;
}

function httpsHost(url: string): string | null {
  if (schemeOf(url) !== 'https:' || url.slice(6, 8) !== '//') {
    return null;
  }
  let authority = url.slice(8);
  for (const end of ['/', '?', '#', '\\']) {
    const at = authority.indexOf(end);
    if (at !== -1) {
      authority = authority.slice(0, at);
    }
  }
  const host = authority.slice(authority.lastIndexOf('@') + 1).split(':')[0];
  return host === '' ? null : host.toLowerCase();
}

/** Where a top-level navigation of a site page goes. */
export function destination(page: SitePage, url: string): Destination {
  const host = httpsHost(url);
  if (host !== null && page.appHosts.includes(host)) {
    return 'page';
  }
  if (host !== null && page.signInHosts.includes(host)) {
    return 'sign-in';
  }
  return 'outside';
}

/** An address to open in another app, and the https page to open when no app takes it. */
export type OutsideLink = { readonly url: string; readonly fallback: string | null };

const BLOCKED_SCHEMES = new Set([
  // eslint-disable-next-line no-script-url -- a list of links to block, not a link to open
  'javascript:',
  'file:',
  'content:',
  'data:',
  'about:',
  'blob:',
]);

function decoded(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function httpsOnly(url: string | null): string | null {
  return url !== null && httpsHost(url) !== null ? url : null;
}

/**
 * Turns a link that leaves the site page into something `Linking.openURL` can open.
 * `intent://` links get Chrome's treatment: the address in their `scheme`, then `browser_fallback_url`.
 * Returns null for links that must not open at all.
 */
export function outsideLink(url: string): OutsideLink | null {
  const linkScheme = schemeOf(url);
  if (linkScheme === null || BLOCKED_SCHEMES.has(linkScheme)) {
    return null;
  }
  if (linkScheme !== 'intent:') {
    return { url, fallback: null };
  }
  // intent://<rest>#Intent;scheme=<scheme>;S.browser_fallback_url=<encoded>;end
  const marker = '#Intent;';
  const markerAt = url.indexOf(marker);
  if (markerAt === -1) {
    return null;
  }
  if (!url.toLowerCase().startsWith('intent://')) {
    return null;
  }
  const rest = url.slice('intent://'.length, markerAt);
  const fields = new Map<string, string>();
  for (const part of url.slice(markerAt + marker.length).split(';')) {
    const equals = part.indexOf('=');
    if (equals > 0) {
      fields.set(part.slice(0, equals), part.slice(equals + 1));
    }
  }
  const fallback = httpsOnly(decoded(fields.get('S.browser_fallback_url')));
  const scheme = fields.get('scheme');
  if (
    scheme === undefined ||
    scheme === 'intent' ||
    BLOCKED_SCHEMES.has(`${scheme}:`)
  ) {
    return fallback === null ? null : { url: fallback, fallback: null };
  }
  return { url: `${scheme}://${rest}`, fallback };
}
