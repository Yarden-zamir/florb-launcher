/**
 * The launcher bridge: the messages between Florb (LauncherBridge.kt) and a pane that acts as a launcher.
 * A pane is a web page in one cell of the page map. The bundled grid and app list panes use the bridge, and so does any
 * pane with `launcher: true`. The Kotlin side checks
 * every message again; `__tests__/protocol.test.ts` and `LauncherBridgeTest.kt` check the same examples.
 *
 * Transport: `WebViewCompat.addWebMessageListener` injects `window.florb` only into the page's own origin, in the
 * main frame. The page sends JSON text with `florb.postMessage`; Florb answers and sends events to `florb.onmessage`.
 * The first state comes before any page script runs, in `window.__florbInit` (a document-start script).
 */

/** Any JSON value. Stored data of a launcher pane is JSON. */
export type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json };

/** The origin of the bundled launcher panes (WebViewAssetLoader). */
export const LAUNCHER_ORIGIN = 'https://appassets.androidplatform.net';
export const GRID_URL = `${LAUNCHER_ORIGIN}/launcher/grid.html`;
export const DRAWER_URL = `${LAUNCHER_ORIGIN}/launcher/drawer.html`;
export const SEARCH_URL = `${LAUNCHER_ORIGIN}/launcher/search.html`;

export const PROTOCOL_VERSION = 1;

export const DATA_LIMITS = {
  /** Characters of one key. */
  key: 100,
  /** Keys per origin. */
  keys: 200,
  /**
   * Characters of all data of one origin as JSON. The launcher refuses a write above `write`. The configuration
   * accepts up to `stored`, so a different JSON writer on the Kotlin side never makes a stored layout invalid.
   */
  write: 200_000,
  stored: 240_000,
} as const;

/**
 * CSS pixels. `bottom` is the navigation bar. `dots` is the height above it that the page dots cover: the launcher
 * draws them over every pane (0 without dots), so a pane that keeps clear of `bottom + dots` never sits under them.
 * `ime` is the keyboard height above `bottom`, 0 when it is closed.
 */
export type Insets = {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly ime: number;
  readonly dots: number;
};

/** An installed app. `icon` comes from the active icon pack (or the app's own icon); `ownIcon` shows when it fails. */
export type AppEntry = {
  readonly packageName: string;
  /** The custom name from the launcher settings, else the app's name. */
  readonly label: string;
  /** An icon address on the launcher origin, or '' when the app has no icon file. */
  readonly icon: string;
  readonly ownIcon: string;
  /** Hidden from the app list (launcher settings). */
  readonly hidden: boolean;
  /** An icon that changes with the date or the time (README R36). When it is there, it shows instead of `icon`. */
  readonly live?: LiveIcon;
};

/**
 * A hand of an Android icon pack's dynamic clock: its image, drawn upright, turns around the centre. The angle follows
 * Launcher3's `ClockDrawableWrapper`: a level from 0 to 10000 maps to `from` to `to` degrees.
 */
export type ClockHand = { readonly image: string; readonly from: number; readonly to: number };

/** README R36. Addresses are on the launcher origin, like `AppEntry.icon`. */
export type LiveIcon =
  /** A Florb pack's SVG template with `{day}`, `{weekday}`, `{month}`, `{hour}`, `{minute}`, `{hourAngle}`, `{minuteAngle}`. */
  | { readonly kind: 'svg'; readonly template: string }
  /** An Android pack's calendar icons: one for each day of the month, 1 to 31. */
  | { readonly kind: 'calendar'; readonly days: ReadonlyArray<string> }
  /** An Android pack's dynamic clock: the face without hands, and the hands. `defaultHour` and `defaultMinute`: what the face shows at level 0. */
  | {
      readonly kind: 'clock';
      readonly face: string;
      readonly hour: ClockHand | null;
      readonly minute: ClockHand | null;
      readonly defaultHour: number;
      readonly defaultMinute: number;
    };

