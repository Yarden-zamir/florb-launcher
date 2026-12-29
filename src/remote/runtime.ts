/**
 * Runs the remote control on the phone: it syncs the configuration and the app list with the sync server
 * (docs/remote.md) when the launcher comes to the front, when the live socket reports a new revision (RC22), every
 * minute while it is in front and the socket is down, and a few seconds after a local change. The socket is open only
 * while the launcher is in front: the screen off or another app in front closes it. Signed out, or waiting for the
 * first-link choice, the poll and the socket stop until something changes (RC5). Nothing saves the sync settings before
 * they load.
 *
 * Sign-in: Cloudflare Access guards the server. "Sign in" opens the server in the browser, and the browser hands
 * the Access session back (SignInActivity.kt). It becomes a cookie in the WebView cookie store, and React Native's fetch
 * on Android uses that same store (ForwardingCookieHandler) when `credentials` is `include`.
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Florb from '../../specs/NativeFlorb';
import { applyRemoteConfig, createStore, onLocalConfigChange, readStoredConfig, subscribeApps } from '../store';
import { liveAddress, parseDiagnostics, parseStored, parseWidgets, type DiagnosticLine, type InstalledApp, type Status, type Stored, type WidgetsReport, type WriteRequest } from './protocol';
import { connectLive, type LiveConnection, type SocketLike } from './live';
import { checkServer, chooseOnline, choosePhone, syncApps, syncConfig, syncDiagnostics, syncWidgets, type LocalSide, type RemoteCalls, type SyncResult, type SyncState, type WriteReply } from './sync';

export const DEFAULT_SERVER = 'https://florb-sync.yarden-zamir.com';

/** The fallback while the live socket is down. */
const POLL_MS = 60_000;
const AFTER_CHANGE_MS = 3_000;
/** React Native's fetch waits for ever. A call without an end would hold every later sync, so it fails after this time. */
const CALL_LIMIT_MS = 60_000;
const STORAGE_KEY = 'florb.remote.v1';

export type RemoteSettings = SyncState & {
  readonly enabled: boolean;
  readonly server: string;
  /** The app list that the server has (src/remote/sync.ts `appsKey`). */
  readonly appsKey: string;
  /** The widget report that the server has (src/remote/sync.ts `syncWidgets`). */
  readonly widgetsKey: string;
  /** Send Florb's diagnostic log with each sync (docs/remote.md RC19). On by default. */
  readonly diagnostics: boolean;
  /** The newest diagnostic line that the server has. */
  readonly diagnosticsSeq: number;
};

export type RemoteStatus =
  | { readonly kind: 'off' }
  | { readonly kind: 'working' }
  | { readonly kind: 'signed-out' }
  /** First link: the server has another layout. The phone waits until the user picks one. */
  | { readonly kind: 'choose'; readonly online: Stored }
  | { readonly kind: 'synced'; readonly revision: number; readonly at: number; readonly note: string }
  | { readonly kind: 'error'; readonly message: string; readonly at: number };

const DEFAULTS: RemoteSettings = { enabled: false, server: DEFAULT_SERVER, syncedRevision: 0, dirty: false, editedAt: 0, syncedKey: '', appsKey: '', widgetsKey: '', diagnostics: true, diagnosticsSeq: 0 };

const settingsStore = createStore<RemoteSettings>(DEFAULTS);
const statusStore = createStore<RemoteStatus>({ kind: 'off' });
/** True while the live socket is open and in step. */
const liveStore = createStore<boolean>(false);

class SignedOutError extends Error {}

/** False until the stored settings loaded: nothing saves the settings before that, and no sync runs. */
let loaded = false;
/** Changes that came before the load, for example a local layout change at the start (README R86). They go over the loaded settings. */
let early: Partial<RemoteSettings> = {};

function update(patch: Partial<RemoteSettings>): void {
  settingsStore.set({ ...settingsStore.get(), ...patch });
  if (!loaded) {
    early = { ...early, ...patch };
    return;
  }
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settingsStore.get())).catch(() => undefined);
}

/** The stored settings. Text that does not read gives the defaults: the next link then asks which layout to use (RC9). */
function parseSaved(raw: string | null): RemoteSettings {
  let value: unknown = null;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch {
    // A broken text would otherwise stop every later sync too.
  }
  if (typeof value !== 'object' || value === null) {
    return DEFAULTS;
  }
  const saved = value as Partial<Record<keyof RemoteSettings, unknown>>;
  /** A count or a time. Anything else counts as none: revision 0 asks which layout to use. */
  const whole = (stored: unknown) => (typeof stored === 'number' && Number.isSafeInteger(stored) && stored >= 0 ? stored : 0);
  const server = typeof saved.server === 'string' ? checkServer(saved.server) : null;
  return {
    enabled: saved.enabled === true,
    server: server ?? DEFAULT_SERVER,
    syncedRevision: whole(saved.syncedRevision),
    dirty: saved.dirty === true,
    editedAt: whole(saved.editedAt),
    syncedKey: typeof saved.syncedKey === 'string' ? saved.syncedKey : '',
    appsKey: typeof saved.appsKey === 'string' ? saved.appsKey : '',
    widgetsKey: typeof saved.widgetsKey === 'string' ? saved.widgetsKey : '',
    diagnostics: saved.diagnostics !== false,
    diagnosticsSeq: whole(saved.diagnosticsSeq),
  };
}

