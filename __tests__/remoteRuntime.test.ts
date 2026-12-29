/**
 * The sync loop on the phone (src/remote/runtime.ts) with its storage, server, socket, app state and timers replaced, so
 * each interleaving runs in a fixed order. docs/remote.md RC5, RC7, RC9; README R86.
 */
import { CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from '../src/config';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { decideWrite, type Stored } from '../src/remote/protocol';
import { layoutKey } from '../src/remote/sync';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function layout(tile: string): Config {
  return {
    version: CONFIG_VERSION,
    panes: [launcherPane('grid', { x: 0, y: 0 }, 'home')],
    settings: DEFAULT_SETTINGS,
    appData: { [LAUNCHER_ORIGIN]: { 'pane:home': { items: [{ id: tile, col: 0, row: 0, w: 1, h: 1, tile: { kind: 'app', packageName: tile } }] } } },
  };
}

const A = 'https://a.example';
const B = 'https://b.example';

/** Everything that the mocks share. Jest allows only names that start with `mock` in a mock factory. */
const mockEnv = {
  stored: null as string | null,
  load: deferred<string | null>(),
  saves: [] as Record<string, unknown>[],
  appState: 'active',
  appListener: null as ((state: string) => void) | null,
  localListener: null as (() => void) | null,
  phone: layout('phone'),
  applied: [] as Config[],
  servers: new Map<string, Stored | null>(),
  /** Requests as `METHOD origin path`. */
  requests: [] as string[],
  /** A request that waits until the test lets it answer. */
  hold: null as null | { match: string; gate: Deferred<void> },
  signedOut: false,
  /** The server takes the request, and its answer never comes. */
  dropAnswers: false,
  /** The server never answers, and the connection stays open. */
  silent: false,
  /** The live socket is open and in step. */
  connected: false,
  /** The launcher refuses a server layout. */
  refuse: false,
  /** A write of a server layout that waits until the test lets it go on. */
  applyGate: null as null | Deferred<void>,
  sockets: { opened: 0, closed: 0 },
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: () => mockEnv.load.promise,
    setItem: async (_key: string, value: string) => {
      mockEnv.saves.push(JSON.parse(value) as Record<string, unknown>);
    },
  },
}));

jest.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return mockEnv.appState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mockEnv.appListener = listener;
      return { remove: () => {} };
    },
  },
}));

jest.mock('../specs/NativeFlorb', () => ({
  __esModule: true,
  default: { widgetReport: async () => '', readDiagnostics: async () => '[]', openSignIn: () => {} },
}));

jest.mock('../src/store', () => {
  const listeners = new Set<() => void>();
  return {
    createStore<T>(initial: T) {
      let value = initial;
      return {
        get: () => value,
        set(next: T) {
          value = next;
          listeners.forEach(listener => listener());
        },
        subscribe: () => () => {},
      };
    },
    onLocalConfigChange: (listener: () => void) => {
      mockEnv.localListener = listener;
      return () => {};
    },
    readStoredConfig: () => ({ kind: 'ready', config: mockEnv.phone, generation: 1 }),
    applyRemoteConfig: async (config: Config) => {
      if (mockEnv.applyGate !== null) {
        await mockEnv.applyGate.promise;
      }
      if (mockEnv.refuse) {
        throw new Error('The layout of now could not be copied');
      }
      mockEnv.applied.push(config);
      mockEnv.phone = config;
      return 'stored';
    },
    subscribeApps: () => () => {},
  };
});

jest.mock('../src/remote/live', () => ({
  connectLive: () => {
    mockEnv.sockets.opened += 1;
    return {
      connected: () => mockEnv.connected,
      close: () => {
        mockEnv.sockets.closed += 1;
      },
    };
  },
}));

function json(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, headers: { get: () => 'application/json' }, json: async () => body };
}

