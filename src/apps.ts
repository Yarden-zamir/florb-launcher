import type { WebApp } from './webApps';

type AppEntry = {
  /** Unique in the list. Also the favorites key: the package name, or `web:<id>` for a web app. */
  readonly key: string;
  readonly label: string;
  /** `file://` URI to a cached PNG (written by react-native-launcher-kit), an https URL, or `''`. */
  readonly icon: string;
};

export type AndroidApp = AppEntry & {
  readonly kind: 'android';
  readonly packageName: string;
};

export type WebLauncherApp = AppEntry & {
  readonly kind: 'web';
  readonly webApp: WebApp;
};

export type LauncherApp = AndroidApp | WebLauncherApp;

export function byLabel(a: LauncherApp, b: LauncherApp): number {
  return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
}

export function toWebLauncherApp(webApp: WebApp): WebLauncherApp {
  return {
    kind: 'web',
    key: `web:${webApp.id}`,
    label: webApp.label,
    icon: webApp.icon,
    webApp,
  };
}

/** Keeps only installed-app entries with the fields the UI needs. Drops duplicates by package name. */
export function toLauncherApps(raw: ReadonlyArray<unknown>): AndroidApp[] {
  const seen = new Set<string>();
  const apps: AndroidApp[] = [];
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
      kind: 'android',
      key: packageName,
      label: typeof label === 'string' && label !== '' ? label : packageName,
      packageName,
      icon: typeof icon === 'string' ? icon : '',
    });
  }
  return apps.sort(byLabel);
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
      app.key.toLocaleLowerCase().includes(needle),
  );
}

export function toggleFavorite(
  favorites: ReadonlyArray<string>,
  key: string,
): string[] {
  return favorites.includes(key)
    ? favorites.filter(name => name !== key)
    : [...favorites, key];
}

/**
 * Returns installed favorites in the order the user added them.
 * Favorites of uninstalled apps stay stored, so they come back after a reinstall.
 */
export function favoriteApps(
  apps: ReadonlyArray<LauncherApp>,
  favorites: ReadonlyArray<string>,
): LauncherApp[] {
  const byKey = new Map(apps.map(app => [app.key, app]));
  return favorites.flatMap(name => {
    const app = byKey.get(name);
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
      'Favorites are not a list of app keys',
    );
  }
  return [...new Set(value)];
}
