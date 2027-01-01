/** Add to Home of a search result (README R47, R55). */
import { TILE_LIMITS, type IconTile } from '../model';
import { isHttpsAddress, type AppEntry, type ContactDetail } from '../protocol';
import type { SearchResult } from './results';
import { DEFAULT_SEARCH_SETTINGS, webSearchAddress, type Engine } from './settings';

/** A tile name within `TILE_LIMITS.label`. */
function tileLabel(text: string): string {
  return text.length <= TILE_LIMITS.label ? text : `${text.slice(0, TILE_LIMITS.label - 1)}…`;
}

/** The name of a detail for people: its type label, or for an app row the app's name. */
export function detailLabel(detail: ContactDetail, apps: ReadonlyMap<string, AppEntry>): string {
  if (detail.kind === 'app') {
    return (detail.packageName === undefined ? undefined : apps.get(detail.packageName)?.label) ?? 'App';
  }
  return detail.label;
}

/**
 * The Home tile of a result (README R47, R55), or null when the result has none: a sum, a unit, an event, a settings
 * page, an app action, a typed number, email or place, a provider item without an address, or a field that does not
 * fit the tile limits (`TILE_LIMITS`), so a tile never breaks the stored grid. A contact detail gives a contact tile
 * with the detail's kind, label and place, never its number or address (README R55).
 */
/** The tile of Add to Home. A web search becomes a link to the search of `engine`. */
export function tileOf(result: SearchResult, apps: ReadonlyMap<string, AppEntry> = new Map(), engine: Engine = DEFAULT_SEARCH_SETTINGS.engine): IconTile | null {
  switch (result.kind) {
    case 'calc':
    case 'convert':
    case 'event':
    case 'setting':
    case 'appAction':
    case 'people':
      return null;
    case 'app':
      return result.app.private === true ? null : { kind: 'app', packageName: result.app.packageName };
    case 'shortcut': {
      // A shortcut that stands for a contact gives a contact tile: it opens without the shortcut (README R63).
      const contactKey = result.shortcut.contactKey;
      if (contactKey !== undefined && contactKey.length <= TILE_LIMITS.lookupKey) {
        return { kind: 'contact', lookupKey: contactKey, label: tileLabel(result.shortcut.label) };
      }
      return result.shortcut.id.length > TILE_LIMITS.shortcutId
        ? null
        : { kind: 'shortcut', packageName: result.shortcut.packageName, shortcutId: result.shortcut.id, label: tileLabel(result.shortcut.label) };
    }
    case 'contact':
      return result.contact.key.length > TILE_LIMITS.lookupKey ? null : { kind: 'contact', lookupKey: result.contact.key, label: tileLabel(result.contact.name) };
    case 'detail': {
      const { contact, detail, action } = result;
      return contact.key.length > TILE_LIMITS.lookupKey
        ? null
        : {
            kind: 'contact',
            lookupKey: contact.key,
            label: tileLabel(`${contact.name} · ${detailLabel(detail, apps)}`),
            detail: { kind: detail.kind, label: detail.label, index: detail.index, action },
          };
    }
    case 'quick':
      return result.action === 'browse' ? { kind: 'link', url: result.value, label: tileLabel(result.value.slice('https://'.length)) } : null;
    case 'web': {
      const url = webSearchAddress(result.query, engine);
      return isHttpsAddress(url) ? { kind: 'link', url, label: tileLabel(result.query) } : null;
    }
    case 'provider':
      return result.item.url === undefined ? null : { kind: 'link', url: result.item.url, label: tileLabel(result.item.title) };
  }
}