async function serve(url: string, init: { method?: string; body?: string; signal?: AbortSignal }) {
  const { origin, pathname } = new URL(url);
  const method = init.method ?? 'GET';
  const request = `${method} ${origin} ${pathname}`;
  mockEnv.requests.push(request);
  if (mockEnv.hold !== null && request === mockEnv.hold.match) {
    const gate = mockEnv.hold.gate;
    mockEnv.hold = null;
    await gate.promise;
  }
  if (mockEnv.silent) {
    return new Promise<never>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('Aborted'))));
  }
  if (mockEnv.signedOut) {
    return { status: 200, ok: true, headers: { get: () => 'text/html' }, json: async () => ({}) };
  }
  const current = mockEnv.servers.get(origin) ?? null;
  if (pathname === '/api/config' && method === 'GET') {
    return json(200, { current });
  }
  if (pathname === '/api/config' && method === 'PUT') {
    const outcome = decideWrite(current, JSON.parse(init.body ?? '{}'), { now: 1_000, identity: 'test', keptId: 'k' });
    if (outcome.kind === 'accepted') {
      mockEnv.servers.set(origin, outcome.current);
    }
    if (mockEnv.dropAnswers) {
      throw new Error('Network request failed');
    }
    return json(outcome.kind === 'rejected' ? 409 : 200, { outcome: outcome.kind, current: outcome.current });
  }
  return json(200, {});
}

/** Lets every promise that can settle now settle. */
async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) {
    await Promise.resolve();
  }
}

type Runtime = typeof import('../src/remote/runtime');

function start(saved: Record<string, unknown> | null): Runtime {
  mockEnv.stored = saved === null ? null : JSON.stringify(saved);
  let runtime: Runtime | null = null;
  jest.isolateModules(() => {
    runtime = require('../src/remote/runtime') as Runtime;
  });
  const loaded = runtime as unknown as Runtime;
  loaded.startRemote();
  return loaded;
}

async function finishLoad(): Promise<void> {
  mockEnv.load.resolve(mockEnv.stored);
  await settle();
}

function stored(revision: number, tile: string, editedAt = 100): Stored {
  return { revision, config: layout(tile), editedAt, savedAt: editedAt, by: 'test' };
}

beforeEach(() => {
  jest.useFakeTimers({ now: 50_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  Object.assign(mockEnv, {
    stored: null,
    load: deferred<string | null>(),
    saves: [],
    appState: 'active',
    appListener: null,
    localListener: null,
    phone: layout('phone'),
    applied: [],
    servers: new Map(),
    requests: [],
    hold: null,
    signedOut: false,
    dropAnswers: false,
    silent: false,
    connected: false,
    refuse: false,
    applyGate: null,
    sockets: { opened: 0, closed: 0 },
  });
  (globalThis as { fetch: unknown }).fetch = serve;
});

afterEach(() => {
  jest.useRealTimers();
});

const linked = { enabled: true, server: A, syncedRevision: 5, dirty: false, editedAt: 10, syncedKey: layoutKey(layout('phone')) };

describe('remote control start', () => {
  it('a local change before the settings load never saves the defaults, and goes up after the load (R86 at start)', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    start(linked);
    // startGoneApps removes a tile of an uninstalled app before AsyncStorage answers.
    mockEnv.phone = layout('without-gone-app');
    mockEnv.localListener?.();
    await settle();
    expect(mockEnv.saves).toEqual([]);
    await finishLoad();
    expect(mockEnv.saves[0]).toMatchObject({ enabled: true, server: A, syncedRevision: 5, dirty: true, editedAt: 50_000 });
    expect(mockEnv.saves.every(save => save.enabled === true && save.server === A)).toBe(true);
    // The first sync sends the change from the stored revision.
    expect(mockEnv.requests).toContain(`PUT ${A} /api/config`);
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 6, config: layout('without-gone-app') });
  });

  it('runs no sync and opens no socket before the settings load', async () => {
    const runtime = start(linked);
    runtime.syncNow();
    jest.advanceTimersByTime(120_000);
    await settle();
    expect(mockEnv.requests).toEqual([]);
    expect(mockEnv.sockets.opened).toBe(0);
    await finishLoad();
    expect(mockEnv.requests[0]).toBe(`GET ${A} /api/config`);
    expect(mockEnv.sockets.opened).toBe(1);
  });
});