/** Runs `send` with a signal that ends its fetch after `CALL_LIMIT_MS`. */
async function limited<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CALL_LIMIT_MS);
  try {
    return await send(abort.signal);
  } catch (error) {
    throw abort.signal.aborted ? new Error(`The sync server did not answer in ${CALL_LIMIT_MS / 1000} seconds`) : error;
  } finally {
    clearTimeout(timer);
  }
}

function call(server: string, method: 'GET' | 'PUT', path: string, body?: unknown): Promise<{ status: number; value: Record<string, unknown> }> {
  return limited(signal => request(server, method, path, body, signal));
}

async function request(server: string, method: 'GET' | 'PUT', path: string, body: unknown, signal: AbortSignal): Promise<{ status: number; value: Record<string, unknown> }> {
  const response = await fetch(`${server}${path}`, {
    method,
    signal,
    credentials: 'include',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-florb-client': 'phone' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Without a valid Access session, Access answers with its login page (HTML), never with JSON.
  const type = response.headers.get('content-type') ?? '';
  if (response.status === 401 || response.status === 403 || !type.includes('application/json')) {
    throw new SignedOutError();
  }
  if (response.status === 413) {
    throw new Error('This layout is too large for the sync server, so it is only on this phone. Make a backup, or remove data of a site pane.');
  }
  const value = (await response.json()) as Record<string, unknown>;
  if (!response.ok && response.status !== 409) {
    throw new Error(typeof value.error === 'string' ? value.error : `HTTP ${response.status}`);
  }
  return { status: response.status, value };
}

/** The calls of one sync, all to the server that it started with. */
function http(server: string): RemoteCalls {
  return {
    async getConfig(): Promise<Stored | null> {
      const { value } = await call(server, 'GET', '/api/config');
      return value.current === null ? null : parseStored(value.current);
    },
    async putConfig(write: WriteRequest): Promise<WriteReply> {
      const { value } = await call(server, 'PUT', '/api/config', write);
      const outcome = value.outcome;
      if (outcome !== 'accepted' && outcome !== 'unchanged' && outcome !== 'rejected') {
        throw new Error('The server sent an unknown outcome');
      }
      return { outcome, current: parseStored(value.current) };
    },
    async putApps(list: ReadonlyArray<InstalledApp>): Promise<void> {
      await call(server, 'PUT', '/api/apps', { apps: list });
    },
    async putWidgets(report: WidgetsReport): Promise<void> {
      await call(server, 'PUT', '/api/widgets', report);
    },
    async putDiagnostics(lines: ReadonlyArray<DiagnosticLine>): Promise<void> {
      await call(server, 'PUT', '/api/diagnostics', { lines });
    },
  };
}

/** The phone's widget report, checked with the server's rules; null while the launcher does not run. */
async function readWidgets(): Promise<WidgetsReport | null> {
  const text = await Florb.widgetReport();
  return text === '' ? null : parseWidgets(JSON.parse(text) as unknown);
}

async function readDiagnostics(afterSeq: number): Promise<DiagnosticLine[]> {
  return parseDiagnostics({ lines: JSON.parse(await Florb.readDiagnostics(afterSeq)) as unknown });
}

let apps: ReadonlyArray<InstalledApp> | null = null;
let running: Promise<void> | null = null;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let live: LiveConnection | null = null;
/** A revision that the socket reported while a sync ran. That sync can be the write of this revision itself. */
let pushedRevision: number | null = null;
/** A sync was asked for while one ran: one more runs after it. */
let again = false;
/** Signed out, or waiting for the first-link choice: no poll and no socket (`pause`, `resume`). */
let paused = false;

const NOTES: Record<Exclude<SyncResult['kind'], 'choose'>, string> = { pushed: 'Sent the layout', pulled: 'Took the layout from the server', 'lost-conflict': 'A newer change on the server won; your version is in its history', 'up-to-date': 'Up to date', 'no-local-config': 'No layout yet' };

/**
 * The phone's layout for one sync. While `current` is false (Remote control off, or another server), a server layout
 * is never stored: it belongs to the old settings.
 */
function localSide(current: () => boolean): LocalSide {
  return {
    read: () => {
      const stored = readStoredConfig();
      return { config: stored.kind === 'ready' ? stored.config : null, generation: stored.generation };
    },
    apply: (config, base, edited) => (current() ? applyRemoteConfig(config, base, edited) : Promise.resolve('changed')),
    state: () => settingsStore.get(),
  };
}

/** True until the person turns Remote control off or names another server than `server`. */
function linkedTo(server: string): boolean {
  const now = settingsStore.get();
  return now.enabled && now.server === server;
}

async function runOnce(): Promise<void> {
  const start = settingsStore.get();
  if (!start.enabled) {
    statusStore.set({ kind: 'off' });
    return;
  }
  // The person may turn Remote control off or name another server while this sync runs: its results belong to the old
  // settings, so they are dropped, and the sync that the change asked for runs next.
  const current = () => linkedTo(start.server);
  const remote = http(start.server);
  statusStore.set({ kind: 'working' });
  try {
    const { state, result } = await syncConfig(remote, localSide(current));
    if (!current()) {
      return;
    }
    update(state);
    if (result.kind === 'choose') {
      // Nothing syncs until the person picks a layout: no poll, no socket (RC9).
      pause();
      statusStore.set({ kind: 'choose', online: result.online });
      return;
    }
    resume();
    if (apps !== null) {
      const appsKey = await syncApps(remote, apps, settingsStore.get().appsKey);
      if (!current()) {
        return;
      }
      update({ appsKey });
    }
    const widgets = await readWidgets();
    if (widgets !== null) {
      const widgetsKey = await syncWidgets(remote, widgets, settingsStore.get().widgetsKey);
      if (!current()) {
        return;
      }
      update({ widgetsKey });
    }
    if (settingsStore.get().diagnostics) {
      const diagnosticsSeq = await syncDiagnostics(remote, readDiagnostics, settingsStore.get().diagnosticsSeq);
      if (!current()) {
        return;
      }
      update({ diagnosticsSeq });
    }
    statusStore.set({ kind: 'synced', revision: state.syncedRevision, at: Date.now(), note: NOTES[result.kind] });
  } catch (error) {
    if (!current()) {
      return;
    }
    if (error instanceof SignedOutError) {
      // No poll and no socket until a sign-in, a new choice or the launcher in front again.
      pause();
      statusStore.set({ kind: 'signed-out' });
      return;
    }
    statusStore.set({ kind: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() });
  }
}

/**
 * Runs one sync now. While one runs, it runs one more after it, so a sync that is asked for then is never lost. Before
 * the stored settings load, the load starts the first sync; after a failed load, this loads them again.
 */
export function syncNow(): Promise<void> {
  if (!loaded) {
    load();
    return Promise.resolve();
  }
  if (running !== null) {
    again = true;
    return running;
  }
  running = runOnce().finally(() => {
    running = null;
    const pushed = pushedRevision;
    pushedRevision = null;
    const next = again || (pushed !== null && pushed !== settingsStore.get().syncedRevision);
    again = false;
    if (next) {
      syncNow();
    }
  });
  return running;
}

/** Signed out, or a first link that waits for the person's choice: the poll and the socket stop (`updateLive`). */
function pause(): void {
  paused = true;
  updateLive();
}

/** Something changed that can end a pause: a sign-in, a choice, new settings, or the launcher in front again. */
function resume(): void {
  if (paused) {
    paused = false;
    updateLive();
  }
}
/**
 * A status from the live socket. Only a revision that the phone does not have starts a sync, so the phone's own write
 * never comes back: its sync stores that revision first. The sync applies the layout through `applyRemoteConfig`, and the
 * native pager keeps every pane that did not change (`MainActivity.applyConfig`).
 */
function onLiveStatus(status: Status): void {
  liveStore.set(true);
  if (status.revision === settingsStore.get().syncedRevision) {
    return;
  }
  if (running !== null) {
    pushedRevision = status.revision;
    return;
  }
  syncNow();
}

/** Opens the live socket when Remote control is on, the launcher is in front and nothing pauses the sync, else closes it. */
function updateLive(): void {
  const wanted = loaded && settingsStore.get().enabled && AppState.currentState === 'active' && !paused;
  if (!wanted) {
    live?.close();
    live = null;
    liveStore.set(false);
    return;
  }
  if (live !== null) {
    return;
  }
  // React Native on Android sends the WebView cookies with the handshake (WebSocketModule `getCookie`), so the
  // Access cookie of the sign-in goes with it, like with `fetch`.
  live = connectLive(
    liveAddress(settingsStore.get().server, 'phone'),
    {
      onStatus: onLiveStatus,
      onDown: () => liveStore.set(false),
      onProblem: message => statusStore.set({ kind: 'error', message, at: Date.now() }),
    },
    address => new WebSocket(address) as unknown as SocketLike,
  );
}

/** Opens the socket again, for example for a new server address or a new sign-in. */
function restartLive(): void {
  live?.close();
  live = null;
  liveStore.set(false);
  updateLive();
}

let started = false;
let loading = false;

/** Loads the stored settings, then starts the first sync and the socket. */
function load(): void {
  if (loading) {
    return;
  }
  loading = true;
  AsyncStorage.getItem(STORAGE_KEY)
    .then(raw => {
      // A change before the load (a local layout change, R86) goes over the loaded settings; then they are saved.
      settingsStore.set({ ...parseSaved(raw), ...early });
      early = {};
      loaded = true;
      update({});
      syncNow();
      updateLive();
    })
    .catch(error => statusStore.set({ kind: 'error', message: `The sync settings did not load: ${String(error)}`, at: Date.now() }))
    .finally(() => {
      loading = false;
    });
}

/** Starts the remote control once per JavaScript runtime. Every launcher surface may call it. */
export function startRemote(): void {
  if (started) {
    return;
  }
  started = true;
  load();
  onLocalConfigChange(() => {
    update({ dirty: true, editedAt: Date.now() });
    if (changeTimer !== null) {
      clearTimeout(changeTimer);
    }
    changeTimer = setTimeout(() => {
      changeTimer = null;
      syncNow();
    }, AFTER_CHANGE_MS);
  });
  subscribeApps(state => {
    if (state.kind === 'ready') {
      apps = state.apps;
    }
  });
  AppState.addEventListener('change', next => {
    if (next === 'active') {
      paused = false;
      syncNow();
    }
    updateLive();
  });
  setInterval(() => {
    // A healthy socket reports changes of the server, not an answer that got lost: after an error the poll goes on.
    if (AppState.currentState === 'active' && !paused && (live?.connected() !== true || statusStore.get().kind === 'error')) {
      syncNow();
    }
  }, POLL_MS);
}

/** Turns the remote control on or off. On a first link to a server with another layout, the user then picks one. */
export function setRemoteEnabled(enabled: boolean): void {
  update({ enabled });
  paused = false;
  syncNow();
  updateLive();
}

/** Turns the upload of the diagnostic log on or off (docs/remote.md RC19). */
export function setDiagnosticsEnabled(diagnostics: boolean): void {
  update({ diagnostics });
  if (diagnostics) {
    syncNow();
  }
}

let choosing = false;

/** First link: the user picked a layout. The server keeps the online one in its history, the phone keeps its own (README R91). */
export async function chooseLayout(side: 'phone' | 'online'): Promise<void> {
  const status = statusStore.get();
  if (choosing) {
    // A second tap while the first one runs.
    return;
  }
  if (status.kind !== 'choose') {
    throw new Error('No layout choice is open');
  }
  const { server } = settingsStore.get();
  const current = () => linkedTo(server);
  choosing = true;
  try {
    const state = side === 'phone' ? choosePhone(status.online, Date.now()) : await chooseOnline(localSide(current), status.online);
    if (!current()) {
      return;
    }
    update(state);
  } catch (error) {
    // The poll goes on after an error, and the next sync asks again.
    resume();
    statusStore.set({ kind: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() });
    return;
  } finally {
    choosing = false;
  }
  resume();
  syncNow();
}

/** Returns false when the address is not https (or http on the phone itself). */
export function setRemoteServer(url: string): boolean {
  const server = checkServer(url);
  if (server === null) {
    return false;
  }
  update({ server, syncedRevision: 0, syncedKey: '', appsKey: '', widgetsKey: '', diagnosticsSeq: 0 });
  paused = false;
  syncNow();
  restartLive();
  return true;
}

/**
 * Opens the Access sign-in in the browser. The sync and the socket start again when the launcher comes back to the front.
 */
export function signIn(): void {
  Florb.openSignIn(settingsStore.get().server);
}

/** Ends the Access session of the server on this phone. The open socket closes too: it was opened with that session. */
export async function signOut(): Promise<void> {
  await limited(signal => fetch(`${settingsStore.get().server}/cdn-cgi/access/logout`, { credentials: 'include', signal })).catch(() => undefined);
  pause();
  statusStore.set({ kind: 'signed-out' });
}

export function useRemote(): { settings: RemoteSettings; status: RemoteStatus; live: boolean } {
  const settings = useSyncExternalStore(settingsStore.subscribe, settingsStore.get);
  const status = useSyncExternalStore(statusStore.subscribe, statusStore.get);
  const isLive = useSyncExternalStore(liveStore.subscribe, liveStore.get);
  return { settings, status, live: isLive };
}
