/**
 * One sync step of the phone, without side effects of its own: the caller gives the server calls and the local
 * configuration. src/remote/runtime.ts runs it; __tests__/remote.test.ts checks it.
 */
import { validateConfig, type Config } from '../config';
import { textHash } from '../../web/launcher/src/widget';
import { DIAGNOSTICS_PER_UPLOAD, sameConfig, type DiagnosticLine, type InstalledApp, type Stored, type WidgetsReport, type WriteRequest } from './protocol';

export type SyncState = {
  /** The server revision that the local configuration matches. 0 before the first sync. */
  readonly syncedRevision: number;
  /** True when the local configuration has changes that the server does not have yet. */
  readonly dirty: boolean;
  /** When the newest local change happened, in ms since 1970. */
  readonly editedAt: number;
  /**
   * `layoutKey` of the server layout at `syncedRevision`, '' when not known. A phone layout with another key has a
   * change that never reached `dirty`: the app stopped, or JavaScript did not run yet, when a page wrote it.
   */
  readonly syncedKey: string;
};

export type WriteReply = { readonly outcome: 'accepted' | 'unchanged' | 'rejected'; readonly current: Stored; readonly keptId: string | null };

export type RemoteCalls = {
  getConfig(): Promise<Stored | null>;
  putConfig(write: WriteRequest): Promise<WriteReply>;
  /** Keeps a layout text that the phone cannot read in the history of the server. */
  putUnreadable(text: string): Promise<void>;
  putApps(apps: ReadonlyArray<InstalledApp>): Promise<void>;
  putWidgets(report: WidgetsReport): Promise<void>;
  putDiagnostics(lines: ReadonlyArray<DiagnosticLine>): Promise<void>;
};

export type LocalSide = {
  /**
   * The stored layout now, with its native generation (README R88). `config` is null while there is none that can be
   * read; `unreadable` is then its text, or '' without a layout.
   */
  read(): { config: Config | null; unreadable: string; generation: number };
  /**
   * Stores a configuration from the server when the stored layout is still the generation `base`. Answers `changed`
   * when a local change came first: nothing is stored, and that change goes up next (RC7). Throws when the launcher
   * refuses it; the old one then stays.
   */
  apply(config: Config, base: number): Promise<'stored' | 'changed'>;
  /** The current sync state. It changes while a call is open when the user changes the layout. */
  state(): SyncState;
};

export type SyncResult =
  | { readonly kind: 'pushed'; readonly revision: number }
  | { readonly kind: 'pulled'; readonly revision: number }
  | { readonly kind: 'lost-conflict'; readonly revision: number }
  | { readonly kind: 'up-to-date'; readonly revision: number }
  /** First link: the server has another layout. The user picks one (`choosePhone` or `chooseOnline`); nothing changed. */
  | { readonly kind: 'choose'; readonly online: Stored }
  | { readonly kind: 'no-local-config' };

/** Only the fields of the sync state, so a sync result never brings back other settings of an older moment. */
export function syncFields(state: SyncState): SyncState {
  return { syncedRevision: state.syncedRevision, dirty: state.dirty, editedAt: state.editedAt, syncedKey: state.syncedKey };
}

/** Tells two layouts apart: two hashes of 31 bits. `validateConfig` output has a fixed key order. */
export function layoutKey(config: Config): string {
  const text = JSON.stringify(validateConfig(config));
  const hash = (factor: number) => {
    let value = 7;
    for (let index = 0; index < text.length; index += 1) {
      value = (value * factor + text.charCodeAt(index)) % 2_147_483_647;
    }
    return value.toString(36);
  };
  return `${hash(31)}.${hash(65_599)}`;
}

/** Stops the sync when the server names no copy of the layout that it did not take: the phone then replaces nothing. */
function checkCopy(reply: WriteReply): void {
  if (reply.outcome === 'rejected' && reply.keptId === null) {
    throw new Error('The server kept no copy of the layout of this phone, so nothing changed');
  }
}

/** The state after the phone and the server got in step. */
function inStep(state: SyncState, server: Pick<Stored, 'revision' | 'config'>, dirty = false): SyncState {
  return { ...syncFields(state), syncedRevision: server.revision, syncedKey: layoutKey(server.config), dirty };
}

