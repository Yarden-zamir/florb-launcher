import { folderLayout } from '../grid';
import type { FolderTile as Folder, GridSettings } from '../model';
import type { AppEntry } from '../protocol';
import { Badge, Icon, radius } from '../ui/Icon';
import { folderBox } from './metrics';

type PressHandler = (event: PointerEvent) => void;

/**
 * A folder on the grid. At 1 × 1 it shows a preview and opens on tap. Larger, it shows its apps in a dense grid. Apps
 * that do not fit go by the folder's overflow choice: a 2 × 2 preview in the last spot that opens the folder, or
 * scrolling sideways or up and down. The box covers the app icons of its cells, not the cells (`folderBox`, README
 * R48), with the corner of an app icon, and the name sits where app names sit.
 */
export function FolderTile({
  tile,
  w,
  h,
  apps,
  grid,
  iconSize,
  cellW,
  cellH,
  hidden,
  cover,
  swipes,
  pressFolder,
  pressApp,
  badgeOf,
}: {
  tile: Folder;
  w: number;
  h: number;
  apps: ReadonlyMap<string, AppEntry>;
  grid: GridSettings;
  iconSize: number;
  cellW: number;
  cellH: number;
  /** The app of this folder that drags now: it leaves a gap. */
  hidden: string | null;
  /** The app that a 1 × 1 folder shows instead of its preview: the app that its tap opens (actions.ts). */
  cover: string | null;
  /** `data-florb-swipe` of the folder: the swipe directions that it has gestures for. */
  swipes: string;
  pressFolder: PressHandler;
  pressApp: (packageName: string) => PressHandler;
  /** The notification badge of some apps (badges.ts). Without it (the layout editor), no dots. */
  badgeOf?: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  const shape = grid.iconShape;
  const badge = (packageNames: ReadonlyArray<string>) => (badgeOf === undefined ? undefined : badgeOf(packageNames));
  const total = badge(tile.apps);
  const swipeAttribute = swipes === '' ? undefined : swipes;
  if (w === 1 && h === 1 && cover !== null) {
    return (
      <div class="tile press" onPointerDown={pressFolder} aria-label={`Folder ${tile.name}, opens ${apps.get(cover)?.label ?? cover}`} data-florb-swipe={swipeAttribute}>
        <div style={{ position: 'relative' }}>
          <Icon app={apps.get(cover)} size={iconSize} shape={shape} badge={total} />
          <span class="cover-mark" />
        </div>
        {grid.showLabels && <div class="label">{tile.name}</div>}
      </div>
    );
  }
  if (w === 1 && h === 1) {
    const mini = (iconSize - 16) / 2;
    return (
      <div class="tile press" onPointerDown={pressFolder} aria-label={`Folder ${tile.name}`} data-florb-swipe={swipeAttribute}>
        <div class="icon-box" style={{ width: `${iconSize}px`, height: `${iconSize}px` }}>
          <div class="folder-box mini-grid" style={{ width: `${iconSize}px`, height: `${iconSize}px`, borderRadius: `${radius(shape, iconSize)}px` }}>
            {tile.apps.slice(0, 4).map(packageName => (
              <Icon key={packageName} app={apps.get(packageName)} size={mini} shape={shape} />
            ))}
          </div>
          {typeof total === 'string' && <Badge text={total} size={iconSize} />}
        </div>
        {grid.showLabels && <div class="label">{tile.name}</div>}
      </div>
    );
  }
  const box = folderBox({ x: 0, y: 0, width: w * cellW, height: h * cellH }, { cellW, cellH, iconSize }, grid.showLabels);
  const { width: innerW, height: innerH } = box;
  // Inside the padding (4 on each side) and the border, with a pixel to spare.
  const layout = folderLayout(innerW - 12, innerH - 12, iconSize, { w, h }, grid.folderDensity, tile.apps.length, tile.overflow);
  const slot = (packageName: string) => (
    <div
      key={packageName}
      class="folder-slot press"
      style={{ width: `${layout.slotW}px`, height: `${layout.slotH}px`, opacity: packageName === hidden ? 0 : 1 }}
      onPointerDown={pressApp(packageName)}
      aria-label={apps.get(packageName)?.label ?? packageName}
    >
      <Icon app={apps.get(packageName)} size={layout.icon} shape={shape} badge={badge([packageName])} />
    </div>
  );
  let body;
  if (tile.overflow === 'preview') {
    const previewApps = tile.apps.slice(layout.shown, layout.shown + 4);
    const previewBadge = badge(tile.apps.slice(layout.shown));
    body = (
      <div class="folder-grid">
        {tile.apps.slice(0, layout.shown).map(slot)}
        {layout.preview && (
          <div
            class="folder-slot press"
            style={{ width: `${layout.slotW}px`, height: `${layout.slotH}px` }}
            onPointerDown={pressFolder}
            aria-label={`Open folder ${tile.name}, ${tile.apps.length - layout.shown} more apps`}
          >
            <div class="icon-box" style={{ width: `${layout.icon}px`, height: `${layout.icon}px` }}>
              <div class="preview-grid" style={{ width: `${layout.icon}px`, height: `${layout.icon}px` }}>
                {previewApps.map(packageName => (
                  <Icon key={packageName} app={apps.get(packageName)} size={(layout.icon - 4) / 2} shape={shape} />
                ))}
              </div>
              {typeof previewBadge === 'string' && <Badge text={previewBadge} size={layout.icon} />}
            </div>
          </div>
        )}
      </div>
    );
  } else if (tile.overflow === 'horizontal') {
    // Sideways scrolling fills each column top to bottom, so the folder pages along like a short app list.
    const columns: string[][] = [];
    for (let index = 0; index < tile.apps.length; index += layout.rows) {
      columns.push(tile.apps.slice(index, index + layout.rows) as string[]);
    }
    body = (
      <div class="folder-scroll-h">
        {columns.map(column => (
          <div key={column[0]} style={{ width: `${layout.slotW}px`, flex: 'none' }}>
            {column.map(slot)}
          </div>
        ))}
      </div>
    );
  } else {
    body = (
      <div class="folder-scroll-v">
        <div class="folder-grid">{tile.apps.map(slot)}</div>
      </div>
    );
  }
  return (
    <div class="folder-wrap" onPointerDown={pressFolder} data-florb-swipe={swipeAttribute}>
      <div
        class="folder-box"
        style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${innerW}px`, height: `${innerH}px`, borderRadius: `${radius(shape, Math.min(iconSize, innerW, innerH))}px` }}
      >
        {body}
      </div>
      {box.labelY !== null && (
        <div class="label folder-label" style={{ top: `${box.labelY}px` }}>
          {tile.name}
        </div>
      )}
    </div>
  );
}
