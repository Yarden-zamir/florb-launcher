import type { LauncherApp } from './apps';
import { COMMON_SIGN_IN_HOSTS, CONFIG_VERSION, DEFAULT_SETTINGS, launcherPane, type Config } from './config';
import { DEFAULT_DRAWER, DEFAULT_GRID, KEYS, newId, toJson, type DockEntry, type GridItem, type Tile } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';

/**
 * The first layout, copied from a screenshot of Yarden's previous launcher (2026-11-06): a 5 × 7 grid with
 * folders of 1 × 2, 2 × 1 and 2 × 2. Apps match by name, so an app that is not installed is left out, and a
 * folder with no installed app is left out too. The grids, the dock and the grid settings are the stored data of
 * the bundled launcher panes (web/launcher/src/model.ts).
 */

type SeedTile =
  | { readonly app: ReadonlyArray<string> }
  | { readonly folder: string; readonly apps: ReadonlyArray<ReadonlyArray<string>> };

type SeedItem = { readonly col: number; readonly row: number; readonly w: number; readonly h: number } & SeedTile;

/** Each app is a list of names to try, most specific first. */
const HOME: ReadonlyArray<SeedItem> = [
  { col: 3, row: 0, w: 1, h: 1, app: ['Play Store', 'Google Play Store'] },
  {
    col: 4, row: 0, w: 1, h: 2, folder: 'Tools',
    apps: [['Files', 'Files by Google'], ['Drive'], ['Shokz', 'OpenSwim', 'Shokz Connect'], ['Calculator'], ['Drop'], ['Chk']],
  },
  { col: 0, row: 1, w: 1, h: 1, app: ['GitHub'] },
  { col: 1, row: 1, w: 1, h: 1, app: ['כללית', 'Clalit', 'כללית אונליין'] },
  {
    col: 2, row: 1, w: 2, h: 1, folder: 'Shopping',
    apps: [['AliExpress'], ['שופרסל', 'Shufersal'], ['Wolt'], ['Yango Deli', 'Temu', '10bis', 'Cibus']],
  },
  {
    col: 0, row: 2, w: 2, h: 1, folder: 'Auth',
    apps: [['Authenticator', 'Google Authenticator'], ['Microsoft Authenticator', 'Authy'], ['Bitwarden', '1Password', 'Passwords']],
  },
  { col: 2, row: 2, w: 1, h: 1, app: ['Docs', 'Google Docs'] },
  {
    col: 3, row: 2, w: 2, h: 1, folder: 'The Team',
    apps: [['Perplexity', 'Spark'], ['Claude'], ['ChatGPT'], ['Gemini']],
  },
  {
    col: 0, row: 3, w: 1, h: 2, folder: 'Office',
    apps: [['Docs', 'Google Docs'], ['Trello'], ['Sheets', 'Excel'], ['Slides', 'PowerPoint'], ['Keep Notes', 'Keep'], ['Word']],
  },
  { col: 1, row: 3, w: 1, h: 1, app: ['Jira'] },
  { col: 2, row: 3, w: 1, h: 1, app: ['Keep Notes', 'Keep'] },
  {
    col: 3, row: 3, w: 2, h: 2, folder: 'Chat',
    apps: [['Discord'], ['Slack'], ['Telegram'], ['Messages'], ['Gmail'], ['Outlook'], ['WhatsApp'], ['Teams', 'Microsoft Teams'], ['Signal']],
  },
  {
    col: 1, row: 4, w: 2, h: 1, folder: 'Location',
    apps: [['Maps', 'Google Maps'], ['Waze'], ['Moovit'], ['Strava'], ['AllTrails'], ['Komoot']],
  },
  {
    col: 0, row: 5, w: 1, h: 2, folder: 'Finance',
    apps: [['bit', 'ביט'], ['Pepper', 'פפר'], ['Max'], ['Leumi', 'לאומי'], ['Wallet', 'Google Wallet'], ['Isracard', 'Cal', 'PayBox']],
  },
  {
    col: 1, row: 5, w: 1, h: 2, folder: 'Transit',
    apps: [['Egged', 'egg', 'אגד'], ['Moovit'], ['Rav-Kav', 'רב-קו'], ['Gett'], ['Israel Railways', 'רכבת ישראל'], ['Lime']],
  },
  {
    col: 2, row: 5, w: 1, h: 2, folder: 'Time',
    apps: [['To Do', 'Microsoft To Do', 'Tasks'], ['Calendar', 'Google Calendar'], ['Clock']],
  },
  {
    col: 3, row: 5, w: 2, h: 2, folder: 'Media',
    apps: [
      ['YouTube'], ['Pocket Casts', 'Podcasts'], ['Audible'], ['Spotify'], ['YouTube Music'], ['Plex', 'VLC'],
      ['Instagram'], ['Facebook'], ['Bluesky'], ['LinkedIn'], ['Twitch'], ['Netflix'],
    ],
  },
];

