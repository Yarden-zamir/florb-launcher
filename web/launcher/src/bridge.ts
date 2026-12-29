/**
 * The page side of the launcher bridge (protocol.ts). In Florb, `window.florb` and `window.__florbInit` exist before
 * this code runs. In a normal browser there is no launcher: the stored data lives in localStorage, and the app list
 * is a short sample, so the pages can be developed in a browser.
 */
import {
  PROTOCOL_VERSION,
  type AppEntry,
  type AppShortcut,
  type CalendarEvent,
  type Contact,
  type FocusState,
  type Json,
  type LauncherEvent,
  type LauncherState,
  type NotificationEntry,
  type PortalState,
  type Request,
  type SearchHandlerApps,
  type Shortcut,
  type ShortcutStart,
  type Weather,
} from './protocol';
import { FOCUS_ALLOW_MINUTES, FOCUS_OFF } from './focus';
import { contactText } from './search/results';

type NativePort = {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

declare global {
  interface Window {
    florb?: NativePort;
    __florbInit?: LauncherState;
    /** In a normal browser: the last `portals` message, for the browser checks. */
    __florbPortals?: Extract<Request, { type: 'portals' }>;
  }
}

type Listener = (event: LauncherEvent) => void;

export type Bridge = {
  /** False in a normal browser. */
  readonly native: boolean;
  readonly initial: LauncherState;
  /** Sends a request. The promise fails with the launcher's reason when it refuses the request. */
  request(request: Request): Promise<Json>;
  on(listener: Listener): () => void;
};

export class BridgeError extends Error {}

function nativeBridge(port: NativePort, initial: LauncherState): Bridge {
  if (initial.protocol !== PROTOCOL_VERSION) {
    throw new BridgeError(`The launcher speaks bridge version ${String(initial.protocol)}, this page ${PROTOCOL_VERSION}`);
  }
  const listeners = new Set<Listener>();
  const waiting = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
  let nextId = 1;
  port.onmessage = message => {
    if (typeof message.data !== 'string') {
      throw new BridgeError('The launcher sent a message that is not text');
    }
    const event = JSON.parse(message.data) as LauncherEvent;
    if (event.type === 'reply') {
      const pending = waiting.get(event.id);
      if (pending === undefined) {
        throw new BridgeError(`The launcher answered an unknown request ${event.id}`);
      }
      waiting.delete(event.id);
      if (event.ok) {
        pending.resolve(event.value);
      } else {
        pending.reject(new BridgeError(event.error));
      }
      return;
    }
    listeners.forEach(listener => listener(event));
  };
  return {
    native: true,
    initial,
    request(request) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        port.postMessage(JSON.stringify({ ...request, id }));
      });
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// --- Normal browser ---------------------------------------------------------------------------------------------

const STORAGE_KEY = 'florb.launcher.data';

const SAMPLE_APPS: ReadonlyArray<string> = ['Camera', 'Chrome', 'Clock', 'Calendar', 'Maps', 'Photos', 'Messages', 'Phone', 'Settings', 'YouTube', 'Gmail', 'Drive'];

function sampleIcon(label: string, index: number): string {
  const hue = (index * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="hsl(${hue} 60% 55%)"/><text x="48" y="62" font-size="42" text-anchor="middle" fill="white" font-family="sans-serif">${label[0]}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Apps with their real package names, so search shows their buttons (Waze, WhatsApp). */
const SAMPLE_NAMED_APPS: ReadonlyArray<readonly [string, string]> = [
  ['com.whatsapp', 'WhatsApp'],
  ['com.waze', 'Waze'],
];

const WHATSAPP_MIME = 'vnd.android.cursor.item/vnd.com.whatsapp.profile';

/** Contacts with details, like the phone's answer (README R53). */
const SAMPLE_CONTACTS: ReadonlyArray<Contact> = [
  {
    key: 'sample-dana',
    name: 'Dana Levi',
    organization: 'Acme · Designer',
    details: [
      {
        kind: 'phone',
        label: 'Mobile',
        index: 0,
        value: '+972 54-123-4567',
        primary: true,
        apps: [{ kind: 'app', label: WHATSAPP_MIME, index: 0, value: 'Message +972 54-123-4567', primary: false, packageName: 'com.whatsapp', apps: [] }],
      },
      { kind: 'phone', label: 'Work', index: 0, value: '03-555-0101', primary: false, apps: [] },
      { kind: 'email', label: 'Home', index: 0, value: 'dana.levi@gmail.com', primary: true, apps: [] },
      { kind: 'email', label: 'kindle', index: 0, value: 'dana.levi@kindle.com', primary: false, apps: [] },
      { kind: 'address', label: 'Home', index: 0, value: '12 Herzl St, Tel Aviv', primary: false, apps: [] },
      { kind: 'event', label: 'Birthday', index: 0, value: '--03-04', primary: false, apps: [] },
    ],
  },
  { key: 'sample-dan', name: 'Daniel Cohen', details: [{ kind: 'phone', label: 'Mobile', index: 0, value: '050-765-4321', primary: false, apps: [] }] },
];

function sampleEvents(now: number): CalendarEvent[] {
  const hour = 3_600_000;
  const start = Math.floor(now / hour) * hour;
  return [
    { id: 1, title: 'Dentist', begin: start + 26 * hour, end: start + 27 * hour, allDay: false, location: 'Dizengoff 50, Tel Aviv', color: '#7986cb' },
    { id: 2, title: 'Dana birthday dinner', begin: start - 72 * hour, end: start - 70 * hour, allDay: false, color: '#e67c73' },
  ];
}

function readStored(): Record<string, Json> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const value: unknown = raw === null ? {} : JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, Json>) : {};
  } catch {
    // Storage that is off or full: start empty, like a new phone.
    return {};
  }
}

