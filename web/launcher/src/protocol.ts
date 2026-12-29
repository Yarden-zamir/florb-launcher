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
export const CANVAS_URL = `${LAUNCHER_ORIGIN}/launcher/canvas.html`;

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
  /** Android's category of the app (`ApplicationInfo.category`). Missing: the app has none, or the page is the layout editor. */
  readonly category?: AppCategory;
  /** Milliseconds since 1970 of the first install and of the last update. Missing in the layout editor. */
  readonly installed?: number;
  readonly updated?: number;
  /** An app of the unlocked private space (README R90): only in `LauncherState.privateApps`. */
  readonly private?: true;
};

/**
 * Another profile of the person (README R90). `id` is the number in the keys of its apps (`com.app.<id>`). `other`: before
 * Android 15, which does not tell work and cloned apps apart. A paused private space is locked.
 */
export type Profile = { readonly id: number; readonly kind: 'work' | 'clone' | 'private' | 'other'; readonly paused: boolean };

/** Android's app categories (`ApplicationInfo.CATEGORY_*`). The same names as `LauncherAppList.CATEGORIES`. */
export const APP_CATEGORIES = ['game', 'audio', 'video', 'image', 'social', 'news', 'maps', 'productivity', 'accessibility'] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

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

export const PANE_KINDS = ['grid', 'drawer', 'search', 'canvas', 'site', 'widget', 'appWidgets'] as const;
/** `grid`, `drawer`, `search` and `canvas`: the bundled app grid, app list, search and canvas (README R75). `widget`: a widget pane. `appWidgets`: an Android widget pane. `site`: any other web page. */
export type PaneKind = (typeof PANE_KINDS)[number];

/** The name of each kind of pane, for lists of panes. */
export const PANE_KIND_NAMES: Readonly<Record<PaneKind, string>> = {
  grid: 'App grid',
  drawer: 'App list',
  search: 'Search',
  canvas: 'Canvas',
  site: 'Website',
  widget: 'Widget',
  appWidgets: 'Android widgets',
};

/** A pane of the layout. `sameOrigin` is true for panes that share this pane's stored data. */
export type PaneRef = { readonly id: string; readonly label: string; readonly sameOrigin: boolean; readonly kind: PaneKind };

/** A pane on the page map. */
export type MapPane = PaneRef & { readonly x: number; readonly y: number };

/**
 * The size of a mini pane (README R57) in dp, on each axis. The phone makes a mini pane smaller when the screen has no
 * room. The same values as `BridgeMessages.MINI_PANE_SIZE`.
 */
export const MINI_PANE_SIZE = { min: 120, max: 1200 } as const;

/** Finger directions of a swipe. */
export type SwipeDirection = 'up' | 'down' | 'left' | 'right';

/**
 * The apps that the person used last, newest first: launchable apps only, without Florb. `access` is false until the
 * person allows usage access for Florb (Android Settings > Usage access); `apps` is then empty. Only launcher panes get it.
 */
/**
 * The focus mode that the phone shows now (README R81). `mode` is the id of a mode of the launcher data key `focus`, or
 * null for none. `allowAppsUntil`: until this time (milliseconds since 1970) the apps that the mode hides show again;
 * null when they stay hidden. The phone keeps this state; it never goes to the sync server.
 */
export type FocusState = {
  readonly mode: string | null;
  readonly allowAppsUntil: number | null;
  /** True while a choice by hand holds; false while the rules pick the mode (README R82). */
  readonly byHand: boolean;
  /** The Android access that the rules of the modes need and do not have. The rules cannot see those conditions. */
  readonly missing: ReadonlyArray<FocusAccess>;
};

/**
 * `wifi`: precise location, which Android needs to show the Wi-Fi name. `bluetooth`: Android's Nearby devices access,
 * for the names of Bluetooth devices. (`location` of `SearchAccess` is coarse location, for the weather.)
 */
export const FOCUS_ACCESS = ['wifi', 'bluetooth'] as const;
export type FocusAccess = (typeof FOCUS_ACCESS)[number];

export type Recents = {
  readonly access: boolean;
  readonly apps: ReadonlyArray<string>;
  /** The use of each launchable app (not Florb) in the last 30 days, by package name. Empty without access. */
  readonly usage: Readonly<Record<string, AppUsage>>;
};

