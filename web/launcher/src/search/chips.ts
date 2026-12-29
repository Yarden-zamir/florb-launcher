/** The chips under a search row (README R65). */
import { DETAIL_ACTIONS, type AppEntry, type AppShortcut, type Contact, type ContactAction, type ContactDetail, type ContactDetailKind, type QuickAction } from '../protocol';
import { formatContactDate } from './format';
import { detailResult, type ContactName, type SearchResult, type ShortcutOfApp } from './results';
import { isHidden, mayHandle, type HandlerKind, type SearchSettings } from './settings';
import { shortcutKey } from './shortcuts';

/**
 * A chip under a row (README R65): another action on the same thing, with a short label that tells it apart from the
 * other chips of the row. It opens `result`. `handler`: the kind of action that its app does (README R64).
 */
export type Chip = {
  readonly key: string;
  readonly label: string;
  readonly glyph?: string;
  readonly packageName?: string;
  readonly handler: HandlerKind | null;
  readonly result: SearchResult;
};

/** Glyphs of the actions, for chips and detail rows. */
export const ACTION_GLYPHS = { call: '✆', message: '✉︎', email: '@', navigate: '➤', maps: '⌖', browse: '↗', waze: 'W', whatsapp: 'W' } as const;

/** Signs of the detail kinds, for chips and contact tiles with a detail (README R55). */
export const DETAIL_GLYPHS: { readonly [K in ContactDetailKind]: string } = {
  phone: ACTION_GLYPHS.call,
  email: ACTION_GLYPHS.email,
  address: ACTION_GLYPHS.navigate,
  website: ACTION_GLYPHS.browse,
  event: '★',
  note: '✎',
  app: ACTION_GLYPHS.message,
};

/** The sign of an action on a detail: Message and Waze have their own. */
export function detailGlyph(kind: ContactDetailKind, action: ContactAction): string {
  return action === 'message' ? ACTION_GLYPHS.message : action === 'waze' ? ACTION_GLYPHS.waze : DETAIL_GLYPHS[kind];
}

/** The kind of action of a detail's action, for the handler settings; null for one that opens the contact card. */
export function handlerOf(kind: ContactDetailKind, action: ContactAction): HandlerKind | null {
  switch (kind) {
    case 'phone':
      return action === 'call' ? 'call' : 'message';
    case 'email':
      return 'email';
    case 'address':
      return 'navigate';
    case 'website':
      return 'link';
    case 'app':
      return 'message';
    case 'event':
    case 'note':
      return null;
  }
}

/** What a chip needs besides its row. */
export type ChipContext = {
  readonly settings: SearchSettings;
  readonly installed: ReadonlySet<string>;
  readonly apps: ReadonlyMap<string, AppEntry>;
  /** The shortcuts of an app that are no person shortcuts, by rank. */
  readonly shortcutsOf: (packageName: string) => ReadonlyArray<AppShortcut>;
};

/** The chips of an app row: its shortcuts, at most this many. */
export const APP_CHIPS = 4;

function lastDigits(text: string): string {
  const digits = [...text].filter(char => char >= '0' && char <= '9').join('');
  return digits.length <= 4 ? digits : `…${digits.slice(-4)}`;
}

function short(text: string, length = 24): string {
  return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}