export const PANE_KINDS = ['grid', 'drawer', 'search', 'site', 'widget', 'appWidgets'] as const;
/** `grid`, `drawer` and `search`: the bundled app grid, app list and search. `widget`: a widget pane. `appWidgets`: an Android widget pane. `site`: any other web page. */
export type PaneKind = (typeof PANE_KINDS)[number];

/** A pane on the page map. `sameOrigin` is true for panes that share this pane's stored data. */
export type MapPane = { readonly id: string; readonly x: number; readonly y: number; readonly sameOrigin: boolean; readonly kind: PaneKind };

/** Finger directions of a swipe. */
export type SwipeDirection = 'up' | 'down' | 'left' | 'right';

/**
 * The apps that the person used last, newest first: launchable apps only, without Florb. `access` is false until the
 * person allows usage access for Florb (Android Settings > Usage access); `apps` is then empty. Only launcher panes get it.
 */
export type Recents = { readonly access: boolean; readonly apps: ReadonlyArray<string> };

/** The most apps in `Recents.apps`. The same as `RecentApps.LIMIT`. */
export const RECENTS_LIMIT = 20;

/**
 * The notification dots: the count of each app (the sum of `Notification.number`, at least 1 per notification), by
 * package name. `access` is false until the person allows Notification access for Florb. The content of a notification
 * never comes in the state: a pane asks for one app's notifications (`notifications`) when it shows them.
 */
export type NotificationState = { readonly access: boolean; readonly counts: Readonly<Record<string, number>> };

/** One notification of an app, for the long-press menu. `key` names it in `openNotification` and `dismissNotification`. */
export type NotificationEntry = {
  readonly key: string;
  readonly title: string;
  readonly text: string;
  /** Milliseconds since 1970. */
  readonly time: number;
  /** False for a notification that the person cannot swipe away. */
  readonly clearable: boolean;
};

/**
 * Colours from the wallpaper, as `#rrggbb`: Material You's system colours on Android 12 and later, else the wallpaper's
 * main colours. `primary` and `secondary` are light tones for accents; `surface` is a dark tone for panels.
 */
export type Palette = { readonly primary: string; readonly secondary: string; readonly surface: string };

export type Theme = {
  /** Dark text reads better on this wallpaper. */
  readonly lightWallpaper: boolean;
  /** Null when the phone gives no wallpaper colours. */
  readonly palette: Palette | null;
};

/** An app shortcut of any app, for search. */
export type AppShortcut = { readonly packageName: string; readonly id: string; readonly label: string };

/** A contact for search: `key` is its lookup key, for `openContact`. */
export type Contact = { readonly key: string; readonly name: string };

/**
 * One result of a search provider (a launcher pane, `searchProvider`). `id` goes back to the pane in `searchOpen`.
 * `icon`: an https image for the row. `url`: an https address that the person can add to Home as a link (README R47).
 */
export type ProviderItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly url?: string;
};

/** Characters of an https address in a message or a tile. The same as `BridgeMessages.ADDRESS_LIMIT`. */
export const ADDRESS_LIMIT = 2000;

/**
 * An https address with a host and no user name, without spaces or control characters, of at most `ADDRESS_LIMIT`
 * characters. The same rule as `BridgeMessages.isHttpsAddress`. No `URL`: React Native has no full `URL`.
 */
export function isHttpsAddress(value: unknown): value is string {
  const scheme = 'https://';
  if (typeof value !== 'string' || value.length > ADDRESS_LIMIT || !value.startsWith(scheme)) {
    return false;
  }
  const rest = value.slice(scheme.length);
  const end = [...rest].findIndex(char => char === '/' || char === '?' || char === '#');
  const host = end === -1 ? rest : [...rest].slice(0, end).join('');
  return host !== '' && !host.includes('@') && [...value].every(char => char > ' ' && char !== '\u007f');
}

/**
 * Images that only the bundled pages get (README R46), on the launcher origin: the phone reads them when the page
 * asks and never stores them. Other panes, and the layout editor, get nothing at these addresses.
 */