describe('sync settings that do not load', () => {
  it('a change before the load keeps the rest: Remote control stays on, from the stored revision', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    const runtime = start(linked);
    runtime.setDiagnosticsEnabled(false);
    await settle();
    expect(mockEnv.saves).toEqual([]);
    await finishLoad();
    expect(mockEnv.saves.every(save => save.enabled === true && save.server === A && save.syncedRevision === 5 && save.diagnostics === false)).toBe(true);
  });

  it('a broken text gives the defaults, and a sync works again after the person turns it on', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    const runtime = start(null);
    mockEnv.stored = '{';
    await finishLoad();
    expect(mockEnv.requests).toEqual([]);
    runtime.setRemoteServer(A);
    runtime.setRemoteEnabled(true);
    await settle();
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ enabled: true, server: A, syncedRevision: 5 });
  });

  it('a failed read saves nothing, and "Sync now" reads them again', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    const failing = deferred<string | null>();
    mockEnv.load = { ...failing, promise: failing.promise.then(() => Promise.reject(new Error('disk'))) };
    const runtime = start(linked);
    failing.resolve(null);
    await settle();
    expect(mockEnv.saves).toEqual([]);
    mockEnv.load = deferred<string | null>();
    runtime.syncNow();
    await finishLoad();
    expect(mockEnv.requests).toContain(`GET ${A} /api/config`);
    expect(mockEnv.saves.every(save => save.enabled === true && save.server === A)).toBe(true);
  });
});

describe('stored numbers that are no count', () => {
  it.each([-1, 2.5, '5', null, 1e400])('revision %p counts as 0, so the phone asks which layout to use', async syncedRevision => {
    mockEnv.servers.set(A, stored(5, 'online'));
    start({ ...linked, syncedRevision, editedAt: syncedRevision, dirty: true });
    await finishLoad();
    expect(mockEnv.requests).toEqual([`GET ${A} /api/config`]);
    expect(mockEnv.applied).toEqual([]);
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ syncedRevision: 0, editedAt: 0 });
  });
});

describe('a lost answer', () => {
  it('the poll tries again, also while the live socket is healthy', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    start(linked);
    await finishLoad();
    mockEnv.connected = true;
    mockEnv.phone = layout('moved');
    mockEnv.dropAnswers = true;
    mockEnv.localListener?.();
    jest.advanceTimersByTime(3_000);
    await settle();
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ syncedRevision: 5, dirty: true });
    mockEnv.dropAnswers = false;
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ syncedRevision: 6, dirty: false });
    // In step again: the healthy socket needs no poll.
    const { length } = mockEnv.requests;
    jest.advanceTimersByTime(600_000);
    await settle();
    expect(mockEnv.requests).toHaveLength(length);
  });
});

describe('a server that never answers', () => {
  it('the sync ends with an error after a minute, and the next one runs, also while the socket is healthy', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    start(linked);
    await finishLoad();
    mockEnv.connected = true;
    mockEnv.silent = true;
    mockEnv.phone = layout('moved');
    mockEnv.localListener?.();
    jest.advanceTimersByTime(3_000);
    await settle();
    mockEnv.silent = false;
    jest.advanceTimersByTime(59_000);
    await settle();
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 5 });
    // The call ends now with an error, and the next poll tries again.
    jest.advanceTimersByTime(1_000);
    await settle();
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 6, config: layout('moved') });
  });

  it('a call that answers leaves no timer behind that ends a later one', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    const runtime = start(linked);
    await finishLoad();
    jest.advanceTimersByTime(59_000);
    const gate = deferred<void>();
    mockEnv.hold = { match: `GET ${A} /api/config`, gate };
    runtime.syncNow();
    jest.advanceTimersByTime(30_000);
    gate.resolve();
    await settle();
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ syncedRevision: 5, dirty: false });
  });

  it('Sign out ends too', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    const runtime = start(linked);
    await finishLoad();
    mockEnv.silent = true;
    const out = runtime.signOut();
    jest.advanceTimersByTime(60_000);
    await expect(out).resolves.toBeUndefined();
  });
});

describe('a sync whose settings changed while it ran', () => {
  it('another server: drops its result, stores no layout of the old server, and syncs with the new one', async () => {
    mockEnv.servers.set(A, stored(9, 'from-a'));
    const runtime = start(linked);
    const gate = deferred<void>();
    mockEnv.hold = { match: `GET ${A} /api/config`, gate };
    await finishLoad();
    expect(runtime.setRemoteServer(B)).toBe(true);
    gate.resolve();
    await settle();
    expect(mockEnv.applied).toEqual([]);
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ server: B, enabled: true, syncedRevision: 1 });
    // The sync that the new address asked for ran after it: the empty server B got the phone layout.
    expect(mockEnv.requests).toContain(`PUT ${B} /api/config`);
    expect(mockEnv.requests.filter(request => request.includes(A))).toEqual([`GET ${A} /api/config`]);
  });

  it('Remote control off: the sync never turns it on again', async () => {
    mockEnv.servers.set(A, stored(9, 'from-a'));
    const runtime = start(linked);
    const gate = deferred<void>();
    mockEnv.hold = { match: `GET ${A} /api/config`, gate };
    await finishLoad();
    runtime.setRemoteEnabled(false);
    gate.resolve();
    await settle();
    expect(mockEnv.applied).toEqual([]);
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ enabled: false, syncedRevision: 5 });
  });
});

