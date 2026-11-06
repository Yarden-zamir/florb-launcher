// Moves the two gesture settings of a version 2 layout (1.8) into the action system of 1.9
// (web/launcher/src/actions.ts): `grid.doubleTapToLock` in the launcher data and `settings.swipeDownNotifications`
// become the `gestures` key of the launcher data. `bin/florb-remote.mjs convert-gestures` runs it against the sync
// server. The app has no code for the old settings: it ignores them, so without this script a person who turned
// double-tap to lock on loses it, and one who turned the swipe down off gets it back.

import { LAUNCHER_ORIGIN } from './convert-v1.mjs';

const NONE = { kind: 'none' };

/** The global gestures of 1.9 for the two old settings. The same defaults as `DEFAULT_GLOBAL_GESTURES`. */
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
export function convertGestures(config) {
  if (typeof config !== 'object' || config === null || config.version !== 2 || typeof config.settings !== 'object') {
    throw new Error(`not a version 2 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const data = config.appData?.[LAUNCHER_ORIGIN] ?? {};
  const grid = data.grid;
  const hasOld = 'swipeDownNotifications' in config.settings || (grid !== undefined && 'doubleTapToLock' in grid);
  if (!hasOld) {
    return config;
  }
  const settings = { ...config.settings };
  delete settings.swipeDownNotifications;
  const nextData = { ...data };
  if (grid !== undefined) {
    nextData.grid = { ...grid };
    delete nextData.grid.doubleTapToLock;
  }
  if (nextData.gestures === undefined) {
    nextData.gestures = gesturesFor(grid?.doubleTapToLock === true, config.settings.swipeDownNotifications !== false);
  }
  return { ...config, settings, appData: { ...config.appData, [LAUNCHER_ORIGIN]: nextData } };
}