export function shortcutIconAddress(packageName: string, shortcutId: string): string {
  return `${LAUNCHER_ORIGIN}/private/shortcut/${encodeURIComponent(packageName)}/${encodeURIComponent(shortcutId)}`;
}

export function contactPhotoAddress(lookupKey: string): string {
  return `${LAUNCHER_ORIGIN}/private/contact/${encodeURIComponent(lookupKey)}`;
}

/** The limits of search messages. The same values as `BridgeMessages` in LauncherBridge.kt. */
export const SEARCH_MESSAGE_LIMITS = {
  query: 500,
  providerName: 40,
  items: 8,
  itemId: 200,
  itemTitle: 100,
  itemSubtitle: 200,
  contactKey: 1000,
} as const;

export type LauncherState = {
  readonly protocol: typeof PROTOCOL_VERSION;
  /** The id of this pane. */
  readonly paneId: string;
  readonly panes: ReadonlyArray<MapPane>;
  readonly apps: ReadonlyArray<AppEntry>;
  /** The stored data of this pane's origin, by key. */
  readonly data: Readonly<Record<string, Json>>;
  readonly insets: Insets;
  /** True while this pane is on screen. */
  readonly visible: boolean;
  readonly theme: Theme;
  readonly recents: Recents;
  readonly notifications: NotificationState;
  /** True when the person allowed Florb to read the contacts (Android's Contacts permission), for search. */
  readonly contactsAccess: boolean;
};

/** Haptic feedback kinds. */
export const HAPTICS = ['pick', 'drop', 'tick'] as const;
export type Haptic = (typeof HAPTICS)[number];

/** The icon's place on screen in CSS pixels, for the launch animation. */
export type Bounds = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** Page to launcher. A request with `id` gets a `reply` with the same id. */
export type Request =
  /** The first request of a page. The reply is the whole `LauncherState` again, in case it changed since load. */
  | { readonly type: 'hello' }
  | { readonly type: 'launch'; readonly packageName: string; readonly bounds?: Bounds }
  | { readonly type: 'shortcuts'; readonly packageName: string }
  | { readonly type: 'startShortcut'; readonly packageName: string; readonly shortcutId: string }
  | { readonly type: 'appInfo'; readonly packageName: string }
  | { readonly type: 'uninstall'; readonly packageName: string }
  | { readonly type: 'changeIcon'; readonly packageName: string }
  | { readonly type: 'setAppHidden'; readonly packageName: string; readonly hidden: boolean }
  | { readonly type: 'openSettings' }
  | { readonly type: 'pickWallpaper' }
  | { readonly type: 'openAccessibilitySettings' }
  /** Opens Android's usage access settings, where the person allows Florb to read the recent apps. */
  | { readonly type: 'openUsageAccess' }
  /** The app's notifications, newest first, at most 10: `NotificationEntry[]`. */
  | { readonly type: 'notifications'; readonly packageName: string }
  /** Opens a notification as the shade does. Fails when it is gone. */
  | { readonly type: 'openNotification'; readonly key: string }
  | { readonly type: 'dismissNotification'; readonly key: string }
  /** Opens Android's notification access settings, where the person allows Florb to read notifications. */
  | { readonly type: 'openNotificationAccess' }
  /** While true, the pager leaves every gesture to the page. */
  | { readonly type: 'holdPager'; readonly hold: boolean }
  /** While true, Back goes to the page as a `back` event: the page has a folder, menu or search open. */
  | { readonly type: 'backLayer'; readonly open: boolean }
  | { readonly type: 'haptic'; readonly kind: Haptic }
  | { readonly type: 'expandNotifications' }
  /** Shows the pane at this map position. Fails when no pane is there. */
  | { readonly type: 'showPane'; readonly x: number; readonly y: number }
  /** Answers true when the screen locked, false when the accessibility service is off. */
  | { readonly type: 'lockScreen' }
  /** `value` null removes the key. */
  | { readonly type: 'setData'; readonly key: string; readonly value: Json }
  /** Shows the keyboard for the field that has the focus. */
  | { readonly type: 'showKeyboard' }
  /** Opens the browser with a web search for `query`. The launcher makes the address. */
  | { readonly type: 'webSearch'; readonly query: string }
  // Search: only the bundled pages may send the next five, because their answers hold private data.
  /** The shortcuts of every app: `AppShortcut[]`. Empty unless Florb is the default Home app. */
  | { readonly type: 'allShortcuts' }
  /** Contacts whose name matches, at most 8: `Contact[]`. Fails without `contactsAccess`. */
  | { readonly type: 'searchContacts'; readonly query: string }
  | { readonly type: 'openContact'; readonly key: string }
  /** Asks the person for the Contacts permission (Android's dialog, or Florb's app settings after a refusal). */
  | { readonly type: 'requestContacts' }
  /** Sends `query` to every search provider. The reply is `{queryId}`; the answers come as `providerResults` events. */
  | { readonly type: 'askProviders'; readonly query: string }
  /** Shows the provider's pane and sends it `searchOpen`. */
  | { readonly type: 'openProviderItem'; readonly paneId: string; readonly itemId: string }
  /** Opens the address of the link tile `itemId` of this grid pane outside the launcher. The phone reads the address from the layout. */
  | { readonly type: 'openLinkTile'; readonly itemId: string }
  // Any launcher pane may send the next two.
  /**
   * This pane answers searches under `name` until it loads again. It gets every query as a `searchQuery` event.
   * `icon`: an https image for its rows that have no icon of their own.
   */
  | { readonly type: 'searchProvider'; readonly name: string; readonly icon?: string }
  /** The answer to a `searchQuery` event. Fails when the search is over. */
  | { readonly type: 'searchResults'; readonly queryId: number; readonly items: ReadonlyArray<ProviderItem> };

