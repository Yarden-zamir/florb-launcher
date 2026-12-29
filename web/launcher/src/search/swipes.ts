/** The swipe actions of search rows (README R66); ui/rowSwipe.ts moves the row. */
import type { IconTile } from '../model';
import { DETAIL_ACTIONS, type AppEntry, type Contact, type ContactAction, type ContactDetail, type ContactDetailKind, type QuickAction } from '../protocol';
import { detailResult, type ContactName, type SearchResult } from './results';
import type { Engine, SwipeAction, SwipeType } from './settings';
import { tileOf } from './tile';

/** The type of a row for its swipe actions (README R66), or null for a row without them. */
export function swipeTypeOf(result: SearchResult): SwipeType | null {
  switch (result.kind) {
    case 'contact':
    case 'detail':
      return 'contact';
    case 'app':
      return 'app';
    case 'shortcut':
      return 'shortcut';
    case 'event':
      return 'event';
    case 'quick':
      return result.action === 'call' ? 'number' : result.action === 'email' ? 'email' : result.action === 'browse' ? 'web' : null;
    case 'web':
      return 'web';
    case 'provider':
      return 'provider';
    default:
      return null;
  }
}

/** What a swipe does: open a result, or one of the row's own actions. */
export type SwipeRun =
  | { readonly kind: 'open'; readonly result: SearchResult }
  | { readonly kind: 'addToHome'; readonly tile: IconTile }
  | { readonly kind: 'appInfo' | 'uninstall'; readonly packageName: string }
  | { readonly kind: 'copy'; readonly text: string };

/** The first detail of a kind, the default one first. */
function firstDetail(contact: Contact, kind: ContactDetailKind): ContactDetail | undefined {
  const all = contact.details.filter(detail => detail.kind === kind);
  return all.find(detail => detail.primary) ?? all[0];
}

/**
 * What `action` does on `result`, or null when the row cannot do it (a contact without a number for Call, an event
 * without a place for Navigate). A contact's Call, Message, Email and Navigate act on its default detail of that kind.
 */
export function swipeRun(result: SearchResult, action: SwipeAction, apps: ReadonlyMap<string, AppEntry>, engine: Engine): SwipeRun | null {
  const open = (target: SearchResult): SwipeRun => ({ kind: 'open', result: target });
  const home = (): SwipeRun | null => {
    const tile = tileOf(result, apps, engine);
    return tile === null ? null : { kind: 'addToHome', tile };
  };
  const quick = (quickAction: QuickAction, value: string): SearchResult => ({ kind: 'quick', key: `quick:${quickAction}:${value}`, action: quickAction, value });
  switch (result.kind) {
    case 'contact': {
      const name: ContactName = { key: result.contact.key, name: result.contact.name };
      const on = (kind: ContactDetailKind, detailAction: ContactAction): SwipeRun | null => {
        const detail = firstDetail(result.contact, kind);
        return detail === undefined ? null : open(detailResult(name, detail, detailAction));
      };
      switch (action) {
        case 'call':
          return on('phone', 'call');
        case 'message':
          return on('phone', 'message');
        case 'email':
          return on('email', 'email');
        case 'navigate':
          return on('address', 'navigate');
        case 'open':
          return open(result);
        case 'addToHome':
          return home();
        default:
          return null;
      }
    }
    case 'detail': {
      const wanted: ContactAction | null = action === 'call' || action === 'message' || action === 'email' || action === 'navigate' ? action : null;
      if (action === 'addToHome') {
        return home();
      }
      if (action === 'open') {
        return open(result);
      }
      return wanted !== null && DETAIL_ACTIONS[result.detail.kind].includes(wanted) ? open(detailResult(result.contact, result.detail, wanted)) : null;
    }
    case 'app':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : action === 'appInfo' || action === 'uninstall' ? { kind: action, packageName: result.app.packageName } : null;
    case 'shortcut':
    case 'provider':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : null;
    case 'event':
      return action === 'open' ? open(result) : action === 'navigate' && result.event.location !== undefined ? open(quick('navigate', result.event.location.slice(0, 500))) : null;
    case 'web':
      return action === 'open' ? open(result) : action === 'addToHome' ? home() : action === 'copy' ? { kind: 'copy', text: result.query } : null;
    case 'quick':
      switch (action) {
        case 'call':
          return result.action === 'call' ? open(result) : null;
        case 'message':
          return result.action === 'call' ? open(quick('message', result.value)) : null;
        case 'whatsapp':
          return result.action === 'call' && result.value.startsWith('+') ? open(quick('whatsapp', result.value)) : null;
        case 'email':
          return result.action === 'email' ? open(result) : null;
        case 'open':
          return result.action === 'browse' ? open(result) : null;
        case 'addToHome':
          return home();
        case 'copy':
          return { kind: 'copy', text: result.value };
        default:
          return null;
      }
    default:
      return null;
  }
}
