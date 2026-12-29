/** What the menu of a folder has on a grid and on a canvas: one menu for a folder and a dynamic folder (README R85). */
import { firstApp, withCover } from '../folderStyle';
import type { AnyFolderTile } from '../model';
import type { AppRule } from '../rules/rule';
import { missingAccess, type RuleFacts, type RuleNeeds } from '../rules/match';
import { call } from '../store';
import type { MenuEntry } from '../ui/Menu';
import { NOTIFICATION_ACCESS_TEXT, USAGE_ACCESS_TEXT } from './dynamic';
import type { Slot } from './FolderTile';

const allowUsage = () => call({ type: 'openUsageAccess' });
const allowNotifications = () => call({ type: 'openNotificationAccess' });

/** Opens the Android setting that the rule needs and does not have. False when it has all that it needs. */
export function askAccess(rule: AppRule, facts: RuleFacts): boolean {
  const missing = missingAccess(rule, facts);
  if (missing.usage) {
    allowUsage();
  } else if (missing.notifications) {
    allowNotifications();
  }
  return missing.usage || missing.notifications;
}

/** The note of an open dynamic folder without apps: the access that it misses, else that no app matches. */
export function openNote(missing: RuleNeeds): { readonly text: string; readonly action?: { readonly label: string; readonly run: () => void } } {
  if (missing.usage) {
    return { text: USAGE_ACCESS_TEXT, action: { label: 'Allow usage access', run: allowUsage } };
  }
  if (missing.notifications) {
    return { text: NOTIFICATION_ACCESS_TEXT, action: { label: 'Allow notification access', run: allowNotifications } };
  }
  return { text: 'No app matches the rules now.' };
}

export function folderEntries({
  tile,
  slots,
  facts,
  locked,
  own,
  onOpen,
  onRules,
  onStyle,
  change,
}: {
  tile: AnyFolderTile;
  /** The tiles that it shows now. */
  slots: ReadonlyArray<Slot>;
  facts: RuleFacts;
  locked: boolean;
  /** Entries of the page, after Open and Edit rules…. */
  own: ReadonlyArray<MenuEntry>;
  onOpen: () => void;
  onRules: () => void;
  onStyle: () => void;
  change: (change: (folder: AnyFolderTile) => AnyFolderTile) => void;
}): MenuEntry[] {
  const dynamic = tile.kind === 'dynamic';
  const missing = dynamic ? missingAccess(tile.rule, facts) : { usage: false, notifications: false };
  const entries: Array<MenuEntry | false> = [
    { label: 'Open', icon: 'open', run: onOpen },
    dynamic && !locked && { label: 'Edit rules…', icon: 'rules', run: onRules },
    ...own,
    missing.usage && { label: 'Usage access…', icon: 'recents', run: allowUsage },
    missing.notifications && { label: 'Notification access…', icon: 'info', run: allowNotifications },
    tile.cover === true
      ? { label: 'Show as a folder', icon: 'open', run: () => change(folder => withCover(folder, false)) }
      : (dynamic || firstApp(slots) !== null) && { label: 'Show as its first app', icon: 'cover', run: () => change(folder => withCover(folder, true)) },
    { label: 'Style…', icon: 'changeIcon', run: onStyle },
  ];
  return entries.filter(entry => entry !== false);
}