/**
 * Sends the local changes, or takes the server's changes. Returns the new sync state (only its fields: `syncFields`);
 * the caller stores it.
 * - Local changes go up first. The server decides a conflict (src/remote/protocol.ts `decideWrite`). When the phone
 *   loses, it applies the server version, and the server keeps the phone version in its history. Every upload does
 *   this, also the first one to an empty server.
 * - Without local changes, a newer server revision replaces the local configuration. A layout that differs from the last
 *   synced one (`syncedKey`) counts as a local change, so the server gets it before anything replaces it.
 * - A change that the user makes while a call is open stays dirty and goes up on the next step.
 * - Without a local configuration that the phone can read, the server's configuration replaces it. The server first
 *   keeps the text that the phone could not read (RC12).
 * - A server version is stored only when the phone layout is still the one that the step read (README R88), so a
 *   change on the phone during the step stays and goes up next.
 * - First link (syncedRevision 0): an empty server gets the phone layout. A server with another layout returns
 *   `choose`, and the step changes nothing until the user picks a side.
 */
export async function syncConfig(remote: RemoteCalls, local: LocalSide): Promise<{ state: SyncState; result: SyncResult }> {
  const { config, unreadable, generation } = local.read();
  const start = syncFields(local.state());
  const now = () => syncFields(local.state());
  if (config === null) {
    // The phone has no layout that it can read, for example one of an older version: take the server's layout.
    const online = await remote.getConfig();
    if (online === null) {
      return { state: now(), result: { kind: 'no-local-config' } };
    }
    if (unreadable !== '') {
      await remote.putUnreadable(unreadable);
    }
    if ((await local.apply(online.config, generation)) === 'changed') {
      // The phone got a layout during the call (the starting layout, a restore): it stays, and the next step links it.
      return { state: { ...now(), dirty: true }, result: { kind: 'up-to-date', revision: start.syncedRevision } };
    }
    return { state: inStep(now(), online), result: { kind: 'pulled', revision: online.revision } };
  }
  const changedSinceStart = () => local.state().editedAt !== start.editedAt;

  /**
   * Sends the phone layout from `baseRevision`. A lost conflict (RC3) applies the server version, unless a change on the
   * phone came after the read: that change is newer and goes up next (RC7).
   */
  const push = async (baseRevision: number): Promise<{ state: SyncState; result: SyncResult }> => {
    const reply = await remote.putConfig({ baseRevision, editedAt: start.editedAt, client: 'phone', config });
    const revision = reply.current.revision;
    if (reply.outcome !== 'rejected') {
      return { state: inStep(now(), reply.current, changedSinceStart()), result: { kind: 'pushed', revision } };
    }
    checkCopy(reply);
    const kept = changedSinceStart() || (await local.apply(reply.current.config, generation)) === 'changed';
    return { state: inStep(now(), reply.current, kept || changedSinceStart()), result: { kind: 'lost-conflict', revision } };
  };

  if (start.syncedRevision === 0) {
    const online = await remote.getConfig();
    if (online === null) {
      // The server is empty: the first sync uploads the phone layout.
      return push(0);
    }
    if (!sameConfig(online.config, config)) {
      return { state: now(), result: { kind: 'choose', online } };
    }
    return { state: inStep(now(), online, changedSinceStart()), result: { kind: 'up-to-date', revision: online.revision } };
  }

  if (start.dirty || start.syncedKey !== layoutKey(config)) {
    return push(start.syncedRevision);
  }

  const current = await remote.getConfig();
  if (current === null) {
    // The server lost its data after a link: the phone layout fills it again.
    return push(0);
  }
  if (current.revision === start.syncedRevision || changedSinceStart()) {
    return { state: now(), result: { kind: 'up-to-date', revision: start.syncedRevision } };
  }
  if ((await local.apply(current.config, generation)) === 'changed') {
    return { state: { ...now(), dirty: true }, result: { kind: 'up-to-date', revision: start.syncedRevision } };
  }
  return { state: inStep(now(), current, changedSinceStart()), result: { kind: 'pulled', revision: current.revision } };
}