describe('a sync asked for while one runs', () => {
  it('runs after it, also while the socket is healthy', async () => {
    mockEnv.servers.set(A, stored(5, 'phone'));
    start(linked);
    const gate = deferred<void>();
    mockEnv.hold = { match: `GET ${A} /api/config`, gate };
    await finishLoad();
    // A local change during the open call: its timer asks for a sync while the first one runs.
    mockEnv.phone = layout('moved');
    mockEnv.localListener?.();
    jest.advanceTimersByTime(3_000);
    gate.resolve();
    await settle();
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 6, config: layout('moved') });
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ syncedRevision: 6, dirty: false });
  });
});

describe('paused sync', () => {
  it('signed out: no poll and no socket until the launcher comes to the front again', async () => {
    mockEnv.signedOut = true;
    start(linked);
    await finishLoad();
    expect(mockEnv.sockets).toEqual({ opened: 1, closed: 1 });
    const before = mockEnv.requests.length;
    jest.advanceTimersByTime(10 * 60_000);
    await settle();
    expect(mockEnv.requests.length).toBe(before);
    expect(mockEnv.sockets.opened).toBe(1);
    // After the sign-in, the launcher comes back to the front.
    mockEnv.signedOut = false;
    mockEnv.servers.set(A, stored(5, 'phone'));
    mockEnv.appListener?.('active');
    await settle();
    expect(mockEnv.requests.length).toBeGreaterThan(before);
    expect(mockEnv.sockets.opened).toBe(2);
  });

  it('first link with another layout online: no poll and no socket until the person picks one', async () => {
    mockEnv.servers.set(A, stored(4, 'online'));
    const runtime = start({ ...linked, syncedRevision: 0 });
    await finishLoad();
    expect(mockEnv.sockets).toEqual({ opened: 1, closed: 1 });
    const before = mockEnv.requests.length;
    jest.advanceTimersByTime(10 * 60_000);
    await settle();
    expect(mockEnv.requests.length).toBe(before);
    await runtime.chooseLayout('phone');
    await settle();
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 5, config: layout('phone') });
    expect(mockEnv.sockets.opened).toBe(2);
  });

  it('"Use the online layout" that fails: the poll goes on and asks again', async () => {
    mockEnv.servers.set(A, stored(4, 'online'));
    const runtime = start({ ...linked, syncedRevision: 0 });
    await finishLoad();
    mockEnv.refuse = true;
    await runtime.chooseLayout('online');
    expect(mockEnv.phone).toEqual(layout('phone'));
    const { length } = mockEnv.requests;
    jest.advanceTimersByTime(60_000);
    await settle();
    expect(mockEnv.requests).toHaveLength(length + 1);
    mockEnv.refuse = false;
    await runtime.chooseLayout('online');
    await settle();
    expect(mockEnv.phone).toEqual(layout('online'));
  });

  it('a second tap while the first choice runs does nothing', async () => {
    mockEnv.servers.set(A, stored(4, 'online'));
    const runtime = start({ ...linked, syncedRevision: 0 });
    await finishLoad();
    mockEnv.applyGate = deferred<void>();
    const first = runtime.chooseLayout('online');
    await runtime.chooseLayout('phone');
    await runtime.chooseLayout('online');
    mockEnv.applyGate.resolve();
    await first;
    await settle();
    expect(mockEnv.applied).toEqual([layout('online')]);
    expect(mockEnv.servers.get(A)).toMatchObject({ revision: 4 });
  });

  it('a choice for a server that the person left changes no state of the new one', async () => {
    mockEnv.servers.set(A, stored(4, 'online'));
    const runtime = start({ ...linked, syncedRevision: 0 });
    await finishLoad();
    mockEnv.applyGate = deferred<void>();
    const choice = runtime.chooseLayout('online');
    runtime.setRemoteServer(B);
    mockEnv.applyGate.resolve();
    await choice;
    await settle();
    expect(mockEnv.saves[mockEnv.saves.length - 1]).toMatchObject({ server: B });
    expect(mockEnv.saves.filter(save => save.server === B && save.syncedRevision === 4)).toEqual([]);
  });
});
