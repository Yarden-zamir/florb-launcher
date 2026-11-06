import type { LauncherApp } from './apps';
import {
  COMMON_SIGN_IN_HOSTS,
  DEFAULT_SETTINGS,
  newId,
  type Config,
  type GridItem,
  type Tile,
} from './config';

/**
 * The first layout, copied from a screenshot of Yarden's previous launcher (2026-11-06): a 5 × 7 grid with
 * folders of 1 × 2, 2 × 1 and 2 × 2. Apps match by name, so an app that is not installed is left out, and a
 * folder with no installed app is left out too.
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

export function seedHome(apps: ReadonlyArray<LauncherApp>): { items: GridItem[]; dock: string[] } {
  const taken = new Set<string>();
  const take = (names: ReadonlyArray<string>) => {
    const app = findApp(apps, names, taken);
    if (app) {
      taken.add(app.packageName);
    }
    return app?.packageName;
  };
  const dock = DOCK.map(take).filter((name): name is string => name !== undefined);
  const items: GridItem[] = [];
  for (const seed of HOME) {
    let tile: Tile | undefined;
    if ('app' in seed) {
      const packageName = take(seed.app);
      tile = packageName ? { kind: 'app', packageName } : undefined;
    } else {
      const folderApps = seed.apps.map(take).filter((name): name is string => name !== undefined);
      tile = folderApps.length > 0 ? { kind: 'folder', name: seed.folder, apps: folderApps } : undefined;
    }
    if (tile) {
      items.push({ id: newId('seed'), col: seed.col, row: seed.row, w: seed.w, h: seed.h, tile });
    }
  }
  return { items, dock };
}

export function seedConfig(apps: ReadonlyArray<LauncherApp>): Config {
  const home = seedHome(apps);
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, columns: 5, rows: 7, dock: home.dock },
    pages: [
      { id: 'home', at: { x: 0, y: 0 }, kind: 'grid', items: home.items },
      { id: 'second', at: { x: 1, y: 0 }, kind: 'grid', items: [] },
      { id: 'drawer', at: { x: 0, y: -1 }, kind: 'drawer' },
      {
        id: 'groceries',
        at: { x: -1, y: 0 },
        kind: 'site',
        label: 'Groceries',
        // The live address still has the old spelling. The renamed app moves to groceries.yarden-zamir.com and sends
        // visits from the old address there, so both are app hosts.
        url: 'https://grocries.yarden-zamir.com/',
        appHosts: ['grocries.yarden-zamir.com', 'groceries.yarden-zamir.com'],
        signInHosts: [...COMMON_SIGN_IN_HOSTS],
        desktopMode: false,
        hiddenElements: [],
      },
      {
        id: 'work-digest',
        at: { x: -2, y: 0 },
        kind: 'site',
        label: 'Work digest',
        url: 'https://work.digest.yarden-zamir.com/',
        appHosts: ['work.digest.yarden-zamir.com'],
        signInHosts: [...COMMON_SIGN_IN_HOSTS],
        desktopMode: false,
        hiddenElements: [],
      },
      {
        id: 'riffle',
        at: { x: -3, y: 0 },
        kind: 'site',
        label: 'Riffle',
        url: 'https://riffle.yarden-zamir.com/',
        appHosts: ['riffle.yarden-zamir.com'],
        signInHosts: [...COMMON_SIGN_IN_HOSTS],
        desktopMode: false,
        hiddenElements: [],
      },
    ],
  };
}
