// Converts a Florb Launcher configuration of version 1 (React Native app grids, until 1.7) to version 2 (panes of
// the bundled launcher web app, 1.8). The grids, the dock and the grid settings move to the stored data of the
// launcher origin (web/launcher/src/model.ts). `bin/florb-remote.mjs convert-v1` runs it against the sync server.
// The app has no code for version 1: this script is the only way from 1 to 2. The result has the shape of today's
// app: the gesture settings go through convert-gestures.mjs.

import { convertGestures } from './convert-gestures.mjs';

export const LAUNCHER_ORIGIN = 'https://appassets.androidplatform.net';
const LAUNCHER_HOST = 'appassets.androidplatform.net';

function launcherPane(page, kind) {
  const home = page.at.x === 0 && page.at.y === 0;
  return {
    id: page.id,
    at: page.at,
    label: kind === 'drawer' ? 'App list' : home ? 'Home' : 'Apps',
    url: `${LAUNCHER_ORIGIN}/launcher/${kind}.html`,
    appHosts: [LAUNCHER_HOST],
    signInHosts: [],
    desktopMode: false,
    hiddenElements: [],
    launcher: true,
  };
}

function item(value) {
  if (value.tile.kind === 'app') {
    return value;
  }
  return { ...value, tile: { kind: 'folder', name: value.tile.name, apps: value.tile.apps, overflow: value.tile.overflow ?? 'preview' } };
}

/** Returns the version 2 configuration. Throws for anything that is not a version 1 configuration. */
export function convertV1(config) {
  if (typeof config !== 'object' || config === null || config.version !== 1 || !Array.isArray(config.pages)) {
    throw new Error(`not a version 1 configuration (version ${JSON.stringify(config?.version)})`);
  }
  const s = config.settings;
  const data = {
    grid: {
      columns: s.columns,
      rows: s.rows,
      iconSize: s.iconSize,
      showLabels: s.showLabels,
      iconShape: s.iconShape,
      dockEnabled: s.dockEnabled,
      pageIndicator: s.pageIndicator,
      lockLayout: s.lockLayout,
      doubleTapToLock: s.doubleTapToLock,
    },
    dock: s.dock,
    drawer: { columns: s.drawerColumns },
  };
  const panes = config.pages.map(page => {
    switch (page.kind) {
      case 'grid':
        data[`pane:${page.id}`] = { items: page.items.map(item) };
        return launcherPane(page, 'grid');
      case 'drawer':
        return launcherPane(page, 'drawer');
      case 'site':
        return {
          id: page.id,
          at: page.at,
          label: page.label,
          url: page.url,
          appHosts: page.appHosts,
          signInHosts: page.signInHosts,
          desktopMode: page.desktopMode,
          hiddenElements: page.hiddenElements ?? [],
          launcher: false,
        };
      default:
        throw new Error(`page ${page.id} has the unknown kind ${JSON.stringify(page.kind)}`);
    }
  });
  return convertGestures({
    version: 2,
    panes,
    settings: {
      hiddenApps: s.hiddenApps,
      appLabels: s.appLabels,
      swipeDownNotifications: s.swipeDownNotifications,
      iconPack: s.iconPack ?? null,
      iconOverrides: s.iconOverrides ?? {},
      iconPackSources: s.iconPackSources ?? {},
    },
    appData: { [LAUNCHER_ORIGIN]: data },
  });
}
