/** The names of apps and tiles as the editor shows them. */
import type { CanvasTile } from '../../launcher/src/model';
import type { AppEntry } from '../../launcher/src/protocol';
import type { Option } from './ui';

export type Apps = ReadonlyMap<string, AppEntry>;

export function appLabel(apps: Apps, packageName: string): string {
  return apps.get(packageName)?.label ?? packageName;
}

/** Apps as choices of a `Select`. */
export function appOptions(apps: Apps, packageNames: ReadonlyArray<string>): Option[] {
  return packageNames.map(name => [name, appLabel(apps, name)]);
}

export function paneLabel(pane: { readonly label: string }): string {
  return pane.label === '' ? '(no name)' : pane.label;
}

export function tileName(tile: CanvasTile, apps: Apps, panes: ReadonlyArray<{ readonly id: string; readonly label: string }>): string {
  switch (tile.kind) {
    case 'app':
      return appLabel(apps, tile.packageName);
    case 'shortcut':
    case 'contact':
    case 'link':
    case 'unknown':
      return tile.label;
    case 'folder':
    case 'dynamic':
      return `Folder ${tile.name}`;
    case 'text':
      return tile.text;
    case 'glance':
      return 'At a Glance';
    case 'widget':
      return 'Widget';
    case 'portal':
      return `Portal: ${panes.find(pane => pane.id === tile.paneId)?.label ?? 'missing pane'}`;
  }
}
