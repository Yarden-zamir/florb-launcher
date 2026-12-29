/**
 * One sync step of the phone, without side effects of its own: the caller gives the server calls and the local
 * configuration. src/remote/runtime.ts runs it; __tests__/remote.test.ts checks it.
 */
import type { Config } from '../config';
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
   * `layoutKey` of the server layout at `syncedRevision`, '' when not known (up to Florb 4.4). A phone layout with
   * another key has a change that never reached `dirty`: the app stopped, or JavaScript did not run yet, when a page
   * wrote it.
   */
  readonly syncedKey: string;
};

export type WriteReply = { readonly outcome: 'accepted' | 'unchanged' | 'rejected'; readonly current: Stored };

export type RemoteCalls = {
  getConfig(): Promise<Stored | null>;
  putConfig(write: WriteRequest): Promise<WriteReply>;
  putApps(apps: ReadonlyArray<InstalledApp>): Promise<void>;
  putWidgets(report: WidgetsReport): Promise<void>;
  putDiagnostics(lines: ReadonlyArray<DiagnosticLine>): Promise<void>;
};

export type LocalSide = {
  /** The stored layout now (null while there is none that can be read), with its native generation (README R88). */
  read(): { config: Config | null; generation: number };
  /**
   * Stores a configuration from the server when the stored layout is still the generation `base`. Answers `changed`
   * when a local change came first: nothing is stored, and that change goes up next (RC7). Throws when the launcher
   * refuses it; the old one then stays. `edited`: the phone layout has edits that lost, or the server never had it, so
   * its copy (README R89) has a place apart from those of ordinary updates.
   */
  apply(config: Config, base: number, edited: boolean): Promise<'stored' | 'changed'>;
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

/** Tells two layouts apart. */
export function layoutKey(config: Config): string {
  return textHash(JSON.stringify(config));
}

/**
 * Sends the local changes, or takes the server's changes. Returns the new sync state (only its fields: `syncFields`);
 * the caller stores it.
 * - Local changes go up first. The server decides a conflict (src/remote/protocol.ts `decideWrite`). When the phone
 *   loses, it applies the server version, and the server keeps the phone version in its history. Every upload does
 *   this, also the first one to an empty server.
 * - Without local changes, a newer server revision replaces the local configuration. A layout that differs from the last
 *   synced one (`syncedKey`) counts as a local change, so it goes up first.
 * - Whatever replaces the layout, the native side first keeps a copy of it on the phone (README R89, LayoutCopies.kt).
 * - A change that the user makes while a call is open stays dirty and goes up on the next step.
 * - Without a local configuration that the phone can read, the server's configuration replaces it.
 * - A server version is stored only when the phone layout is still the one that the step read (README R88), so a
 *   change on the phone during the step stays and goes up next.
 * - First link (syncedRevision 0): an empty server gets the phone layout. A server with another layout returns
 *   `choose`, and the step changes nothing until the user picks a side.
 */
export async function syncConfig(remote: RemoteCalls, local: LocalSide): Promise<{ state: SyncState; result: SyncResult }> {
  const { config, generation } = local.read();
  const start = syncFields(local.state());
  const now = () => syncFields(local.state());
  if (config === null) {
    // The phone has no layout that it can read, for example one of an older version: take the server's layout.
    const online = await remote.getConfig();
    if (online === null) {
      return { state: now(), result: { kind: 'no-local-config' } };
    }
    if ((await local.apply(online.config, generation, true)) === 'changed') {
      // The phone got a layout during the call (the starting layout, a restore): it stays, and the next step links it.
      return { state: { ...now(), dirty: true }, result: { kind: 'up-to-date', revision: start.syncedRevision } };
    }
    return { state: { ...now(), syncedRevision: online.revision, dirty: false, syncedKey: layoutKey(online.config) }, result: { kind: 'pulled', revision: online.revision } };
  }
  const key = layoutKey(config);
  const changedSinceStart = () => local.state().editedAt !== start.editedAt;

  /**
   * Sends the phone layout from `baseRevision`. A lost conflict (RC3) applies the server version, unless a change on the
   * phone came after the read: that change is newer and goes up next (RC7).
   */
  const push = async (baseRevision: number): Promise<{ state: SyncState; result: SyncResult }> => {
    const reply = await remote.putConfig({ baseRevision, editedAt: start.editedAt, client: 'phone', config });
    const revision = reply.current.revision;
    if (reply.outcome !== 'rejected') {
      return { state: { ...now(), syncedRevision: revision, dirty: changedSinceStart(), syncedKey: key }, result: { kind: 'pushed', revision } };
    }
    const syncedKey = layoutKey(reply.current.config);
    if (changedSinceStart() || (await local.apply(reply.current.config, generation, true)) === 'changed') {
      return { state: { ...now(), syncedRevision: revision, dirty: true, syncedKey }, result: { kind: 'lost-conflict', revision } };
    }
    return { state: { ...now(), syncedRevision: revision, dirty: changedSinceStart(), syncedKey }, result: { kind: 'lost-conflict', revision } };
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
    return { state: { ...now(), syncedRevision: online.revision, dirty: changedSinceStart(), syncedKey: key }, result: { kind: 'up-to-date', revision: online.revision } };
  }

  if (start.dirty || start.syncedKey !== key) {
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
  if ((await local.apply(current.config, generation, false)) === 'changed') {
    return { state: { ...now(), dirty: true }, result: { kind: 'up-to-date', revision: start.syncedRevision } };
  }
  return { state: { ...now(), syncedRevision: current.revision, syncedKey: layoutKey(current.config) }, result: { kind: 'pulled', revision: current.revision } };
}

/** First link, "Use this phone's layout": a new edit on top of the online revision, so it replaces that one. */
export function choosePhone(online: Stored, now: number): SyncState {
  return { syncedRevision: online.revision, dirty: true, editedAt: now, syncedKey: layoutKey(online.config) };
}

/**
 * First link, "Use the online layout": stores the online layout. The phone layout stays on the phone as an earlier layout
 * (README R89); nothing goes up, so a lost answer cannot make it the online one. Throws when the launcher refuses it, or when a change
 * on the phone came during the write (the person picks again).
 */
export async function chooseOnline(local: LocalSide, online: Stored): Promise<SyncState> {
  if ((await local.apply(online.config, local.read().generation, true)) === 'changed') {
    throw new Error('The layout on this phone changed just now. Pick a layout again.');
  }
  return { ...syncFields(local.state()), syncedRevision: online.revision, dirty: false, syncedKey: layoutKey(online.config) };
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