/** The foreground time windows of `AppUsage`. The same names as `RecentApps.WINDOWS`. */
export const USAGE_WINDOWS = ['day', 'week', 'month'] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];

/**
 * The use of one app: `last` is the last time that it was on screen (milliseconds since 1970), and each window the
 * milliseconds on screen in the last 1, 7 and 30 days. Android sums longer windows from weekly and monthly stats, so
 * `week` and `month` can count some time from before the window.
 */
export type AppUsage = { readonly last: number } & { readonly [W in UsageWindow]: number };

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

/**
 * An app shortcut of any app, for search. `person`: a conversation shortcut (Android's conversation category), so search
 * shows it with the person's other shortcuts (README R53).
 */
/** `contactKey`: the contact that the shortcut stands for, when the address book has it (README R63). */
export type AppShortcut = { readonly packageName: string; readonly id: string; readonly label: string; readonly person?: boolean; readonly contactKey?: string };

/**
 * The reply of `startShortcut` (README R63): what opened. Only the default Home app may start shortcuts; without that,
 * the phone opens the shortcut's contact or app, and `notHome` says that Florb is not the default Home app.
 */
export type ShortcutStart = { readonly opened: 'shortcut' | 'contact' | 'app'; readonly notHome: boolean };

export function parseShortcutStart(value: unknown): ShortcutStart {
  if (!isObject(value) || typeof value.notHome !== 'boolean') {
    throw new TypeError('The shortcut reply has a field of the wrong type');
  }
  return { opened: oneOf(value.opened, ['shortcut', 'contact', 'app'] as const, 'opened'), notHome: value.notHome };
}

export const CONTACT_DETAIL_KINDS = ['phone', 'email', 'address', 'website', 'event', 'note', 'app'] as const;
/** The kinds of contact details (README R53). `app`: a data row of an app (WhatsApp, Signal, Telegram…). */
export type ContactDetailKind = (typeof CONTACT_DETAIL_KINDS)[number];
export const CONTACT_ACTIONS = ['call', 'message', 'email', 'navigate', 'waze', 'browse', 'open'] as const;
export type ContactAction = (typeof CONTACT_ACTIONS)[number];

/** The actions of each kind, the first is the action of a tap on the row. The same rule as `ContactDetails.allowed`. */
export const DETAIL_ACTIONS: { readonly [K in ContactDetailKind]: ReadonlyArray<ContactAction> } = {
  phone: ['call', 'message'],
  email: ['email'],
  address: ['navigate', 'waze'],
  website: ['browse'],
  event: ['open'],
  note: ['open'],
  app: ['open'],
};

/**
 * A detail as the phone finds it again (`ContactDetails.Ref`): its kind, its label (a type label such as Mobile or
 * Home, or an app row's MIME type) and its place among the details of the same kind and label. It holds no number or
 * address, so it can go into the layout (README R55).
 */
export type DetailRef = { readonly kind: ContactDetailKind; readonly label: string; readonly index: number };

/**
 * A detail of a contact. `value`: the number, the address, the date (`1990-03-04` or `--03-04`) or an app row's text.
 * `primary`: the contact's default for its kind. `packageName`: the app of an app row. `apps`: for a phone, the app rows
 * for the same number.
 */
export type ContactDetail = DetailRef & {
  readonly value: string;
  readonly primary: boolean;
  readonly packageName?: string;
  readonly apps: ReadonlyArray<ContactDetail>;
};

/** A contact for search: `key` is its lookup key, for `openContact`. */
export type Contact = {
  readonly key: string;
  readonly name: string;
  readonly organization?: string;
  readonly nickname?: string;
  readonly details: ReadonlyArray<ContactDetail>;
};

/** A calendar event for search (README R54): its next instance, or its last one when it is over. Times in ms. */
export type CalendarEvent = {
  readonly id: number;
  readonly title: string;
  readonly begin: number;
  readonly end: number;
  readonly allDay: boolean;
  readonly location?: string;
  /** `#rrggbb`, the calendar's colour. */
  readonly color?: string;
};

/** The Android permissions of search and of the At a Glance tile (README R74), each true when the person allowed it. */
export type SearchAccess = { readonly contacts: boolean; readonly calendar: boolean; readonly location: boolean };
export type SearchPermission = keyof SearchAccess;

