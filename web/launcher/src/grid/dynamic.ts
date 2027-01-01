/** The apps of dynamic folders on the phone (README R70): the facts from the launcher state, and the slots. */
import { packagesOn, tileApps } from '../grid';
import type { AnyFolderTile, LauncherData } from '../model';
import type { AppEntry, LauncherState } from '../protocol';
import { missingAccess, type RuleFacts } from '../rules/match';
import type { Slot } from './FolderTile';

/** The explanation without usage access. One text, so the tile, the open folder and the rule editor say the same. */
export const USAGE_ACCESS_TEXT =
  'This folder needs usage access. Android then tells Florb which apps you opened and when. Florb keeps that on the phone: it never goes to the sync server or to websites.';

export const NOTIFICATION_ACCESS_TEXT =
  'This folder needs notification access. Android then tells Florb which apps have notifications. Florb keeps that on the phone: it never goes to the sync server or to websites.';

/** Every package name on an app grid of this origin, in its folders and in the dock. */
export function homePackages(data: LauncherData): Set<string> {
  return new Set([...Object.values(data.panes).flatMap(pane => [...packagesOn(pane.items)]), ...data.dock.flatMap(entry => tileApps(entry.tile))]);
}

/** The facts of the rules on this phone now. */
export function phoneFacts(state: Pick<LauncherState, 'apps' | 'recents' | 'notifications'>, data: LauncherData): RuleFacts {
  return { apps: state.apps, recents: state.recents, notifications: state.notifications, onHome: homePackages(data), tags: data.tags, now: Date.now() };
}

/** The apps as folder slots: an app tile each, its package name as the id. */
export function slotsOf(apps: ReadonlyArray<AppEntry>): Slot[] {
  return apps.map(app => ({ id: app.packageName, tile: { kind: 'app', packageName: app.packageName } }));
}

/** Under the name of an open dynamic folder: why its apps have no manual order (README R85). */
export const DYNAMIC_ORDER_HINT = 'Its rule sorts these apps. Long-press one to pin it.';

/** The short note of a folder tile whose rule misses an Android access. */
export function accessNote(tile: AnyFolderTile, facts: RuleFacts): string | undefined {
  const missing = tile.kind === 'dynamic' ? missingAccess(tile.rule, facts) : null;
  return missing?.usage === true || missing?.notifications === true ? 'Allow' : undefined;
}