export type RequestType = Request['type'];
export type Envelope = Request & { readonly id?: number };

export type Shortcut = { readonly id: string; readonly label: string };

/** Launcher to page. */
export type LauncherEvent =
  | { readonly type: 'reply'; readonly id: number; readonly ok: true; readonly value: Json }
  | { readonly type: 'reply'; readonly id: number; readonly ok: false; readonly error: string }
  | { readonly type: 'apps'; readonly apps: ReadonlyArray<AppEntry> }
  | { readonly type: 'panes'; readonly panes: ReadonlyArray<MapPane> }
  /** Another pane or the sync server changed a key. `value` null: the key is gone. */
  | { readonly type: 'data'; readonly key: string; readonly value: Json }
  /** The Home button. `again`: the launcher was on screen on Home already. */
  | { readonly type: 'home'; readonly again: boolean }
  /** A swipe on this pane where the map has no pane in that direction. Pull to refresh stays with websites. */
  | { readonly type: 'swipe'; readonly direction: SwipeDirection }
  | { readonly type: 'back' }
  | { readonly type: 'visible'; readonly visible: boolean }
  | { readonly type: 'insets'; readonly insets: Insets }
  /** The wallpaper or its colours changed. */
  | { readonly type: 'theme'; readonly theme: Theme }
  /** The recent apps changed, for example after the person used an app or allowed usage access. */
  | { readonly type: 'recents'; readonly recents: Recents }
  /** A notification came or went, or the access changed. */
  | { readonly type: 'notifications'; readonly notifications: NotificationState }
  /** The Contacts permission changed. */
  | { readonly type: 'contacts'; readonly access: boolean }
  /** To a search provider: the person searches for `query`. Answer with `searchResults`. */
  | { readonly type: 'searchQuery'; readonly queryId: number; readonly query: string }
  /** To the page that asked (`askProviders`): one provider's answer. */
  | {
      readonly type: 'providerResults';
      readonly queryId: number;
      readonly paneId: string;
      readonly name: string;
      /** The provider's own icon (`searchProvider`), if it has one. */
      readonly icon?: string;
      readonly items: ReadonlyArray<ProviderItem>;
    }
  /** To a search provider: the person picked one of its items. The launcher shows the pane first. */
  | { readonly type: 'searchOpen'; readonly itemId: string };

