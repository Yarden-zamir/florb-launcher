/**
 * Which icon file an app icon shows (ui/Icon.tsx). Plain TypeScript without DOM types: the tests use it.
 *
 * The phone rewrites icon files while the pages can read them (react-native-launcher-kit writes the apps' own icons
 * in place), so one failed read can be a file in the middle of a write. Each address gets a second read with a retry
 * tag, which the browser does not have in its cache; the phone ignores the query.
 */

/** The address with the retry tag. */
export function withRetry(address: string): string {
  return `${address}${address.includes('?') ? '&' : '?'}retry=1`;
}

/**
 * The image to show now: the addresses in order (the pack icon, then the app's own icon), each one at most twice, without
 * '' and without the failed reads. Null when none is left: the page shows a letter.
 */
export function iconSource(addresses: ReadonlyArray<string>, failed: ReadonlyArray<string>): string | null {
  for (const address of addresses) {
    if (address === '') {
      continue;
    }
    for (const attempt of [address, withRetry(address)]) {
      if (!failed.includes(attempt)) {
        return attempt;
      }
    }
  }
  return null;
}
