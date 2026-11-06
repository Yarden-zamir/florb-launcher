/**
 * One sync step of the phone, without side effects of its own: the caller gives the server calls and the local
 * configuration. src/remote/runtime.ts runs it; __tests__/remote.test.ts checks it.
 */
import type { Config } from '../config';
import type { InstalledApp, Stored, WriteRequest } from './protocol';

export type SyncState = {
  /** The server revision that the local configuration matches. 0 before the first sync. */
  readonly syncedRevision: number;
  /** True when the local configuration has changes that the server does not have yet. */
  readonly dirty: boolean;
  /** When the newest local change happened, in ms since 1970. */
  readonly editedAt: number;
};

export type WriteReply = { readonly outcome: 'accepted' | 'unchanged' | 'rejected'; readonly current: Stored };

export type RemoteCalls = {
  getConfig(): Promise<Stored | null>;
  putConfig(write: WriteRequest): Promise<WriteReply>;
  putApps(apps: ReadonlyArray<InstalledApp>): Promise<void>;
};

export type LocalSide = {
  /** The local configuration, or null while there is none that can be read. */
  config(): Config | null;
  /** Stores a configuration from the server. Throws when the launcher refuses it; the old one then stays. */
  apply(config: Config): void;
  /** The current sync state. It changes while a call is open when the user changes the layout. */
  state(): SyncState;
};

export type SyncResult =
  | { readonly kind: 'pushed'; readonly revision: number }
  | { readonly kind: 'pulled'; readonly revision: number }
  | { readonly kind: 'lost-conflict'; readonly revision: number }
  | { readonly kind: 'up-to-date'; readonly revision: number }
  | { readonly kind: 'no-local-config' };

/**
 * Sends the local changes, or takes the server's changes. Returns the new state; the caller stores it.
 * - Local changes go up first. The server decides a conflict (src/remote/protocol.ts `decideWrite`). When the phone
 *   loses, it applies the server version, and the server keeps the phone version in its history.
 * - Without local changes, a newer server revision replaces the local configuration.
 * - A change that the user makes while a call is open stays dirty and goes up on the next step.
 */
export async function syncConfig(remote: RemoteCalls, local: LocalSide): Promise<{ state: SyncState; result: SyncResult }> {
  const config = local.config();
  const start = local.state();
  if (config === null) {
    return { state: start, result: { kind: 'no-local-config' } };
  }
  const changedSinceStart = () => local.state().editedAt !== start.editedAt;

  if (start.dirty) {
    const reply = await remote.putConfig({ baseRevision: start.syncedRevision, editedAt: start.editedAt, client: 'phone', config });
    const revision = reply.current.revision;
    if (reply.outcome !== 'rejected') {
      return { state: { ...local.state(), syncedRevision: revision, dirty: changedSinceStart() }, result: { kind: 'pushed', revision } };
    }
    if (changedSinceStart()) {
      // The user changed the layout again after the lost version. That change is newer: it goes up next.
      return { state: { ...local.state(), syncedRevision: revision }, result: { kind: 'lost-conflict', revision } };
    }
    local.apply(reply.current.config);
    return { state: { ...start, syncedRevision: revision, dirty: false }, result: { kind: 'lost-conflict', revision } };
  }

  const current = await remote.getConfig();
  if (current === null) {
    // The server is empty: the first sync uploads the phone layout.
    const reply = await remote.putConfig({ baseRevision: 0, editedAt: start.editedAt, client: 'phone', config });
    return { state: { ...local.state(), syncedRevision: reply.current.revision, dirty: changedSinceStart() }, result: { kind: 'pushed', revision: reply.current.revision } };
  }
  if (current.revision === start.syncedRevision || changedSinceStart()) {
    return { state: local.state(), result: { kind: 'up-to-date', revision: start.syncedRevision } };
  }
  local.apply(current.config);
  return { state: { ...start, syncedRevision: current.revision }, result: { kind: 'pulled', revision: current.revision } };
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
