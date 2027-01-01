/**
 * "Put on Home as a portal" (README R68) for the settings screen and the layout editor: a portal tile of a pane on the
 * Home grid. The page of the grid does the same from its own menu (GridApp.tsx, "Add pane here…").
 */
import { addPortal } from '../web/launcher/src/grid';
import { InvalidDataError, KEYS, parseLauncherData, toJson } from '../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../web/launcher/src/protocol';
import { isHomePane, launcherPaneKind, type Config } from './config';

type PortalResult = { readonly kind: 'ok'; readonly config: Config } | { readonly kind: 'problem'; readonly message: string };

/** The layout with a new portal of `paneId` on Home, at the free place nearest to the top left, or why not. */
export function withPortalOnHome(config: Config, paneId: string): PortalResult {
  const home = config.panes.find(isHomePane);
  if (home === undefined || launcherPaneKind(home) !== 'grid') {
    return { kind: 'problem', message: 'Home is not an app grid.' };
  }
  if (home.id === paneId) {
    return { kind: 'problem', message: 'Home cannot show itself.' };
  }
  if (!config.panes.some(pane => pane.id === paneId)) {
    return { kind: 'problem', message: 'The layout has no such pane.' };
  }
  const stored = config.appData[LAUNCHER_ORIGIN] ?? {};
  let data;
  try {
    data = parseLauncherData(stored);
  } catch (problem) {
    if (problem instanceof InvalidDataError) {
      return { kind: 'problem', message: `The grid data cannot be read: ${problem.message}` };
    }
    throw problem;
  }
  const items = addPortal(data.panes[home.id]?.items ?? [], { columns: data.grid.columns, rows: data.grid.rows }, paneId, { col: 0, row: 0 });
  if (items === null) {
    return { kind: 'problem', message: 'Home has no free cell. Make room first.' };
  }
  return { kind: 'ok', config: { ...config, appData: { ...config.appData, [LAUNCHER_ORIGIN]: { ...stored, [KEYS.pane(home.id)]: toJson({ ...data.panes[home.id], items }) } } } };
}