/** The chips of one contact: one per detail, with the apps of a number after it. */
function contactChips(contact: Contact, shortcuts: ReadonlyArray<ShortcutOfApp>, context: ChipContext): Chip[] {
  const { settings, apps } = context;
  const name: ContactName = { key: contact.key, name: contact.name };
  // `same`: chips of one kind and label (two Mobile numbers, WhatsApp on two numbers); `tell` tells them apart.
  const chips: Array<Chip & { readonly same: string; readonly tell: string }> = [];
  const add = (detail: ContactDetail, label: string, tell: string) => {
    const action = DETAIL_ACTIONS[detail.kind][0];
    const handler = handlerOf(detail.kind, action);
    if (detail.packageName !== undefined && (handler === null ? isHidden(settings, detail.packageName) : !mayHandle(settings, handler, detail.packageName))) {
      return;
    }
    const result = detailResult(name, detail, action);
    chips.push({
      key: result.key,
      label,
      same: `${detail.kind}/${detail.packageName ?? detail.label}`,
      tell,
      handler,
      result,
      ...(detail.packageName === undefined ? { glyph: detailGlyph(detail.kind, action) } : { packageName: detail.packageName }),
    });
  };
  const appName = (detail: ContactDetail) => (detail.packageName === undefined ? undefined : apps.get(detail.packageName)?.label) ?? detail.value;
  for (const detail of contact.details) {
    if (detail.kind === 'app') {
      if (settings.contactApps) {
        add(detail, appName(detail), detail.value);
      }
      continue;
    }
    if (!settings.contactDetails.has(detail.kind)) {
      continue;
    }
    const base = [detail.label, ...(detail.primary ? ['Default'] : [])].join(' · ');
    switch (detail.kind) {
      case 'phone':
        add(detail, base, lastDigits(detail.value));
        if (settings.contactApps) {
          for (const app of detail.apps) {
            add(app, appName(app), lastDigits(detail.value));
          }
        }
        break;
      case 'event':
        add(detail, `${detail.label} · ${formatContactDate(detail.value)}`, detail.value);
        break;
      case 'note':
        add(detail, short(detail.value), detail.value);
        break;
      case 'website':
        add(detail, short(detail.value.replace('https://', '').replace('http://', '')), detail.value);
        break;
      case 'address': {
        add(detail, base, short(detail.value));
        if (context.installed.has(WAZE) && mayHandle(settings, 'navigate', WAZE)) {
          const result = detailResult(name, detail, 'waze');
          chips.push({ key: result.key, label: 'Waze', same: `waze/${WAZE}`, tell: short(detail.value), handler: 'navigate', packageName: WAZE, result });
        }
        break;
      }
      default:
        add(detail, base, short(detail.value));
    }
  }
  for (const { shortcut, app } of shortcuts) {
    const result: SearchResult = { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app };
    chips.push({ key: result.key, label: app.label, same: `shortcut/${app.packageName}`, tell: '', handler: 'message', packageName: app.packageName, result });
  }
  // Chips of the same kind and label act on different numbers or addresses: the label says which.
  const counts = new Map<string, number>();
  for (const chip of chips) {
    counts.set(chip.same, (counts.get(chip.same) ?? 0) + 1);
  }
  return chips.map(({ same, tell, ...chip }) => ((counts.get(same) ?? 0) > 1 && tell !== '' ? { ...chip, label: `${chip.label} ${tell}` } : chip));
}

/**
 * The chips of a row: the details of a contact and the person's apps; the apps of a person; Message and WhatsApp for a
 * typed number; Navigate and Waze for a place; Navigate for an event's place; the shortcuts of an app. Waze and WhatsApp
 * show only when they are installed, and no chip shows an app that the search settings hide or block for its action.
 */
export function chipsOf(result: SearchResult, context: ChipContext): ReadonlyArray<Chip> {
  const { settings, installed } = context;
  const quick = (action: QuickAction, value: string): SearchResult => ({ kind: 'quick', key: `quick:${action}:${value}`, action, value });
  const chip = (label: string, target: SearchResult, handler: HandlerKind | null, look: { glyph: string } | { packageName: string }): Chip => ({
    key: target.key,
    label,
    handler,
    result: target,
    ...look,
  });
  const appAllowed = (handler: HandlerKind, packageName: string) => installed.has(packageName) && mayHandle(settings, handler, packageName);
  switch (result.kind) {
    case 'contact':
      return contactChips(result.contact, result.shortcuts, context);
    case 'people':
      return result.shortcuts.map(({ shortcut, app }) =>
        chip(app.label, { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app }, 'message', { packageName: app.packageName }),
      );
    case 'quick':
      if (result.action === 'call') {
        return [
          chip('Message', quick('message', result.value), 'message', { glyph: ACTION_GLYPHS.message }),
          ...(result.value.startsWith('+') && appAllowed('message', WHATSAPP) ? [chip('WhatsApp', quick('whatsapp', result.value), 'message', { packageName: WHATSAPP })] : []),
        ];
      }
      if (result.action === 'maps' || result.action === 'navigate') {
        return [
          ...(result.action === 'maps' ? [chip('Navigate', quick('navigate', result.value), 'navigate', { glyph: ACTION_GLYPHS.navigate })] : []),
          ...(appAllowed('navigate', WAZE) ? [chip('Waze', quick('waze', result.value), 'navigate', { packageName: WAZE })] : []),
        ];
      }
      return [];
    case 'event':
      return result.event.location === undefined ? [] : [chip('Navigate', quick('navigate', result.event.location.slice(0, 500)), 'navigate', { glyph: ACTION_GLYPHS.navigate })];
    case 'app':
      return context
        .shortcutsOf(result.app.packageName)
        .slice(0, APP_CHIPS)
        .map(shortcut => chip(shortcut.label, { kind: 'shortcut', key: `shortcut:${shortcutKey(shortcut)}`, shortcut, app: result.app }, null, { glyph: '›' }));
    default:
      return [];
  }
}

export const WAZE = 'com.waze';
export const WHATSAPP = 'com.whatsapp';