/** The reply of a `notifications` request. Throws on a field of the wrong type. */
export function parseNotifications(value: unknown): NotificationEntry[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The notifications are not a list');
  }
  return value.map(item => {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof item.key !== 'string' ||
      typeof item.title !== 'string' ||
      typeof item.text !== 'string' ||
      typeof item.time !== 'number' ||
      typeof item.clearable !== 'boolean'
    ) {
      throw new TypeError('A notification has a field of the wrong type');
    }
    return { key: item.key, title: item.title, text: item.text, time: item.time, clearable: item.clearable };
  });
}

// --- Checks -----------------------------------------------------------------------------------------------------

const PACKAGE_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.';

/** The same rule as `LauncherBridge.isPackageName`. */
export function isPackageName(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 3 && value.length <= 255 && value.includes('.') && [...value].every(char => PACKAGE_CHARS.includes(char));
}

export function isDataKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= DATA_LIMITS.key;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The reply of `allShortcuts`. Throws on a field of the wrong type. */
export function parseAppShortcuts(value: unknown): AppShortcut[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The shortcuts are not a list');
  }
  return value.map(item => {
    if (!isObject(item) || !isPackageName(item.packageName) || typeof item.id !== 'string' || typeof item.label !== 'string') {
      throw new TypeError('A shortcut has a field of the wrong type');
    }
    return { packageName: item.packageName, id: item.id, label: item.label };
  });
}

/** The reply of `searchContacts`. Throws on a field of the wrong type. */
export function parseContacts(value: unknown): Contact[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The contacts are not a list');
  }
  return value.map(item => {
    if (!isObject(item) || typeof item.key !== 'string' || typeof item.name !== 'string') {
      throw new TypeError('A contact has a field of the wrong type');
    }
    return { key: item.key, name: item.name };
  });
}

/**
 * Provider items, with the rules of `BridgeMessages.providerItems`: at most 8, an id and a title of the right size, an
 * optional subtitle. Throws a `TypeError` with the first problem. A provider page can use it before it answers.
 */
export function parseProviderItems(value: unknown): ProviderItem[] {
  const limits = SEARCH_MESSAGE_LIMITS;
  if (!Array.isArray(value) || value.length > limits.items) {
    throw new TypeError(`items is not a list of at most ${limits.items}`);
  }
  return value.map((item, index) => {
    const text = (field: unknown, limit: number, name: string): string => {
      if (typeof field !== 'string' || field.length === 0 || field.length > limit) {
        throw new TypeError(`items[${index}].${name} is not text of 1 to ${limit} characters`);
      }
      return field;
    };
    if (!isObject(item)) {
      throw new TypeError(`items[${index}] is not an object`);
    }
    const id = text(item.id, limits.itemId, 'id');
    const title = text(item.title, limits.itemTitle, 'title');
    if (value.slice(0, index).some(other => isObject(other) && other.id === id)) {
      throw new TypeError(`items[${index}].id is not unique`);
    }
    const address = (field: unknown, name: string): string => {
      if (!isHttpsAddress(field)) {
        throw new TypeError(`items[${index}].${name} is not an https address of at most ${ADDRESS_LIMIT} characters`);
      }
      return field;
    };
    return {
      id,
      title,
      ...(item.subtitle === undefined ? {} : { subtitle: text(item.subtitle, limits.itemSubtitle, 'subtitle') }),
      ...(item.icon === undefined ? {} : { icon: address(item.icon, 'icon') }),
      ...(item.url === undefined ? {} : { url: address(item.url, 'url') }),
    };
  });
}

/** The reply of `askProviders`: the id that the answers carry. */
export function parseQueryId(value: unknown): number {
  if (!isObject(value) || typeof value.queryId !== 'number' || !Number.isInteger(value.queryId)) {
    throw new TypeError('The search has no queryId');
  }
  return value.queryId;
}
