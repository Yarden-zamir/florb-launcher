// Converts a version 2 layout of 1.8 to the shape of 1.9. `bin/florb-remote.mjs convert-1.9` runs it against the sync
// server. The app has no code for the old settings: it ignores them, so without this script their values are lost.
//
// - `grid.doubleTapToLock` (launcher data) and `settings.swipeDownNotifications` become the `gestures` key of the
//   launcher data (web/launcher/src/actions.ts).
// - `grid.pageIndicator` becomes `settings.pageDots.shown`: the launcher draws the dots over every pane now.

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

const NONE = { kind: 'none' };

/** The global gestures of 1.9 for the two old settings: the defaults of 1.9 (2.1 adds a swipe up to search). */
export function gesturesFor(doubleTapToLock, swipeDownNotifications) {
  return {
    tap: NONE,
    doubleTap: doubleTapToLock ? { kind: 'lock' } : NONE,
    swipeUp: NONE,
    swipeDown: swipeDownNotifications ? { kind: 'notifications' } : NONE,
    swipeLeft: NONE,
    swipeRight: NONE,
    home: NONE,
  };
}

/**
 * Returns the layout without the old settings and with `gestures`. A layout that has `gestures` already keeps them.
 * Throws for anything that is not a version 2 layout. Returns the same object when there is nothing to convert.
 */
export function convert19(config) {
  if (typeof config !== 'object' || config === null || config.version !== 2 || typeof config.settings !== 'object') {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN] ?? {};
  const grid = data.grid;
  const hasOld =
    'swipeDownNotifications' in config.settings || (grid !== undefined && ('doubleTapToLock' in grid || 'pageIndicator' in grid));
  if (!hasOld) {
    return config;
  }
  const settings = { ...config.settings };
  delete settings.swipeDownNotifications;
  const nextData = { ...data };
  if (grid !== undefined) {
    nextData.grid = { ...grid };
    delete nextData.grid.doubleTapToLock;
    delete nextData.grid.pageIndicator;
    if (settings.pageDots === undefined && typeof grid.pageIndicator === 'boolean') {
      settings.pageDots = { shown: grid.pageIndicator, holdMs: 400 };
    }
  }
  if (nextData.gestures === undefined) {
    nextData.gestures = gesturesFor(grid?.doubleTapToLock === true, config.settings.swipeDownNotifications !== false);
  }
  return { ...config, settings, appData: { ...config.appData, [LAUNCHER_ORIGIN]: nextData } };
}
