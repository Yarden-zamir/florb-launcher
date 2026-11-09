/** The one runner of the action system (actions.ts). Every trigger of every launcher page runs its action here. */
import type { Action } from './actions';
import { launch, lockScreen, startShortcut } from './data';
import type { LauncherData } from './model';
import { call, getState, notify } from './store';

/** What only a page can do. A page without a part leaves it out: the action then says so. */
export type PageActions = {
  readonly openFolder?: (itemId: string) => void;
  readonly openGridMenu?: () => void;
  readonly openRecents?: () => void;
  readonly openSearch?: () => void;
};

/**
 * Runs `action`. `from` is the element that the trigger touched, for the launch animation.
 * Every case is here: TypeScript fails the build when a new action kind has no case.
 */
export function runAction(action: Action, data: LauncherData, page: PageActions, from: Element | null = null): void {
  switch (action.kind) {
    case 'none':
      return;
    case 'app':
      if (!getState().apps.some(app => app.packageName === action.packageName)) {
        notify('That app is not installed any more. Change the gesture.');
        return;
      }
      launch(data, action.packageName, from);
      return;
    case 'shortcut':
      startShortcut(action.packageName, action.shortcutId);
      return;
    case 'folder':
      if (page.openFolder === undefined) {
        notify('A folder opens only on its own grid.');
        return;
      }
      page.openFolder(action.itemId);
      return;
    case 'pane': {
      const pane = getState().panes.find(candidate => candidate.id === action.paneId);
      if (pane === undefined) {
        notify('That pane is not on the map any more. Change the gesture.');
        return;
      }
      call({ type: 'showPane', x: pane.x, y: pane.y });
      return;
    }
    case 'miniPane': {
      // The card opens next to the tile that the trigger touched (README R57).
      const box = from?.getBoundingClientRect();
      const anchor = box === undefined ? {} : { anchor: { x: box.x, y: box.y, width: box.width, height: box.height } };
      call({ type: 'openMiniPane', paneId: action.paneId, width: action.width, height: action.height, ...anchor });
      return;
    }
    case 'drawer': {
      const drawer = getState().panes.find(pane => pane.kind === 'drawer');
      if (drawer === undefined) {
        notify('The map has no app list. Add one in the launcher settings.');
        return;
      }
      call({ type: 'showPane', x: drawer.x, y: drawer.y });
      return;
    }
    case 'notifications':
      call({ type: 'expandNotifications' });
      return;
    case 'lock':
      lockScreen();
      return;
    case 'settings':
      call({ type: 'openSettings' });
      return;
    case 'gridMenu':
      if (page.openGridMenu === undefined) {
        notify('The grid menu opens only on an app grid.');
        return;
      }
      page.openGridMenu();
      return;
    case 'recents':
      if (page.openRecents === undefined) {
        notify('The recent apps open only on an app grid.');
        return;
      }
      page.openRecents();
      return;
    case 'lastApp':
      // The phone picks the app: from the launcher, the app used last (FlorbActionActivity.openLastApp).
      call({ type: 'openLastApp' });
      return;
    case 'search':
      if (page.openSearch === undefined) {
        notify('Search opens only on a launcher page.');
        return;
      }
      page.openSearch();
      return;
    default:
      throw new TypeError(`No runner for the action ${JSON.stringify(action satisfies never)}`);
  }
}
