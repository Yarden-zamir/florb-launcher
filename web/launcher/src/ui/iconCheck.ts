/**
 * The icon self-check (README R62, R69). A load or error event of an icon image can get lost, and an image can wait
 * for its file for ever, so the page checks the icon images that it shows: when it comes on screen, `RECHECK_MS` after
 * that, and every `INTERVAL_MS` while it shows. An image that did not draw takes the next file, then the letter
 * (`fail` dispatches the error event that ui/Icon.tsx handles). Each repair goes to Florb's diagnostic log.
 */
import { iconRepair, STUCK_MS } from '../iconSource';
import { call } from '../store';
import { isPageVisible, onPageVisible } from './liveVisibility';

const RECHECK_MS = STUCK_MS + 500;
const INTERVAL_MS = 60_000;
/** File names in one log line, so a line stays short. */
const NAMES_SHOWN = 8;

/** When the check first saw each image that had not loaded yet. */
const firstSeen = new WeakMap<HTMLImageElement, number>();

/** The file name of an icon address, without the query: it holds the package name, never private data. */
function fileName(source: string): string {
  const path = source.split('?')[0] ?? '';
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Checks the icon images of the page now. Returns the number of repairs. */
export function checkIcons(now = Date.now()): number {
  const repaired: string[] = [];
  const images = document.querySelectorAll<HTMLImageElement>('img.icon, .live-icon img');
  for (const image of images) {
    if (!image.complete && !firstSeen.has(image)) {
      firstSeen.set(image, now);
    }
    const repair = iconRepair({ complete: image.complete, naturalWidth: image.naturalWidth, pending: image.classList.contains('pending') }, now - (firstSeen.get(image) ?? now));
    if (repair === 'fail') {
      repaired.push(`${fileName(image.src)} (${image.complete ? 'empty' : 'no load'})`);
      image.dispatchEvent(new Event('error'));
    } else if (repair === 'unmark') {
      repaired.push(`${fileName(image.src)} (no load event)`);
      image.classList.remove('pending');
    }
  }
  if (repaired.length > 0) {
    const names = repaired.slice(0, NAMES_SHOWN).join(', ');
    const more = repaired.length > NAMES_SHOWN ? ` and ${repaired.length - NAMES_SHOWN} more` : '';
    call({ type: 'diagnostic', text: `${location.pathname}: repaired ${repaired.length} of ${images.length} icons: ${names}${more}` });
  }
  return repaired.length;
}

let started = false;

/** Starts the check once per page. */
export function startIconCheck(): void {
  if (started) {
    return;
  }
  started = true;
  let recheck = 0;
  const onShow = () => {
    clearTimeout(recheck);
    if (isPageVisible()) {
      checkIcons();
      recheck = window.setTimeout(checkIcons, RECHECK_MS);
    }
  };
  onPageVisible(onShow);
  onShow();
  window.setInterval(() => {
    if (isPageVisible()) {
      checkIcons();
    }
  }, INTERVAL_MS);
}