const DOCK: ReadonlyArray<ReadonlyArray<string>> = [
  ['Photos', 'Google Photos'],
  ['Camera'],
  ['Chrome'],
  ['WhatsApp'],
];

function normalize(text: string): string {
  return text.trim().toLocaleLowerCase();
}

/** Finds an installed app: an exact label for any of the names first, then a label that starts with one. */
export function findApp(
  apps: ReadonlyArray<LauncherApp>,
  names: ReadonlyArray<string>,
  taken: ReadonlySet<string>,
): LauncherApp | undefined {
  const free = apps.filter(app => !taken.has(app.packageName));
  const wanted = names.map(normalize);
  for (const name of wanted) {
    const exact = free.find(app => normalize(app.label) === name);
    if (exact) {
      return exact;
    }
  }
  for (const name of wanted) {
    const prefix = free.find(app => normalize(app.label).startsWith(name));
    if (prefix) {
      return prefix;
    }
  }
  return undefined;
}

/** A new app tile for a folder or the dock. */
function appEntry(packageName: string): DockEntry {
  return { id: newId('seed'), tile: { kind: 'app', packageName } };
}

export function seedHome(apps: ReadonlyArray<LauncherApp>): { items: GridItem[]; dock: DockEntry[] } {
  const taken = new Set<string>();
  const take = (names: ReadonlyArray<string>) => {
    const app = findApp(apps, names, taken);
    if (app) {
      taken.add(app.packageName);
    }
    return app?.packageName;
  };
  const dock = DOCK.map(take).flatMap(name => (name === undefined ? [] : [appEntry(name)]));
  const items: GridItem[] = [];
  for (const seed of HOME) {
    let tile: Tile | undefined;
    if ('app' in seed) {
      const packageName = take(seed.app);
      tile = packageName ? { kind: 'app', packageName } : undefined;
    } else {
      const folderApps = seed.apps.map(take).filter((name): name is string => name !== undefined);
      tile = folderApps.length > 0 ? { kind: 'folder', name: seed.folder, tiles: folderApps.map(appEntry), overflow: 'preview' } : undefined;
    }
    if (tile) {
      items.push({ id: newId('seed'), col: seed.col, row: seed.row, w: seed.w, h: seed.h, tile });
    }
  }
  return { items, dock };
}

export function seedConfig(apps: ReadonlyArray<LauncherApp>): Config {
  const home = seedHome(apps);
  const site = (id: string, x: number, label: string, host: string) => ({
    id,
    at: { x, y: 0 },
    label,
    url: `https://${host}/`,
    appHosts: [host],
    signInHosts: [...COMMON_SIGN_IN_HOSTS],
    desktopMode: false,
    hiddenElements: [],
    launcher: false,
  });
  return {
    version: CONFIG_VERSION,
    settings: DEFAULT_SETTINGS,
    panes: [
      { ...launcherPane('grid', { x: 0, y: 0 }, 'home'), label: 'Home' },
      launcherPane('grid', { x: 1, y: 0 }, 'second'),
      launcherPane('drawer', { x: 0, y: -1 }, 'drawer'),
      site('groceries', -1, 'Groceries', 'groceries.yarden-zamir.com'),
      site('work-digest', -2, 'Work digest', 'work.digest.yarden-zamir.com'),
      site('riffle', -3, 'Riffle', 'riffle.yarden-zamir.com'),
    ],
    appData: {
      [LAUNCHER_ORIGIN]: {
        [KEYS.grid]: toJson({ ...DEFAULT_GRID, columns: 5, rows: 7 }),
        [KEYS.dock]: toJson(home.dock),
        [KEYS.drawer]: toJson(DEFAULT_DRAWER),
        [KEYS.pane('home')]: toJson({ items: home.items }),
      },
    },
  };
}