export const QUICK_ACTIONS = ['call', 'message', 'whatsapp', 'email', 'browse', 'maps', 'navigate', 'waze'] as const;
/** What a typed phone number, email address, https address or place does (`SearchRules.QuickAction`). */
export type QuickAction = (typeof QUICK_ACTIONS)[number];

export const SETTINGS_PAGES = [
  'wifi',
  'bluetooth',
  'battery',
  'display',
  'sound',
  'notifications',
  'apps',
  'defaultApps',
  'location',
  'security',
  'privacy',
  'storage',
  'date',
  'language',
  'accessibility',
  'network',
  'airplane',
  'nfc',
  'vpn',
  'cast',
  'nightLight',
  'developer',
  'about',
  'all',
] as const;
/** Android settings pages that search opens (`SearchRules.SettingsPage`). */
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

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

/** Characters of a `diagnostic` line. The same as `Diagnostics.TEXT_LIMIT`: the phone refuses a longer line. */
export const DIAGNOSTIC_TEXT_LIMIT = 300;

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
  detailLabel: 200,
  detailIndex: 99,
} as const;

export type LauncherState = {
  readonly protocol: typeof PROTOCOL_VERSION;
  /** The id of this pane. */
  readonly paneId: string;
  readonly panes: ReadonlyArray<MapPane>;
  /** The panes without a map cell (README R56): they show only as a mini pane. */
  readonly offMap: ReadonlyArray<PaneRef>;
  readonly apps: ReadonlyArray<AppEntry>;
  /** The stored data of this pane's origin, by key. */
  readonly data: Readonly<Record<string, Json>>;
  readonly insets: Insets;
  /** True while this pane is on screen. */
  readonly visible: boolean;
  readonly theme: Theme;
  readonly recents: Recents;
  readonly notifications: NotificationState;
  /** The Android permissions that search asks for (Contacts, Calendar). */
  readonly access: SearchAccess;
  /**
   * The status line of each pane that has one, by pane id (README R74): the `<meta name="florb-glance">` of its page,
   * plain text of at most `GLANCE_LINE_LIMIT` characters. Only launcher panes get it.
   */
  readonly glance: Readonly<Record<string, string>>;
  readonly focus: FocusState;
  /** Bundled pages only; missing in the layout editor. */
  readonly profiles?: ReadonlyArray<Profile>;
  /**
   * The apps of the private space, empty while it is locked. Only the app list and search show them (`useShownApps` of
   * data.ts). Nothing may store them: no tile, no list of apps, no recent result, no diagnostic line.
   */
  readonly privateApps?: ReadonlyArray<AppEntry>;
};

