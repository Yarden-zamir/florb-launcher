/**
 * Florb actions for other apps (README R60): the `florb://` addresses that FlorbActions.kt reads, for the actions list
 * (Settings > Florb actions) and the picker of Android's "create shortcut" flow. The phone checks every address again.
 *
 * Plain TypeScript without DOM types: the tests use it.
 */
import type { MiniSizeName } from './protocol';

/** The mini pane sizes, the same as `MiniSize` in FlorbActions.kt and `MINI_PANE_SIZES` in actions.ts. */
export const MINI_SIZES: ReadonlyArray<{ readonly name: MiniSizeName; readonly label: string }> = [
  { name: 'small', label: 'Small' },
  { name: 'medium', label: 'Medium' },
  { name: 'tall', label: 'Tall' },
  { name: 'large', label: 'As large as the screen allows' },
];

/** What an action needs before it has an address. */
export type ActionNeeds = 'none' | 'pane' | 'miniPane' | 'folder' | 'focus' | 'app';

/** An entry of the actions list. `alias`: the activity alias that apps without links can pick (AndroidManifest.xml). */
export type FlorbActionKind = {
  readonly kind: string;
  readonly label: string;
  readonly needs: ActionNeeds;
  readonly alias?: string;
};

/** Every action, in the order of the list. The same kinds as `FlorbAction` in FlorbActions.kt. */
export const FLORB_ACTIONS: ReadonlyArray<FlorbActionKind> = [
  { kind: 'search', label: 'Search', needs: 'none', alias: 'Search' },
  { kind: 'home', label: 'Go to Home', needs: 'none', alias: 'Home' },
  { kind: 'next', label: 'Next pane', needs: 'none', alias: 'NextPane' },
  { kind: 'previous', label: 'Previous pane', needs: 'none', alias: 'PreviousPane' },
  { kind: 'pane', label: 'Go to a pane', needs: 'pane' },
  { kind: 'miniPane', label: 'Open a pane as a mini pane', needs: 'miniPane' },
  { kind: 'folder', label: 'Open a folder', needs: 'folder' },
  { kind: 'drawer', label: 'Open the app list', needs: 'none', alias: 'AppList' },
  { kind: 'recents', label: 'Show recent apps', needs: 'none', alias: 'RecentApps' },
  { kind: 'gridMenu', label: 'Grid menu', needs: 'none' },
  { kind: 'notifications', label: 'Expand notifications', needs: 'none', alias: 'Notifications' },
  { kind: 'lock', label: 'Lock the screen', needs: 'none', alias: 'LockScreen' },
  { kind: 'lastApp', label: 'Open the last app', needs: 'none', alias: 'LastApp' },
  { kind: 'add', label: 'Add a site', needs: 'none', alias: 'AddSite' },
  { kind: 'focus', label: 'Turn on a focus mode', needs: 'focus' },
  { kind: 'focusOff', label: 'No focus mode', needs: 'none' },
  { kind: 'nextFocus', label: 'Next focus mode', needs: 'none', alias: 'NextFocusMode' },
  { kind: 'settings', label: 'Florb settings', needs: 'none', alias: 'Settings' },
  { kind: 'editor', label: 'Open the layout editor', needs: 'none', alias: 'Editor' },
];

/** The parameters that an action of `needs` other than 'none' takes. */
export type ActionTarget =
  | { readonly needs: 'none' }
  | { readonly needs: 'pane'; readonly x: number; readonly y: number }
  | { readonly needs: 'miniPane'; readonly paneId: string; readonly size: MiniSizeName }
  | { readonly needs: 'folder'; readonly paneId: string; readonly itemId: string }
  /** A focus mode id (README R81). */
  | { readonly needs: 'focus'; readonly mode: string }
  /** An installed app by package name: automations only (README R83). */
  | { readonly needs: 'app'; readonly packageName: string };

const encode = (value: string) => encodeURIComponent(value);

/** The `florb://` address of an action. Throws when the target does not fit the action. */
export function florbUri(action: FlorbActionKind, target: ActionTarget): string {
  if (action.needs !== target.needs) {
    throw new TypeError(`${action.kind} needs ${action.needs}, not ${target.needs}`);
  }
  if (action.kind === 'add') {
    return 'florb://add';
  }
  const base = `florb://action/${action.kind}`;
  switch (target.needs) {
    case 'none':
      return base;
    case 'pane':
      return `${base}?x=${target.x}&y=${target.y}`;
    case 'miniPane':
      return `${base}?pane=${encode(target.paneId)}&size=${target.size}`;
    case 'folder':
      return `${base}?pane=${encode(target.paneId)}&item=${encode(target.itemId)}`;
    case 'focus':
      return `${base}?mode=${encode(target.mode)}`;
    case 'app':
      return `${base}?package=${encode(target.packageName)}`;
  }
}

/** The `am start` line that runs an alias, for apps and scripts that start activities by name. */
export function aliasComponent(action: FlorbActionKind): string | null {
  return action.alias === undefined ? null : `com.yardenzamir.florb/.action.${action.alias}`;
}
