export type LauncherApp = {
  readonly label: string;
  readonly packageName: string;
  /** `file://` URI to a cached PNG, written by react-native-launcher-kit. */
  readonly icon: string;
};

/** Keeps only entries with the fields the UI needs. Drops duplicates by package name. */
export function toLauncherApps(raw: ReadonlyArray<unknown>): LauncherApp[] {
  const seen = new Set<string>();
  const apps: LauncherApp[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const { label, packageName, icon } = entry as Record<string, unknown>;
    if (
      typeof packageName !== 'string' ||
      packageName === '' ||
      seen.has(packageName)
    ) {
      continue;
    }
    seen.add(packageName);
    apps.push({
      label: typeof label === 'string' && label !== '' ? label : packageName,
      packageName,
      icon: typeof icon === 'string' ? icon : '',
    });
  }
  return apps.sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
  );
}

export function filterApps(
  apps: ReadonlyArray<LauncherApp>,
  query: string,
): ReadonlyArray<LauncherApp> {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return apps;
  }
  return apps.filter(
    app =>
      app.label.toLocaleLowerCase().includes(needle) ||
      app.packageName.toLocaleLowerCase().includes(needle),
  );
}

export function toggleFavorite(
  favorites: ReadonlyArray<string>,
  packageName: string,
): string[] {
  return favorites.includes(packageName)
    ? favorites.filter(name => name !== packageName)
    : [...favorites, packageName];
}

/**
 * Returns installed favorites in the order the user added them.
 * Favorites of uninstalled apps stay stored, so they come back after a reinstall.
 */
export function favoriteApps(
  apps: ReadonlyArray<LauncherApp>,
  favorites: ReadonlyArray<string>,
): LauncherApp[] {
  const byPackage = new Map(apps.map(app => [app.packageName, app]));
  return favorites.flatMap(name => {
    const app = byPackage.get(name);
    return app ? [app] : [];
  });
}

export class CorruptFavoritesError extends Error {}

/** Parses stored favorites. Throws `CorruptFavoritesError` on any unexpected shape. */
export function parseFavorites(raw: string | null): string[] {
  if (raw === null) {
    return [];
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new CorruptFavoritesError('Favorites are not valid JSON');
  }
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
    throw new CorruptFavoritesError(
      'Favorites are not a list of package names',
    );
  }
  return [...new Set(value)];
}
