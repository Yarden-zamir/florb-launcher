export type LauncherApp = {
  readonly label: string;
  /**
   * The app's key: its package name, with a suffix for an app of another profile or for a second launcher screen of an
   * app (android/…/florb/apps/AppKey.kt). The layout stores it.
   */
  readonly packageName: string;
  /** `file://` address of a PNG, or ''. The file never changes: a new icon has a new address. */
  readonly icon: string;
  /** Milliseconds since 1970 of the last update. */
  readonly updated?: number;
  /** An app of Android's private space. Its name never leaves the phone (`shareableApps`). */
  readonly private?: true;
};

/** Keeps only entries with the fields the UI needs. Drops duplicates by key. */
export function toLauncherApps(raw: ReadonlyArray<unknown>): LauncherApp[] {
  const seen = new Set<string>();
  const apps: LauncherApp[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const { label, packageName, icon, updated, private: isPrivate } = entry as Record<string, unknown>;
    if (typeof packageName !== 'string' || packageName === '' || seen.has(packageName)) {
      continue;
    }
    seen.add(packageName);
    apps.push({
      label: typeof label === 'string' && label !== '' ? label : packageName,
      packageName,
      icon: typeof icon === 'string' ? icon : '',
      ...(typeof updated === 'number' ? { updated } : {}),
      ...(isPrivate === true ? { private: true } : {}),
    });
  }
  return apps.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

/** The apps whose names may leave the phone: for the sync server and "Share app list". */
export function shareableApps(apps: ReadonlyArray<LauncherApp>): LauncherApp[] {
  return apps.filter(app => app.private !== true);
}
