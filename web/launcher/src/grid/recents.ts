/** The recent apps as the slots of a folder box (README R31). */
import { recentApps } from '../grid';
import type { AppEntry, Recents } from '../protocol';
import type { Slot } from './FolderTile';

/** The explanation without usage access. One text, so the tile, the open recent apps and the settings say the same. */
export const USAGE_ACCESS_TEXT =
  'Recent apps need usage access. Android then tells Florb which apps you opened and when. Florb keeps that on the phone: it never goes to the sync server or to websites.';

/** The most recent apps that a tile or the open recent apps show: the phone sends at most 20. */
const RECENTS_SHOWN = 20;

/** The recent apps as slots: an app tile each, its package name as the id. */
export function recentSlots(recents: Recents, apps: ReadonlyMap<string, AppEntry>): Slot[] {
  return recentApps(recents, apps, RECENTS_SHOWN).map(app => ({ id: app.packageName, tile: { kind: 'app', packageName: app.packageName } }));
}
