/**
 * Takes the tiles of uninstalled apps out of the layout (README R86, web/launcher/src/goneApps.ts). It runs from
 * src/goneAppsRuntime.ts.
 *
 * When: after each load of the app list (an install, a removal or an update, and the first load after a start) and
 * after each change of the layout. So an app that left while Florb did not run goes at the next start.
 *
 * What is gone: the app of a tile that is not in a loaded app list with apps in it, and that the person uninstalled
 * (`uninstalledApps`; android/…/florb/apps/Uninstalls.kt has the rules, where every doubt is a no). So an update, a
 * focus mode, a locked profile, a list that loads or failed, and an empty list remove nothing.
 *
 * How: one write of the keys that change, on the phone's UI thread, only when each key still holds the value that the
 * change started from (`changeLauncherData`). When a page wrote one of the keys in between, the page's write stays and
 * the change starts again from the new data. The write is an ordinary local change: it syncs, and the server keeps the
 * version before it in its history (docs/remote.md RC3, RC4).
 */
import { layoutApps, withoutApps, type DataChange } from '../web/launcher/src/goneApps';
import type { Json } from '../web/launcher/src/protocol';
import type { AppsState } from './store';

/** `stored`: the change is in the layout. `changed`: a key changed since the read, so nothing was written. `none`: no layout. */
export type WriteResult = 'stored' | 'changed' | 'none';

export type GoneNative = {
  /** The names of `names` whose app the person uninstalled. */
  readonly missing: (names: ReadonlyArray<string>) => Promise<ReadonlyArray<string>>;
  /** The stored launcher data now, or null when there is no layout yet. */
  readonly read: () => Readonly<Record<string, Json>> | null;
  readonly write: (change: DataChange) => Promise<WriteResult>;
};

/** Writes that lose to a page's write before the change gives up until the next trigger. */
const ATTEMPTS = 3;

/**
 * The apps of tiles to ask Android about: not in the app list, and not known as installed for this list (`installed`).
 * None while the list loads, after a failed load, and for an empty list.
 */
export function appsToCheck(apps: AppsState, data: Readonly<Record<string, Json>>, installed: ReadonlySet<string>): string[] {
  if (apps.kind !== 'ready' || apps.apps.length === 0) {
    return [];
  }
  const listed = new Set(apps.apps.map(app => app.packageName));
  return [...layoutApps(data)].filter(name => !listed.has(name) && !installed.has(name)).sort();
}

/** The check, with the phone's calls as arguments for the tests. Checks run one after another. */
export function createGoneApps(native: GoneNative): (apps: AppsState) => Promise<void> {
  // Apps of tiles that Android has, but that are not in the list (a disabled app): asked once per app list.
  let installed: { readonly apps: AppsState | null; readonly names: Set<string> } = { apps: null, names: new Set() };

  async function run(apps: AppsState): Promise<void> {
    const data = native.read();
    if (data === null) {
      return;
    }
    if (installed.apps !== apps) {
      installed = { apps, names: new Set() };
    }
    const names = appsToCheck(apps, data, installed.names);
    if (names.length === 0) {
      return;
    }
    const missing = new Set(await native.missing(names));
    const gone = new Set(names.filter(name => missing.has(name)));
    names.filter(name => !gone.has(name)).forEach(name => installed.names.add(name));
    if (gone.size === 0) {
      return;
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const current = native.read();
      const change = current === null ? null : withoutApps(current, gone);
      if (change === null || (await native.write(change)) !== 'changed') {
        return;
      }
    }
  }

  let chain: Promise<void> = Promise.resolve();
  let queued = false;
  let latest: AppsState = { kind: 'loading' };
  return apps => {
    latest = apps;
    if (!queued) {
      queued = true;
      chain = chain
        .then(() => {
          queued = false;
          return run(latest);
        })
        // A failed check changes nothing; the next app list or layout change checks again.
        .catch(problem => console.warn('Florb: the check of uninstalled apps failed', problem));
    }
    return chain;
  };
}