/** The focus mode of the browser stand-in (README R81), as the phone keeps it in Focus.kt. */
const FOCUS_STORAGE_KEY = 'florb.focus';

function readFocus(): FocusState {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(FOCUS_STORAGE_KEY) ?? 'null');
    if (typeof value === 'object' && value !== null && 'mode' in value && 'allowAppsUntil' in value) {
      const { mode, allowAppsUntil } = value;
      if ((mode === null || typeof mode === 'string') && (allowAppsUntil === null || typeof allowAppsUntil === 'number')) {
        return { ...FOCUS_OFF, mode, allowAppsUntil, byHand: mode !== null };
      }
    }
  } catch {
    // A broken value counts as no mode.
  }
  return FOCUS_OFF;
}

function browserBridge(): Bridge {
  const data = readStored();
  const now = Date.now();
  const day = 86_400_000;
  // Sample facts for dynamic folders (README R70): every third app is a game, the first apps are new.
  const apps: AppEntry[] = SAMPLE_APPS.map((label, index) => {
    const icon = sampleIcon(label, index);
    const installed = now - (index + 1) * 5 * day;
    return { packageName: `sample.${label.toLowerCase()}`, label, icon, ownIcon: icon, hidden: false, installed, updated: installed + day, ...(index % 3 === 0 ? { category: 'game' as const } : {}) };
  });
  for (const [packageName, label] of SAMPLE_NAMED_APPS) {
    const icon = sampleIcon(label, apps.length);
    apps.push({ packageName, label, icon, ownIcon: icon, hidden: false });
  }
  const pane = new URLSearchParams(location.hash.slice(1)).get('pane') ?? (location.pathname.endsWith('drawer.html') ? 'drawer' : 'home');
  const initial: LauncherState = {
    protocol: PROTOCOL_VERSION,
    paneId: pane,
    panes: [
      { id: 'home', label: 'Apps', x: 0, y: 0, sameOrigin: true, kind: 'grid' },
      { id: 'second', label: 'Apps', x: 1, y: 0, sameOrigin: true, kind: 'grid' },
      { id: 'drawer', label: 'App list', x: 0, y: -1, sameOrigin: true, kind: 'drawer' },
      { id: 'search', label: 'Search', x: 0, y: 1, sameOrigin: true, kind: 'search' },
    ],
    offMap: [
      { id: 'calendar', label: 'Calendar widgets', sameOrigin: false, kind: 'appWidgets' },
      { id: 'groceries', label: 'Groceries', sameOrigin: false, kind: 'site' },
    ],
    apps,
    data,
    insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
    visible: true,
    theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
    recents: {
      access: true,
      apps: apps.slice(0, 6).map(app => app.packageName),
      usage: Object.fromEntries(apps.slice(0, 6).map((app, index) => [app.packageName, { last: now - index * 3_600_000, day: (6 - index) * 60_000, week: (index + 1) * 600_000, month: (index + 1) * 3_000_000 }])),
    },
    notifications: { access: true, counts: { [apps[0].packageName]: 1, [apps[2].packageName]: 3 } },
    access: { contacts: true, calendar: true, location: false },
    glance: { groceries: 'Next order: Tuesday 9:00' },
    focus: readFocus(),
  };
  const listeners = new Set<Listener>();
  let nextQuery = 1;
  let offMap = initial.offMap;
  // Other tabs of the same pages: the same "data" events that Florb sends between pages.
  addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY) {
      return;
    }
    const next = readStored();
    for (const key of new Set([...Object.keys(data), ...Object.keys(next)])) {
      if (JSON.stringify(data[key]) !== JSON.stringify(next[key])) {
        data[key] = next[key] ?? null;
        listeners.forEach(listener => listener({ type: 'data', key, value: next[key] ?? null }));
      }
    }
  });
  addEventListener('storage', event => {
    if (event.key === FOCUS_STORAGE_KEY) {
      const focus = readFocus();
      listeners.forEach(listener => listener({ type: 'focus', focus }));
    }
  });
  // Escape stands in for the Back button of the phone.
  addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      listeners.forEach(listener => listener({ type: 'back' }));
    }
  });
  return {
    native: false,
    initial,
    async request(request) {
      switch (request.type) {
        case 'setData': {
          if (request.value === null) {
            delete data[request.key];
          } else {
            data[request.key] = request.value;
          }
          localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
          return null;
        }
        case 'shortcuts':
          return [] satisfies Shortcut[];
        case 'lockScreen':
          return false;
        case 'searchHandlers': {
          const reply: SearchHandlerApps = {
            call: ['sample.phone'],
            message: ['sample.messages', 'com.whatsapp'],
            email: ['sample.gmail'],
            navigate: ['sample.maps', 'com.waze'],
            link: ['sample.chrome'],
            web: ['sample.chrome'],
          };
          return reply;
        }
        case 'startShortcut': {
          // A browser is never the default Home app: the phone would open the app instead (README R63).
          console.info('florb (browser):', request);
          const reply: ShortcutStart = { opened: 'app', notHome: true };
          return reply;
        }
        case 'notifications':
          return [
            { key: 'sample-1', title: 'Dana', text: 'Are we still on for tonight?', time: Date.now() - 60_000, clearable: true },
            { key: 'sample-2', title: 'Build finished', text: 'florb-launcher: all checks passed', time: Date.now() - 3_600_000, clearable: true },
          ] satisfies NotificationEntry[];
        case 'allShortcuts':
          return [
            { packageName: apps[1].packageName, id: 'incognito', label: 'New incognito tab', person: false },
            // Person shortcuts: one person in several apps, as Messages, Phone and Gmail publish them.
            { packageName: 'sample.messages', id: 'dana', label: 'Dana Levi', person: true },
            { packageName: 'sample.phone', id: 'dana', label: 'Dana Levi', person: false },
            { packageName: 'sample.gmail', id: 'dana-1', label: 'Dana Levi', person: false },
            { packageName: 'sample.gmail', id: 'dana-2', label: 'Dana Levi', person: false },
            { packageName: 'sample.messages', id: 'yoni', label: 'Yoni Bar', person: true },
          ] satisfies AppShortcut[];
        case 'searchContacts': {
          const needle = request.query.toLocaleLowerCase();
          return SAMPLE_CONTACTS.filter(contact => contactText(contact).toLocaleLowerCase().includes(needle)).slice(0, 8) satisfies Contact[];
        }
        case 'searchEvents': {
          const needle = request.query.toLocaleLowerCase();
          return sampleEvents(Date.now()).filter(event => `${event.title} ${event.location ?? ''}`.toLocaleLowerCase().includes(needle)) satisfies CalendarEvent[];
        }
        case 'upcomingEvents':
          return [
            { id: 3, title: 'Standup', begin: Date.now() + 20 * 60_000, end: Date.now() + 50 * 60_000, allDay: false, color: '#33b679' },
            ...sampleEvents(Date.now()).filter(event => event.end > Date.now()),
          ] satisfies CalendarEvent[];
        case 'weather': {
          // Sample weather in place of Open-Meteo, a little later like the network.
          const reply: Weather = { temperature: request.fahrenheit ? 64 : 18, code: 3, isDay: true, high: request.fahrenheit ? 70 : 21, low: request.fahrenheit ? 54 : 12, unit: request.fahrenheit ? 'f' : 'c', place: request.city ?? null, at: Date.now() };
          return new Promise(resolve => setTimeout(() => resolve(reply), 120));
        }
        case 'askProviders': {
          // A sample provider, like a launcher site that answers searches (README "Make a launcher pane", step 8).
          const queryId = nextQuery++;
          const items = [{ id: 'milk', title: 'Milk', subtitle: '2 left', url: 'https://groceries.example/list#milk' }].filter(item =>
            item.title.toLocaleLowerCase().includes(request.query.toLocaleLowerCase()),
          );
          setTimeout(() => listeners.forEach(listener => listener({ type: 'providerResults', queryId, paneId: 'groceries', name: 'Groceries', items })), 30);
          return { queryId };
        }
        case 'portals': {
          // Like the phone (Portals.kt): the first portal of a pane shows it, the next ones say "elsewhere". The checks
          // read the last message (scripts/web-checks.mjs).
          window.__florbPortals = request;
          const known = new Set([...initial.panes, ...offMap].map(entry => entry.id));
          const taken = new Set<string>();
          const states: Record<string, PortalState> = {};
          for (const item of request.items) {
            states[item.itemId] = !known.has(item.paneId) || item.paneId === pane ? 'unavailable' : taken.has(item.paneId) ? 'elsewhere' : item.live ? 'shown' : 'waiting';
            taken.add(item.paneId);
          }
          setTimeout(() => listeners.forEach(listener => listener({ type: 'portalStates', seq: request.seq, states })), 30);
          return null;
        }
        case 'portalSnapshot': {
          // A plain picture in place of the phone's copy of the view.
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="2" fill="rgb(0,200,0)"/></svg>';
          const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
          setTimeout(() => listeners.forEach(listener => listener({ type: 'portalSnapshot', itemId: request.itemId, url })), 30);
          return null;
        }
        case 'addPane': {
          const added = request.pane as { id: string; label: string; appWidgets?: unknown; widget?: unknown };
          offMap = [...offMap, { id: added.id, label: added.label, sameOrigin: false, kind: added.appWidgets !== undefined ? 'appWidgets' : added.widget !== undefined ? 'widget' : 'site' }];
          setTimeout(() => listeners.forEach(listener => listener({ type: 'panes', panes: initial.panes, offMap })), 10);
          return true;
        }
        case 'setFocus':
        case 'focusAuto':
        case 'allowHiddenApps': {
          // Like the phone (Focus.kt): the state is the browser's own, and every tab gets the change.
          // The browser has no rules: "Auto" is no mode.
          const focus: FocusState =
            request.type === 'setFocus'
              ? { ...FOCUS_OFF, mode: request.mode, byHand: true }
              : request.type === 'focusAuto'
                ? FOCUS_OFF
                : { ...readFocus(), allowAppsUntil: Date.now() + FOCUS_ALLOW_MINUTES * 60_000 };
          localStorage.setItem(FOCUS_STORAGE_KEY, JSON.stringify(focus));
          listeners.forEach(listener => listener({ type: 'focus', focus }));
          return null;
        }
        case 'hello':
          return null;
        default:
          console.info('florb (browser):', request);
          return null;
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const HALF_BRIDGE_KEY = 'florb.halfBridgeReloads';
const HALF_BRIDGE_RELOADS = 3;

/** The bridge of this page: Florb's when the page runs in Florb, else the browser stand-in. */
export function connect(): Bridge {
  const port = window.florb;
  const initial = window.__florbInit;
  if (port !== undefined && initial !== undefined) {
    sessionStorage.removeItem(HALF_BRIDGE_KEY);
    return nativeBridge(port, initial);
  }
  if (port !== undefined || initial !== undefined) {
    // A new document gets both parts again. LauncherBridge.kt (`ReplacedScript`) closes the known gap; this guards
    // the page against any other one, before its first paint.
    const reloads = Number(sessionStorage.getItem(HALF_BRIDGE_KEY) ?? '0');
    const missing = port === undefined ? 'window.florb' : 'window.__florbInit';
    if (reloads < HALF_BRIDGE_RELOADS) {
      sessionStorage.setItem(HALF_BRIDGE_KEY, String(reloads + 1));
      console.warn(`florb: ${missing} is missing, reload ${reloads + 1} of ${HALF_BRIDGE_RELOADS}`);
      location.reload();
    }
    throw new BridgeError(`The launcher bridge is only half there (no ${missing}): reload the page`);
  }
  return browserBridge();
}
