/**
 * The page side of the launcher bridge (protocol.ts). In Florb, `window.florb` and `window.__florbInit` exist before
 * this code runs. In a normal browser there is no launcher: the stored data lives in localStorage, and the app list
 * is a short sample, so the pages can be developed in a browser.
 */
import {
  PROTOCOL_VERSION,
  type AppEntry,
  type AppShortcut,
  type Contact,
  type Json,
  type LauncherEvent,
  type LauncherState,
  type NotificationEntry,
  type Request,
  type Shortcut,
} from './protocol';

type NativePort = {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

declare global {
  interface Window {
    florb?: NativePort;
    __florbInit?: LauncherState;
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

function browserBridge(): Bridge {
  const data = readStored();
  const apps: AppEntry[] = SAMPLE_APPS.map((label, index) => {
    const icon = sampleIcon(label, index);
    return { packageName: `sample.${label.toLowerCase()}`, label, icon, ownIcon: icon, hidden: false };
  });
  const pane = new URLSearchParams(location.hash.slice(1)).get('pane') ?? (location.pathname.endsWith('drawer.html') ? 'drawer' : 'home');
  const initial: LauncherState = {
    protocol: PROTOCOL_VERSION,
    paneId: pane,
    panes: [
      { id: 'home', x: 0, y: 0, sameOrigin: true, kind: 'grid' },
      { id: 'second', x: 1, y: 0, sameOrigin: true, kind: 'grid' },
      { id: 'drawer', x: 0, y: -1, sameOrigin: true, kind: 'drawer' },
      { id: 'search', x: 0, y: 1, sameOrigin: true, kind: 'search' },
    ],
    apps,
    data,
    insets: { top: 24, bottom: 16, left: 0, right: 0, ime: 0, dots: 0 },
    visible: true,
    theme: { lightWallpaper: false, palette: { primary: '#b4c5ff', secondary: '#c1c6dd', surface: '#1a1b21' } },
    recents: { access: true, apps: apps.slice(0, 6).map(app => app.packageName) },
    notifications: { access: true, counts: { [apps[0].packageName]: 1, [apps[2].packageName]: 3 } },
    contactsAccess: true,
  };
  const listeners = new Set<Listener>();
  let nextQuery = 1;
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
        case 'notifications':
          return [
            { key: 'sample-1', title: 'Dana', text: 'Are we still on for tonight?', time: Date.now() - 60_000, clearable: true },
            { key: 'sample-2', title: 'Build finished', text: 'florb-launcher: all checks passed', time: Date.now() - 3_600_000, clearable: true },
          ] satisfies NotificationEntry[];
        case 'allShortcuts':
          return [{ packageName: apps[1].packageName, id: 'incognito', label: 'New incognito tab' }] satisfies AppShortcut[];
        case 'searchContacts':
          return [{ key: 'sample-dana', name: 'Dana Levi' }, { key: 'sample-dan', name: 'Daniel Cohen' }]
            .filter(contact => contact.name.toLocaleLowerCase().includes(request.query.toLocaleLowerCase()))
            .slice(0, 8) satisfies Contact[];
        case 'askProviders': {
          // A sample provider, like a launcher site that answers searches (README "Make a launcher pane", step 8).
          const queryId = nextQuery++;
          const items = [{ id: 'milk', title: 'Milk', subtitle: '2 left', url: 'https://groceries.example/list#milk' }].filter(item =>
            item.title.toLocaleLowerCase().includes(request.query.toLocaleLowerCase()),
          );
          setTimeout(() => listeners.forEach(listener => listener({ type: 'providerResults', queryId, paneId: 'groceries', name: 'Groceries', items })), 30);
          return { queryId };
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

/** The bridge of this page: Florb's when the page runs in Florb, else the browser stand-in. */
export function connect(): Bridge {
  const port = window.florb;
  const initial = window.__florbInit;
  if (port !== undefined && initial !== undefined) {
    return nativeBridge(port, initial);
  }
  if (port !== undefined || initial !== undefined) {
    throw new BridgeError('The launcher bridge is only half there: reload the page');
  }
  return browserBridge();
}