/** The longest status line of a pane. The same as `GlanceLines.TEXT_LIMIT`. */
export const GLANCE_LINE_LIMIT = 80;
/** The longest city of the At a Glance tile. The same as `Glance.CITY_LIMIT`. */
export const GLANCE_CITY_LIMIT = 100;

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
  /** Starts a shortcut, else what it stands for: `ShortcutStart` (README R63). Use `startShortcut` of data.ts. */
  | { readonly type: 'startShortcut'; readonly packageName: string; readonly shortcutId: string }
  | { readonly type: 'appInfo'; readonly packageName: string }
  | { readonly type: 'uninstall'; readonly packageName: string }
  | { readonly type: 'changeIcon'; readonly packageName: string }
  | { readonly type: 'setAppHidden'; readonly packageName: string; readonly hidden: boolean }
  /**
   * Shows the focus mode `mode` (an id of the launcher data key `focus`), or none for null, by hand (README R81). It
   * holds until the rules pick another mode, or for `minutes` (1 to 1440) when it is there. Fails for an unknown id.
   */
  | { readonly type: 'setFocus'; readonly mode: string | null; readonly minutes?: number }
  /** Ends the choice by hand: the rules pick the mode again (README R82). */
  | { readonly type: 'focusAuto' }
  /** The apps that the focus mode hides show for `FOCUS_ALLOW_MINUTES` minutes. */
  | { readonly type: 'allowHiddenApps' }
  /** Opens the app used last, like the Florb action `lastApp` (README R60). Without Usage access, that setting opens. */
  | { readonly type: 'openLastApp' }
  | { readonly type: 'openSettings' }
  /** Android's Home app setting, where the person makes Florb the default Home app. */
  | { readonly type: 'openHomeSettings' }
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
  /**
   * Shows the pane `paneId` in a floating card over the screen (README R57), `width` × `height` dp at most
   * (`MINI_PANE_SIZE`), next to `anchor` (CSS pixels of this pane) when it is there, else in the middle. Fails when the
   * pane is not in the layout, or is on screen.
   */
  | { readonly type: 'openMiniPane'; readonly paneId: string; readonly width: number; readonly height: number; readonly anchor?: Bounds }
  /**
   * Hands the drag of an app to Home (README R87): the phone shows Home and sends the finger there as `carry` events,
   * until the finger lifts. This page's touch ends (`pointercancel`). Answers false when no drag starts: Home is no app
   * grid of this origin, the page is Home, or the finger is up already.
   */
  | { readonly type: 'carryToHome'; readonly packageName: string }
  /**
   * Pauses the profile `profile` (`Profile.id`), or turns it on again. Answers false when Android first asks the person
   * for the screen lock. The new state comes as a `profiles` event. Fails unless Florb is the default Home app.
   */
  | { readonly type: 'pauseProfile'; readonly profile: number; readonly paused: boolean }
  /**
   * A press starts on an app of this page. When the page shows in a portal (README R68), the grid of the portal leaves
   * the long press of this touch to this page, so the app can go on to Home (README R87).
   */
  | { readonly type: 'claimPress' }
  /** Answers true when the screen locked, false when the accessibility service is off. */
  | { readonly type: 'lockScreen' }
  /** `value` null removes the key. */
  | { readonly type: 'setData'; readonly key: string; readonly value: Json }
  /** Shows the keyboard for the field that has the focus. */
  | { readonly type: 'showKeyboard' }
  /** Opens the browser with a web search for `query`. The launcher makes the address. */
  | { readonly type: 'webSearch'; readonly query: string }
  // Search: only the bundled pages may send the next ones, because their answers hold private data.
  /** The shortcuts of every app: `AppShortcut[]`. Empty unless Florb is the default Home app. */
  | { readonly type: 'allShortcuts' }
  /** The apps that can do each kind of search action (README R64): `SearchHandlerApps`. Bundled pages only. */
  | { readonly type: 'searchHandlers' }
  /** Contacts that match by name, nickname, number, email, address, organization or website, at most 8: `Contact[]`. Fails without `access.contacts`. */
  | { readonly type: 'searchContacts'; readonly query: string }
  /** The contact card, or with `detail` the action on that detail, which the phone finds again in the contact's own data. */
  | { readonly type: 'openContact'; readonly key: string }
  | { readonly type: 'openContact'; readonly key: string; readonly detail: DetailRef; readonly action: ContactAction }
  /** Calendar events that match, at most 6: `CalendarEvent[]`. Fails without `access.calendar`. */
  | { readonly type: 'searchEvents'; readonly query: string }
  | { readonly type: 'openEvent'; readonly eventId: number; readonly begin: number; readonly end: number }
  /** At a Glance (README R74): the events that did not end, from 12 hours back to 7 days ahead, at most 10: `CalendarEvent[]`. Fails without `access.calendar`. */
  | { readonly type: 'upcomingEvents' }
  /** Opens the calendar app on today. */
  | { readonly type: 'openCalendar' }
  /** The weather at `city`, else at the phone's coarse location (with `access.location`): `Weather`. The phone builds the Open-Meteo address. */
  | { readonly type: 'weather'; readonly city?: string; readonly fahrenheit: boolean }
  /** A typed phone number, email address, https address or place. The phone checks the text and makes the address. */
  | { readonly type: 'quickAction'; readonly action: QuickAction; readonly value: string }
  | { readonly type: 'openSystemSettings'; readonly page: SettingsPage }
  /** Asks the person for a permission (Android's dialog, or Florb's app settings after a refusal). */
  | { readonly type: 'requestPermission'; readonly permission: SearchPermission | FocusAccess }
  /** Sends `query` to every search provider. The reply is `{queryId}`; the answers come as `providerResults` events. */
  | { readonly type: 'askProviders'; readonly query: string }
  /** Shows the provider's pane and sends it `searchOpen`. */
  | { readonly type: 'openProviderItem'; readonly paneId: string; readonly itemId: string }
  /** Opens the address of the link tile `itemId` of this grid pane outside the launcher. The phone reads the address from the layout. */
  | { readonly type: 'openLinkTile'; readonly itemId: string }
  /**
   * The portals of this grid (README R68) after each change of their place, size or `live`. The phone puts each pane's
   * view behind the page at its box and answers with `portalStates` events. `seq` grows with each message.
   */
  /** `covers`: boxes of tiles that draw over a portal (README R77). A touch there goes to the page, not to the portal. */
  | { readonly type: 'portals'; readonly seq: number; readonly items: ReadonlyArray<PortalBox>; readonly covers: ReadonlyArray<Bounds> }
  /** A picture of a shown portal: the answer is a `portalSnapshot` event. */
  | { readonly type: 'portalSnapshot'; readonly itemId: string }
  /**
   * Adds `pane` to the layout off the map (README R56): a `PaneSpec` of src/config.ts with `at: null`, an Android widget
   * pane, a widget or a website that is not a launcher. The phone checks it and refuses any other pane.
   */
  | { readonly type: 'addPane'; readonly pane: Json }
  // Any launcher pane may send the next two.
  /**
   * This pane answers searches under `name` until it loads again. It gets every query as a `searchQuery` event.
   * `icon`: an https image for its rows that have no icon of their own.
   */
  | { readonly type: 'searchProvider'; readonly name: string; readonly icon?: string }
  /** The answer to a `searchQuery` event. Fails when the search is over. */
  | { readonly type: 'searchResults'; readonly queryId: number; readonly items: ReadonlyArray<ProviderItem> }
  /** Opens the add sheet for this https address (README R61). Bundled pages only. */
  | { readonly type: 'openAddSite'; readonly url: string }
  // The sheet page only (SheetActivity.kt): the launcher refuses the next ones.
  /** Loads the live preview. Its steps come as `sitePreview` events. */
  | { readonly type: 'previewSite'; readonly url: string }
  /** Where the live preview shows, in CSS pixels of the page. A size of 0 hides it. */
  | { readonly type: 'previewFrame'; readonly bounds: Bounds }
  /** One change of the layout: a new website pane and new values of `gestures` and `pane:<grid id>`. Then the launcher opens it. */
  | { readonly type: 'addSite'; readonly label: string; readonly pane: SitePaneJson | null; readonly writes: Readonly<Record<string, Json>>; readonly open: SiteOpen }
  | { readonly type: 'copyText'; readonly text: string }
  /**
   * A line for Florb's diagnostic log (README R69), at most `DIAGNOSTIC_TEXT_LIMIT` characters. Bundled pages only. No
   * private data: package names and counts, never a contact, a query or an address.
   */
  | { readonly type: 'diagnostic'; readonly text: string }
  /** Closes the sheet and runs a `florb://` action (README R60). */
  | { readonly type: 'runFlorbAction'; readonly uri: string }
  /** The picked action of Android's "create shortcut" flow. */
  | { readonly type: 'shortcutDone'; readonly uri: string; readonly label: string }
  | { readonly type: 'closeSheet' };

