/**
 * Runs the remote control on the phone: it syncs the configuration and the app list with the sync server
 * (docs/remote.md) when the launcher comes to the front, every minute while it is in front, and a few seconds after
 * a local change.
 *
 * Sign-in: Cloudflare Access guards the server. "Sign in" opens the server in a WebView (SignInActivity.kt). The
 * Access cookie lands in the WebView cookie store, and React Native's fetch on Android uses that same store
 * (ForwardingCookieHandler) when `credentials` is `include`. So the phone holds no secret of its own.
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Florb from '../../specs/NativeFlorb';
import { createStore, getConfigState, onLocalConfigChange, saveConfig, subscribeApps } from '../store';
import { parseDiagnostics, parseStored, parseWidgets, type DiagnosticLine, type InstalledApp, type Stored, type WidgetsReport, type WriteRequest } from './protocol';
import { checkServer, chooseOnline, choosePhone, syncApps, syncConfig, syncDiagnostics, syncWidgets, type LocalSide, type RemoteCalls, type SyncResult, type SyncState, type WriteReply } from './sync';

export const DEFAULT_SERVER = 'https://florb-sync.yarden-zamir.com';

/**
 * Known limit: the phone asks the server every minute while the launcher is in front; the server cannot push.
 * Revisit if a change from an agent must show faster, with a WebSocket on the Durable Object.
 */
const POLL_MS = 60_000;
const AFTER_CHANGE_MS = 3_000;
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

const DEFAULTS: RemoteSettings = { enabled: false, server: DEFAULT_SERVER, syncedRevision: 0, dirty: false, editedAt: 0, appsKey: '', widgetsKey: '', diagnostics: true, diagnosticsSeq: 0 };

const settingsStore = createStore<RemoteSettings>(DEFAULTS);
const statusStore = createStore<RemoteStatus>({ kind: 'off' });

class SignedOutError extends Error {}

function update(patch: Partial<RemoteSettings>): void {
  settingsStore.set({ ...settingsStore.get(), ...patch });
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settingsStore.get())).catch(() => undefined);
}

function parseSaved(raw: string | null): RemoteSettings {
  if (raw === null) {
    return DEFAULTS;
  }
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null) {
    return DEFAULTS;
  }
  const saved = value as Partial<Record<keyof RemoteSettings, unknown>>;
  const server = typeof saved.server === 'string' ? checkServer(saved.server) : null;
  return {
    enabled: saved.enabled === true,
    server: server ?? DEFAULT_SERVER,
    syncedRevision: typeof saved.syncedRevision === 'number' ? saved.syncedRevision : 0,
    dirty: saved.dirty === true,
    editedAt: typeof saved.editedAt === 'number' ? saved.editedAt : 0,
    appsKey: typeof saved.appsKey === 'string' ? saved.appsKey : '',
    widgetsKey: typeof saved.widgetsKey === 'string' ? saved.widgetsKey : '',
    diagnostics: saved.diagnostics !== false,
    diagnosticsSeq: typeof saved.diagnosticsSeq === 'number' ? saved.diagnosticsSeq : 0,
  };
}

