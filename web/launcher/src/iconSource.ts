/**
 * Which icon file an app icon shows (ui/Icon.tsx). Plain TypeScript without DOM types: the tests use it.
 *
 * The phone rewrites icon files while the pages can read them (react-native-launcher-kit writes the apps' own icons
 * in place), so one failed read can be a file in the middle of a write. Each address gets a second read with a retry
 * tag, which the browser does not have in its cache; the phone ignores the query.
 */
import { DIAGNOSTIC_TEXT_LIMIT } from './protocol';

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

/**
 * What the icon self-check (ui/iconCheck.ts, README R62) does with one icon image:
 * - `fail`: the image decoded to nothing, or it waited for its file for `STUCK_MS` or more. The next file or the letter
 *   shows, as for a failed read.
 * - `unmark`: the image drew, but its load event never came, so it still has the tile of a slow load.
 * - null: nothing to repair.
 */
export type IconRepair = 'fail' | 'unmark';

/** A load that takes this long counts as failed: an icon file is a local read of a few KB. */
export const STUCK_MS = 5000;

export function iconRepair(image: { readonly complete: boolean; readonly naturalWidth: number; readonly pending: boolean }, waitedMs: number): IconRepair | null {
  if (image.complete) {
    if (image.naturalWidth === 0) {
      return 'fail';
    }
    return image.pending ? 'unmark' : null;
  }
  return waitedMs >= STUCK_MS ? 'fail' : null;
}

/** File names in one repair line, so a line stays short. */
const NAMES_SHOWN = 8;

/**
 * The diagnostic line of an icon check (README R69): the page, the count and the first file names, cut to
 * `DIAGNOSTIC_TEXT_LIMIT`, because the phone refuses a longer line.
 */
export function repairLine(page: string, repaired: ReadonlyArray<string>, total: number): string {
  const names = repaired.slice(0, NAMES_SHOWN).join(', ');
  const more = repaired.length > NAMES_SHOWN ? ` and ${repaired.length - NAMES_SHOWN} more` : '';
  return `${page}: repaired ${repaired.length} of ${total} icons: ${names}${more}`.slice(0, DIAGNOSTIC_TEXT_LIMIT);
}
