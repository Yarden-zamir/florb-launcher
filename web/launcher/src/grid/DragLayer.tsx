/** What a drag shows over the tiles: the drop place, the drop zones, and the ghost under the finger. */
import type { Ref } from 'preact';
import { resolveFolderStyle, styleOf } from '../folderStyle';
import { entryOf, packageOf, sizeOf } from '../drop';
import { isFolder, type GridSettings } from '../model';
import type { AppEntry } from '../protocol';
import { MenuIcon, type MenuIconName } from '../ui/MenuIcon';
import { TileIcon } from '../ui/TileIcon';
import type { GridNow } from './gridNow';
import { cellBox, dockIcon, dockSlotX, folderBox, folderRadius, iconRadius, tileShape, translate, type Shape } from './metrics';
import type { Drag } from './useGridDrag';

/** The box, the corner and the look of what lands at the drop place (`tileShape`, README R51); null without one. */
function dropShape({ target, source, preview }: Drag, { m, data, layout }: GridNow): { readonly shape: Shape; readonly kind: string } | null {
  const grid = data.grid;
  switch (target?.kind) {
    case 'merge': {
      const onto = layout.items.find(item => item.id === target.itemId);
      if (onto === undefined) {
        return null;
      }
      // The folder that the drop makes, or the folder that takes the tile (README R48), behind the tiles, while the target
      // icon shrinks into it (`.merge-target`). A folder keeps its corner; a new one gets the corner of the folder style.
      const box = folderBox(cellBox(m, onto), m, grid.showLabels);
      const { corner } = isFolder(onto.tile) ? styleOf(grid, onto.tile) : resolveFolderStyle(grid, 'folder', undefined);
      return { shape: { ...box, radius: folderRadius(corner, m.iconSize, box) }, kind: 'merge' };
    }
    case 'cell': {
      const carried = source.from === 'grid' ? source.item : source.entry;
      return { shape: tileShape(m, grid, cellBox(m, { col: target.col, row: target.row, ...sizeOf(source) }), carried.tile, carried.iconScale ?? 1), kind: '' };
    }
    case 'dock': {
      const dragged = entryOf(source);
      const index = preview?.dock.findIndex(entry => entry.id === dragged?.id) ?? -1;
      if (dragged === null || preview === null || index < 0) {
        return null;
      }
      const icon = dockIcon(m, dockSlotX(m, preview.dock.length, index), dragged.iconScale ?? 1);
      return { shape: { ...icon, radius: iconRadius(dragged.tile, grid.iconShape, icon.width) }, kind: '' };
    }
    default:
      return null;
  }
}

export function DropPlace({ drag, now }: { drag: Drag; now: GridNow }) {
  const drop = dropShape(drag, now);
  if (drop === null) {
    return null;
  }
  const { shape, kind } = drop;
  return (
    <div
      class={`drop-slot ${kind}${drag.preview === null ? ' blocked' : ''}`}
      style={{ transform: translate(shape.x, shape.y), width: `${shape.width}px`, height: `${shape.height}px`, borderRadius: `${shape.radius}px` }}
    />
  );
}

const REMOVE_FROM = { folder: 'Remove from folder', dock: 'Remove from dock', grid: 'Remove', list: 'Remove' } as const;

/** The drop zones at the top: Remove, and for an app its App info and Uninstall. */
export function DropZones({ drag, height }: { drag: Drag; height: number }) {
  const zone = (kind: 'remove' | 'info' | 'uninstall', icon: MenuIconName, label: string) => (
    <div class={`zone${kind === 'info' ? ' neutral' : ''}${drag.target?.kind === kind ? ' active' : ''}`}>
      <MenuIcon name={icon} />
      {label}
    </div>
  );
  return (
    <div class="zones" style={{ height: `${height}px` }}>
      {zone('remove', 'remove', REMOVE_FROM[drag.source.from])}
      {packageOf(drag.source) !== null && zone('info', 'info', 'App info')}
      {packageOf(drag.source) !== null && zone('uninstall', 'uninstall', 'Uninstall')}
    </div>
  );
}

/** The ghost has the shape of the tile that it carries: an icon, a folder box, a widget's cells, or a portal's picture. */
export function Ghost({ drag, apps, grid, picture, boxRef }: { drag: Drag; apps: ReadonlyMap<string, AppEntry>; grid: GridSettings; picture: string | null; boxRef: Ref<HTMLDivElement> }) {
  const { source, ghost } = drag;
  const entry = entryOf(source);
  const kind = source.from === 'grid' ? source.item.tile.kind : null;
  return (
    <div ref={boxRef} class="ghost" style={{ width: `${ghost.width}px`, height: `${ghost.height}px` }}>
      {entry !== null ? (
        <div class="ghost-lift">
          <TileIcon tile={entry.tile} apps={apps} size={ghost.width} shape={grid.iconShape} privateImages />
        </div>
      ) : (
        <div class={`ghost-lift ${kind === 'portal' ? 'portal-ghost' : `folder-box${kind === 'widget' ? ' widget-ghost' : ''}`}`} style={{ width: '100%', height: '100%', borderRadius: `${ghost.radius}px` }}>
          {kind === 'portal' && picture !== null && <img src={picture} alt="" />}
        </div>
      )}
    </div>
  );
}