async function call(method: 'GET' | 'PUT', path: string, body?: unknown): Promise<{ status: number; value: Record<string, unknown> }> {
  const response = await fetch(`${settingsStore.get().server}${path}`, {
    method,
    credentials: 'include',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-florb-client': 'phone' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Without a valid Access session, Access answers with its login page (HTML), never with JSON.
  const type = response.headers.get('content-type') ?? '';
  if (response.status === 401 || response.status === 403 || !type.includes('application/json')) {
    throw new SignedOutError();
  }
  const value = (await response.json()) as Record<string, unknown>;
  if (!response.ok && response.status !== 409) {
    throw new Error(typeof value.error === 'string' ? value.error : `HTTP ${response.status}`);
  }
  return { status: response.status, value };
}

const http: RemoteCalls = {
  async getConfig(): Promise<Stored | null> {
    const { value } = await call('GET', '/api/config');
    return value.current === null ? null : parseStored(value.current);
  },
  async putConfig(write: WriteRequest): Promise<WriteReply> {
    const { value } = await call('PUT', '/api/config', write);
    const outcome = value.outcome;
    if (outcome !== 'accepted' && outcome !== 'unchanged' && outcome !== 'rejected') {
      throw new Error('The server sent an unknown outcome');
    }
    return { outcome, current: parseStored(value.current) };
  },
  async putApps(apps: ReadonlyArray<InstalledApp>): Promise<void> {
    await call('PUT', '/api/apps', { apps });
  },
  async putWidgets(report: WidgetsReport): Promise<void> {
    await call('PUT', '/api/widgets', report);
  },
  async putDiagnostics(lines: ReadonlyArray<DiagnosticLine>): Promise<void> {
    await call('PUT', '/api/diagnostics', { lines });
  },
};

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

const NOTES: Record<Exclude<SyncResult['kind'], 'choose'>, string> = { pushed: 'Sent the layout', pulled: 'Took the layout from the server', 'lost-conflict': 'A newer change on the server won; your version is in its history', 'up-to-date': 'Up to date', 'no-local-config': 'No layout yet' };

const localSide: LocalSide = {
  config: () => {
    const configState = getConfigState();
    return configState.kind === 'ready' ? configState.config : null;
  },
  apply: config => saveConfig(config, 'remote'),
  state: () => settingsStore.get(),
};

async function runOnce(): Promise<void> {
  if (!settingsStore.get().enabled) {
    statusStore.set({ kind: 'off' });
    return;
  }
  statusStore.set({ kind: 'working' });
  try {
    const { state, result } = await syncConfig(http, localSide);
    update(state);
    if (result.kind === 'choose') {
      statusStore.set({ kind: 'choose', online: result.online });
      return;
    }
    if (apps !== null) {
      update({ appsKey: await syncApps(http, apps, settingsStore.get().appsKey) });
    }
    const widgets = await readWidgets();
    if (widgets !== null) {
      update({ widgetsKey: await syncWidgets(http, widgets, settingsStore.get().widgetsKey) });
    }
    if (settingsStore.get().diagnostics) {
      update({ diagnosticsSeq: await syncDiagnostics(http, readDiagnostics, settingsStore.get().diagnosticsSeq) });
    }
    statusStore.set({ kind: 'synced', revision: state.syncedRevision, at: Date.now(), note: NOTES[result.kind] });
  } catch (error) {
    if (error instanceof SignedOutError) {
      statusStore.set({ kind: 'signed-out' });
      return;
    }
    statusStore.set({ kind: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() });
  }
}

/** Runs one sync now. A sync that already runs is not started twice. */
export function syncNow(): Promise<void> {
  if (running === null) {
    running = runOnce().finally(() => {
      running = null;
    });
  }
  return running;
}

let started = false;

/** Starts the remote control once per JavaScript runtime. Every launcher surface may call it. */
export function startRemote(): void {
  if (started) {
    return;
  }
  started = true;
  AsyncStorage.getItem(STORAGE_KEY)
    .then(raw => {
      settingsStore.set(parseSaved(raw));
      syncNow();
    })
    .catch(error => statusStore.set({ kind: 'error', message: `The sync settings did not load: ${String(error)}`, at: Date.now() }));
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
      syncNow();
    }
  });
  setInterval(() => {
    if (AppState.currentState === 'active') {
      syncNow();
    }
  }, POLL_MS);
}

/** Turns the remote control on or off. On a first link to a server with another layout, the user then picks one. */
export function setRemoteEnabled(enabled: boolean): void {
  update({ enabled });
  syncNow();
}

/** Turns the upload of the diagnostic log on or off (docs/remote.md RC19). */
export function setDiagnosticsEnabled(diagnostics: boolean): void {
  update({ diagnostics });
  if (diagnostics) {
    syncNow();
  }
}

/** First link: the user picked a layout. "phone" replaces the online one (the server keeps it in its history). */
export function chooseLayout(side: 'phone' | 'online'): void {
  const status = statusStore.get();
  if (status.kind !== 'choose') {
    throw new Error('No layout choice is open');
  }
  try {
    update(side === 'phone' ? choosePhone(settingsStore.get(), status.online, Date.now()) : chooseOnline(localSide, status.online));
  } catch (error) {
    statusStore.set({ kind: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() });
    return;
  }
  syncNow();
}

/** Returns false when the address is not https (or http on the phone itself). */
export function setRemoteServer(url: string): boolean {
  const server = checkServer(url);
  if (server === null) {
    return false;
  }
  update({ server, syncedRevision: 0, appsKey: '', widgetsKey: '', diagnosticsSeq: 0 });
  syncNow();
  return true;
}

/** Opens the Access sign-in in a WebView. The sync runs again when the launcher comes back to the front. */
export function signIn(): void {
  Florb.openSignIn(`${settingsStore.get().server}/signed-in`);
}

/** Ends the Access session of the server on this phone. */
export async function signOut(): Promise<void> {
  await fetch(`${settingsStore.get().server}/cdn-cgi/access/logout`, { credentials: 'include' }).catch(() => undefined);
  statusStore.set({ kind: 'signed-out' });
}

export function useRemote(): { settings: RemoteSettings; status: RemoteStatus } {
  const settings = useSyncExternalStore(settingsStore.subscribe, settingsStore.get);
  const status = useSyncExternalStore(statusStore.subscribe, statusStore.get);
  return { settings, status };
}