/** A new website pane as `addSite` sends it: `SitePaneSpec` of src/config.ts without code. */
export type SitePaneJson = {
  readonly id: string;
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly label: string;
  readonly url: string;
  readonly appHosts: ReadonlyArray<string>;
  readonly signInHosts: ReadonlyArray<string>;
  readonly desktopMode: false;
  readonly hiddenElements: readonly [];
  readonly launcher: false;
};

/** Mini pane sizes by name. The same as `MiniSize` in FlorbActions.kt. */
export type MiniSizeName = 'small' | 'medium' | 'tall' | 'large';

/** What shows after `addSite`. */
export type SiteOpen = { readonly kind: 'pane' } | { readonly kind: 'home' } | { readonly kind: 'mini'; readonly size: MiniSizeName };

/** A step of the live preview (SiteProbe.kt). The site writes the title and icons, so the phone checked them. */
export type SitePreview = {
  readonly url: string;
  readonly finalUrl: string | null;
  /** The hosts of the main frame, in order: the start, its redirects, sign-in pages. */
  readonly hosts: ReadonlyArray<string>;
  readonly title: string | null;
  /** The manifest's short name or name. */
  readonly name: string | null;
  readonly themeColor: string | null;
  /** The best https icon for a home screen. */
  readonly icon: string | null;
  readonly error: string | null;
  /** True when the page and its manifest are read. */
  readonly done: boolean;
  /** Website panes of the layout on the same host. */
  readonly existing: ReadonlyArray<{ readonly id: string; readonly label: string; readonly onMap: boolean }>;
};