/** First link, "Use this phone's layout": a new edit on top of the online revision, so it replaces that one. */
export function choosePhone(online: Stored, now: number): SyncState {
  return { syncedRevision: online.revision, dirty: true, editedAt: now, syncedKey: layoutKey(online.config) };
}

/**
 * First link, "Use the online layout": the phone layout goes to the history of the server, then the phone stores the
 * online layout. Throws when a call fails, when the launcher refuses the layout, or when a change on the phone came
 * during the calls (the person picks again).
 */
export async function chooseOnline(remote: RemoteCalls, local: LocalSide, online: Stored, now: number): Promise<SyncState> {
  const { config, unreadable, generation } = local.read();
  let current = online;
  if (config !== null) {
    // An edit older than the online one loses the conflict rule on purpose, so the server only keeps it.
    const editedAt = Math.max(0, Math.min(local.state().editedAt, online.editedAt - 1));
    const reply = await remote.putConfig({ baseRevision: 0, editedAt, client: 'phone', config });
    checkCopy(reply);
    current = reply.current;
    if (reply.outcome === 'accepted') {
      // It won all the same (an online edit at time 0): put the online layout back on top.
      current = (await remote.putConfig({ baseRevision: current.revision, editedAt: now, client: 'phone', config: online.config })).current;
    }
  } else if (unreadable !== '') {
    await remote.putUnreadable(unreadable);
  }
  if ((await local.apply(current.config, generation)) === 'changed') {
    throw new Error('The layout on this phone changed just now. Pick a layout again.');
  }
  return inStep(local.state(), current);
}

/** A stable key of the app list, so the phone uploads it only after it changes. */
export function appsKey(apps: ReadonlyArray<InstalledApp>): string {
  return JSON.stringify(
    [...apps].sort((a, b) => (a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0)).map(app => [app.packageName, app.label]),
  );
}

/** Uploads the app list when it changed since `lastKey`. Returns the key of what the server has now. */
export async function syncApps(remote: RemoteCalls, apps: ReadonlyArray<InstalledApp>, lastKey: string): Promise<string> {
  const key = appsKey(apps);
  if (key !== lastKey) {
    await remote.putApps(apps.map(app => ({ label: app.label, packageName: app.packageName })));
  }
  return key;
}

/**
 * Uploads the widget report (README R73) when it changed since `lastKey`. Returns the key of what the server has now.
 * The phone builds the report in a fixed order (Android's provider list, then the panes), so the same report gives the
 * same key.
 */
export async function syncWidgets(remote: RemoteCalls, report: WidgetsReport, lastKey: string): Promise<string> {
  const key = textHash(JSON.stringify(report));
  if (key !== lastKey) {
    await remote.putWidgets(report);
  }
  return key;
}

/** The server address: https, or http on the phone itself for a local test server. */
export function checkServer(url: string): string | null {
  let trimmed = url.trim();
  while (trimmed.endsWith('/')) {
    trimmed = trimmed.slice(0, -1);
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://') && trimmed.length > 'https://'.length) {
    return trimmed;
  }
  if (lower.startsWith('http://localhost:') || lower.startsWith('http://127.0.0.1:')) {
    return trimmed;
  }
  return null;
}

/**
 * Sends the diagnostic lines after `lastSeq` (docs/remote.md RC19), in uploads of at most `DIAGNOSTICS_PER_UPLOAD`
 * lines. Returns the newest line that the server has. `read` answers all lines when `lastSeq` is past the phone's
 * newest line (the log started again).
 */
export async function syncDiagnostics(remote: RemoteCalls, read: (afterSeq: number) => Promise<ReadonlyArray<DiagnosticLine>>, lastSeq: number): Promise<number> {
  const lines = await read(lastSeq);
  let sent = lastSeq;
  for (let start = 0; start < lines.length; start += DIAGNOSTICS_PER_UPLOAD) {
    const part = lines.slice(start, start + DIAGNOSTICS_PER_UPLOAD);
    await remote.putDiagnostics(part);
    sent = part[part.length - 1].seq;
  }
  return sent;
}