export type RequestType = Request['type'];
export type Envelope = Request & { readonly id?: number };

export type Shortcut = { readonly id: string; readonly label: string };

/** Launcher to page. */
export type LauncherEvent =
  | { readonly type: 'reply'; readonly id: number; readonly ok: true; readonly value: Json }
  | { readonly type: 'reply'; readonly id: number; readonly ok: false; readonly error: string }
  | { readonly type: 'apps'; readonly apps: ReadonlyArray<AppEntry> }
  /** A profile paused or came back, or the private apps changed. */
  | { readonly type: 'profiles'; readonly profiles: ReadonlyArray<Profile>; readonly privateApps: ReadonlyArray<AppEntry> }
  | { readonly type: 'panes'; readonly panes: ReadonlyArray<MapPane>; readonly offMap: ReadonlyArray<PaneRef> }
  /** Another pane or the sync server changed a key. `value` null: the key is gone. */
  | { readonly type: 'data'; readonly key: string; readonly value: Json }
  /** The Home button. `again`: the launcher was on screen on Home already. */
  | { readonly type: 'home'; readonly again: boolean }
  /** Launcher settings > Search settings: open search with its settings (README R64). */
  | { readonly type: 'searchSettings' }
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
  /** A permission of search changed. */
  | { readonly type: 'access'; readonly access: SearchAccess }
  /** The status lines of the panes changed (README R74). */
  | { readonly type: 'glance'; readonly glance: Readonly<Record<string, string>> }
  /** The focus mode changed, or the hidden apps of the mode show for a while (README R81). */
  | { readonly type: 'focus'; readonly focus: FocusState }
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
  | { readonly type: 'searchOpen'; readonly itemId: string }
  /**
   * To a bundled page: run this action as if a trigger of the page ran it. Another app asked for it with a Florb action
   * (README R60). Only the bundled pages get it; the page checks it with `parseAction`.
   */
  | { readonly type: 'action'; readonly action: unknown }
  /** To the add sheet: a step of the live preview. */
  | { readonly type: 'sitePreview'; readonly preview: SitePreview }
  /** To the add sheet: the clipboard holds this https address. */
  | { readonly type: 'clipboardUrl'; readonly url: string }
  /** What each portal of the `portals` message `seq` shows, by item id (README R68). */
  | { readonly type: 'portalStates'; readonly seq: number; readonly states: Readonly<Record<string, PortalState>> }
  /** The answer to `portalSnapshot`: a `data:image/webp` address, or null when the portal shows nothing now. */
  | { readonly type: 'portalSnapshot'; readonly itemId: string; readonly url: string | null }
  /** To the grid of a portal: the pane `paneId` in it claims the press that starts now (`claimPress`). */
  | { readonly type: 'portalClaim'; readonly paneId: string }
  | CarryEvent;

/**
 * To Home: the finger of a drag that another page handed over (`carryToHome`, README R87), in CSS pixels of this page.
 * `start` comes once, then `move`s, then one `end` (the finger lifted) or `cancel` (the system took the touch).
 */
export type CarryEvent =
  | { readonly type: 'carry'; readonly phase: 'start'; readonly packageName: string; readonly x: number; readonly y: number }
  | { readonly type: 'carry'; readonly phase: 'move' | 'end'; readonly x: number; readonly y: number }
  | { readonly type: 'carry'; readonly phase: 'cancel' };

/** The box of one portal tile in CSS pixels of the page, as it shows now. `live` false: the page shows a picture there. */
export type PortalBox = {
  readonly itemId: string;
  readonly paneId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly live: boolean;
};

/**
 * `shown`: the pane's view drew at the box of that `seq`. `waiting`: it shows soon (it moves or draws). `elsewhere`:
 * another portal or a mini pane shows that pane. `unavailable`: the layout has no such pane, or it holds this grid.
 */
export const PORTAL_STATES = ['shown', 'waiting', 'elsewhere', 'unavailable'] as const;
export type PortalState = (typeof PORTAL_STATES)[number];

/** The most portals of one grid, and the largest corner. The phone checks the same (`BridgeMessages`). */
export const PORTAL_LIMITS = { items: 40, radius: 200 } as const;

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

/** The kinds of search actions that apps handle. The same list as `SearchPolicy.Kind` in SearchPolicy.kt. */
export const SEARCH_HANDLER_KINDS = ['call', 'message', 'email', 'navigate', 'link', 'web'] as const;
export type SearchHandlerKind = (typeof SEARCH_HANDLER_KINDS)[number];
export type SearchHandlerApps = { readonly [K in SearchHandlerKind]: ReadonlyArray<string> };

/** The reply of `searchHandlers`. Throws on a field of the wrong type. */
export function parseSearchHandlers(value: unknown): SearchHandlerApps {
  if (!isObject(value)) {
    throw new TypeError('The search handlers are not an object');
  }
  const list = (kind: SearchHandlerKind): ReadonlyArray<string> => {
    const apps = value[kind];
    if (!Array.isArray(apps) || !apps.every(isPackageName)) {
      throw new TypeError(`The apps for ${kind} are not a list of package names`);
    }
    return apps;
  };
  return { call: list('call'), message: list('message'), email: list('email'), navigate: list('navigate'), link: list('link'), web: list('web') };
}

/** The reply of `allShortcuts`. Throws on a field of the wrong type. */
export function parseAppShortcuts(value: unknown): AppShortcut[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The shortcuts are not a list');
  }
  return value.map(item => {
    if (
      !isObject(item) ||
      !isPackageName(item.packageName) ||
      typeof item.id !== 'string' ||
      typeof item.label !== 'string' ||
      (item.person !== undefined && typeof item.person !== 'boolean') ||
      (item.contactKey !== undefined && (typeof item.contactKey !== 'string' || item.contactKey.length === 0 || item.contactKey.length > SEARCH_MESSAGE_LIMITS.contactKey))
    ) {
      throw new TypeError('A shortcut has a field of the wrong type');
    }
    return {
      packageName: item.packageName,
      id: item.id,
      label: item.label,
      ...(item.person === true ? { person: true } : {}),
      ...(typeof item.contactKey === 'string' ? { contactKey: item.contactKey } : {}),
    };
  });
}

function oneOf<T extends string>(value: unknown, options: ReadonlyArray<T>, what: string): T {
  if (typeof value !== 'string' || !(options as ReadonlyArray<string>).includes(value)) {
    throw new TypeError(`${what} is not one of ${options.join(', ')}`);
  }
  return value as T;
}

/** A detail reference of a message, the layout or the recent results. Throws a `TypeError` with the first problem. */
export function parseDetailRef(value: unknown, what: string): DetailRef {
  const limits = SEARCH_MESSAGE_LIMITS;
  if (!isObject(value)) {
    throw new TypeError(`${what} is not an object`);
  }
  if (typeof value.label !== 'string' || value.label.length > limits.detailLabel) {
    throw new TypeError(`${what}.label is not text of at most ${limits.detailLabel} characters`);
  }
  if (typeof value.index !== 'number' || !Number.isInteger(value.index) || value.index < 0 || value.index > limits.detailIndex) {
    throw new TypeError(`${what}.index is not a whole number from 0 to ${limits.detailIndex}`);
  }
  return { kind: oneOf(value.kind, CONTACT_DETAIL_KINDS, `${what}.kind`), label: value.label, index: value.index };
}

/** A detail with its value. `apps` only on a phone. */
export function parseContactDetail(value: unknown, what: string): ContactDetail {
  const ref = parseDetailRef(value, what);
  const item = value as Record<string, unknown>;
  if (typeof item.value !== 'string' || typeof item.primary !== 'boolean') {
    throw new TypeError(`${what} has no value or primary`);
  }
  if (item.packageName !== undefined && !isPackageName(item.packageName)) {
    throw new TypeError(`${what}.packageName is not a package name`);
  }
  if (item.apps !== undefined && (!Array.isArray(item.apps) || (item.apps.length > 0 && ref.kind !== 'phone'))) {
    throw new TypeError(`${what}.apps is not a list, or not on a phone`);
  }
  return {
    ...ref,
    value: item.value,
    primary: item.primary,
    ...(item.packageName === undefined ? {} : { packageName: item.packageName }),
    apps: ((item.apps as unknown[] | undefined) ?? []).map((app, index) => {
      const detail = parseContactDetail(app, `${what}.apps[${index}]`);
      if (detail.kind !== 'app') {
        throw new TypeError(`${what}.apps[${index}] is not an app row`);
      }
      return detail;
    }),
  };
}

/** The reply of `searchContacts`. Throws on a field of the wrong type. */
export function parseContacts(value: unknown): Contact[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The contacts are not a list');
  }
  return value.map((item, index) => {
    const what = `contacts[${index}]`;
    if (
      !isObject(item) ||
      typeof item.key !== 'string' ||
      typeof item.name !== 'string' ||
      !Array.isArray(item.details) ||
      (item.organization !== undefined && typeof item.organization !== 'string') ||
      (item.nickname !== undefined && typeof item.nickname !== 'string')
    ) {
      throw new TypeError(`${what} has a field of the wrong type`);
    }
    return {
      key: item.key,
      name: item.name,
      ...(item.organization === undefined ? {} : { organization: item.organization }),
      ...(item.nickname === undefined ? {} : { nickname: item.nickname }),
      details: item.details.map((detail, at) => parseContactDetail(detail, `${what}.details[${at}]`)),
    };
  });
}

/** One event of `searchEvents` or of the recent results. Throws a `TypeError` with the first problem. */
export function parseEvent(value: unknown, what: string): CalendarEvent {
  const whole = (field: unknown) => typeof field === 'number' && Number.isSafeInteger(field);
  if (
    !isObject(value) ||
    !whole(value.id) ||
    typeof value.title !== 'string' ||
    value.title === '' ||
    !whole(value.begin) ||
    !whole(value.end) ||
    typeof value.allDay !== 'boolean' ||
    (value.location !== undefined && typeof value.location !== 'string') ||
    (value.color !== undefined && (typeof value.color !== 'string' || value.color.length !== 7 || !value.color.startsWith('#')))
  ) {
    throw new TypeError(`${what} has a field of the wrong type`);
  }
  return {
    id: value.id as number,
    title: value.title,
    begin: value.begin as number,
    end: value.end as number,
    allDay: value.allDay,
    ...(value.location === undefined ? {} : { location: value.location }),
    ...(value.color === undefined ? {} : { color: value.color }),
  };
}

/**
 * The weather of the At a Glance tile (README R74), from Open-Meteo: whole degrees in `unit`, the WMO weather `code`,
 * today's high and low, the city's name when it came from a city, and when the phone asked (ms).
 */
export type Weather = {
  readonly temperature: number;
  readonly code: number;
  readonly isDay: boolean;
  readonly high: number;
  readonly low: number;
  readonly unit: 'c' | 'f';
  readonly place: string | null;
  readonly at: number;
};

/** The reply of `weather`. Throws a `TypeError` with the first problem. */
export function parseWeather(value: unknown): Weather {
  const whole = (field: unknown): field is number => typeof field === 'number' && Number.isSafeInteger(field);
  if (
    !isObject(value) ||
    !whole(value.temperature) ||
    !whole(value.code) ||
    typeof value.isDay !== 'boolean' ||
    !whole(value.high) ||
    !whole(value.low) ||
    (value.unit !== 'c' && value.unit !== 'f') ||
    (value.place !== null && typeof value.place !== 'string') ||
    !whole(value.at)
  ) {
    throw new TypeError('The weather has a field of the wrong type');
  }
  return { temperature: value.temperature, code: value.code, isDay: value.isDay, high: value.high, low: value.low, unit: value.unit, place: value.place, at: value.at };
}

/** The reply of `searchEvents`. */
export function parseEvents(value: unknown): CalendarEvent[] {
  if (!Array.isArray(value)) {
    throw new TypeError('The events are not a list');
  }
  return value.map((event, index) => parseEvent(event, `events[${index}]`));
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
