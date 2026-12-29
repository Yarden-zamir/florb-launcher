import type { FolderKind, ResolvedFolderStyle } from '../folderStyle';
import { folderLayout, tileApps } from '../grid';
import type { DockEntry, FolderOverflow, GridSettings } from '../model';
import type { AppEntry } from '../protocol';
import { Badge, Icon } from '../ui/Icon';
import { MenuIcon } from '../ui/MenuIcon';
import { TileIcon } from '../ui/TileIcon';
import { folderBox, folderRadius, folderSlotArea, iconRadius } from './metrics';

type PressHandler = (event: PointerEvent) => void;

/** A tile in a folder box: a folder's entry, or a recent app (its package name as the id). */
export type Slot = Pick<DockEntry, 'id' | 'tile'>;

/**
 * A folder or the recent apps on the grid (README R31, R48). The box covers the app icons of its cells, not the cells
 * (`folderBox`), with the corner of an app icon, and the name sits where app names sit. At 1 × 1 the box shows a
 * preview of 2 × 2 or 3 × 3 apps (`style.preview`) and opens on tap. Larger, it shows its tiles in the slots of the folder density (R40). Tiles that do
 * not fit go by `overflow`: a preview in the last spot that opens the folder, or scrolling sideways or up and down.
 * `style` (README R85) sets the box colour, rim, corner, name and preview size. A dynamic folder carries a small rule
 * mark in its top left corner, so it stands out from a folder whatever its style.
 */
export function FolderTile({
  kind,
  style,
  name,
  slots,
  overflow,
  w,
  h,
  apps,
  grid,
  iconSize,
  cellW,
  cellH,
  hidden,
  dropping,
  cover,
  note,
  privateImages,
  swipes,
  label,
  pressFolder,
  pressSlot,
  badgeOf,
}: {
  kind: FolderKind;
  style: ResolvedFolderStyle;
  name: string;
  slots: ReadonlyArray<Slot>;
  overflow: FolderOverflow;
  w: number;
  h: number;
  apps: ReadonlyMap<string, AppEntry>;
  grid: GridSettings;
  iconSize: number;
  cellW: number;
  cellH: number;
  /** The id of the slot that drags now: it leaves a gap. */
  hidden: string | null;
  /** The tile drags inside this folder: the gap is where it lands, and it shows the drop place (README R51). */
  dropping: boolean;
  /** The app that a 1 × 1 folder shows instead of its preview: its first app with "Show as its first app" (folderStyle.ts `coverApp`). */
  cover: string | null;
  /** A text in place of the slots, for an empty box (the recent apps without usage access). */
  note?: string;
  /** The page may show shortcut icons and contact photos (TileIcon.tsx). The layout editor may not. */
  privateImages: boolean;
  /** `data-florb-swipe` of the folder: the swipe directions that it has gestures for. */
  swipes: string;
  /** The accessible name of the box. */
  label: string;
  pressFolder: PressHandler;
  pressSlot: (id: string) => PressHandler;
  /** The notification badge of some apps (badges.ts). Without it (the layout editor), no dots. */
  badgeOf?: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  const shape = grid.iconShape;
  const badge = (shown: ReadonlyArray<Slot>) => (badgeOf === undefined ? undefined : badgeOf(shown.flatMap(slot => tileApps(slot.tile))));
  const box = folderBox({ x: 0, y: 0, width: w * cellW, height: h * cellH }, { cellW, cellH, iconSize }, grid.showLabels);
  const corner = folderRadius(style.corner, iconSize, box);
  const side = style.preview;
  const total = badge(slots);
  const swipeAttribute = swipes === '' ? undefined : swipes;
  const icon = (slot: Slot, size: number, withBadge: boolean) => (
    <TileIcon key={slot.id} tile={slot.tile} apps={apps} size={size} shape={shape} privateImages={privateImages} {...(withBadge ? { badge: badge([slot]) ?? null } : {})} />
  );

  let body;
  if (note !== undefined && slots.length === 0) {
    body = <div class="folder-note">{note}</div>;
  } else if (w === 1 && h === 1 && cover !== null) {
    body = (
      <>
        <Icon app={apps.get(cover)} size={box.width} shape={shape} />
        <span class={`cover-mark${kind === 'dynamic' ? ' dynamic' : ''}`}>{kind === 'dynamic' && <MenuIcon name="rules" />}</span>
      </>
    );
  } else if (w === 1 && h === 1) {
    // Inside the padding (5 on each side), the border and the gaps (3); at 2 × 2 the same size as before styles.
    const mini = (box.width - 13 - 3 * (side - 1)) / side;
    body = (
      <div class="mini-grid" style={{ gridTemplateColumns: `repeat(${side}, 1fr)` }}>
        {slots.slice(0, side * side).map(slot => icon(slot, mini, false))}
      </div>
    );
  } else {
    const area = folderSlotArea(box);
    const layout = folderLayout(area.width, area.height, iconSize, { w, h }, grid.folderDensity, slots.length, overflow);
    const slotView = (slot: Slot) => (
      <div
        key={slot.id}
        class={`folder-slot press${slot.id === hidden && dropping ? ' dropping' : ''}`}
        style={{ width: `${layout.slotW}px`, height: `${layout.slotH}px`, opacity: slot.id === hidden && !dropping ? 0 : 1 }}
        onPointerDown={pressSlot(slot.id)}
        role="button"
        tabIndex={0}
        aria-label={slot.tile.kind === 'app' ? (apps.get(slot.tile.packageName)?.label ?? slot.tile.packageName) : slot.tile.label}
      >
        {/* The icon stays while the tile drags: a touch belongs to the element that it started on (press.ts). */}
        {icon(slot, layout.icon, true)}
        {slot.id === hidden && dropping && (
          <div class="drop-slot in-folder" style={{ width: `${layout.icon}px`, height: `${layout.icon}px`, borderRadius: `${iconRadius(slot.tile, shape, layout.icon)}px` }} />
        )}
      </div>
    );
    if (overflow === 'preview') {
      const rest = slots.slice(layout.shown);
      const previewBadge = badge(rest);
      body = (
        <div class="folder-grid">
          {slots.slice(0, layout.shown).map(slotView)}
          {layout.preview && (
            <div
              class="folder-slot press"
              style={{ width: `${layout.slotW}px`, height: `${layout.slotH}px` }}
              onPointerDown={pressFolder}
              role="button"
              tabIndex={0}
              aria-label={`Open ${name}, ${rest.length} more`}
            >
              <div class="icon-box" style={{ width: `${layout.icon}px`, height: `${layout.icon}px` }}>
                <div class="preview-grid" style={{ width: `${layout.icon}px`, height: `${layout.icon}px`, gridTemplateColumns: `repeat(${side}, 1fr)` }}>
                  {rest.slice(0, side * side).map(slot => icon(slot, (layout.icon - 4 * (side - 1)) / side, false))}
                </div>
                {typeof previewBadge === 'string' && <Badge text={previewBadge} size={layout.icon} />}
              </div>
            </div>
          )}
        </div>
      );
    } else if (overflow === 'horizontal') {
      // Sideways scrolling fills each column top to bottom, so the folder pages along like a short app list.
      const columns: Slot[][] = [];
      for (let index = 0; index < slots.length; index += layout.rows) {
        columns.push(slots.slice(index, index + layout.rows));
      }
      body = (
        <div class="folder-scroll-h">
          {columns.map(column => (
            <div key={column[0]?.id} style={{ width: `${layout.slotW}px`, flex: 'none' }}>
              {column.map(slotView)}
            </div>
          ))}
        </div>
      );
    } else {
      body = (
        <div class="folder-scroll-v">
          <div class="folder-grid">{slots.map(slotView)}</div>
        </div>
      );
    }
  }
  const small = w === 1 && h === 1;
  const shownAsCover = small && cover !== null;
  return (
    <div class="folder-wrap press" onPointerDown={pressFolder} role={small ? 'button' : 'group'} tabIndex={small ? 0 : undefined} aria-label={label} data-florb-swipe={swipeAttribute} data-folder-kind={kind}>
      <div
        class={`folder-box${shownAsCover ? ' cover' : ''}${style.border ? '' : ' no-rim'}`}
        style={{
          left: `${box.x}px`,
          top: `${box.y}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
          borderRadius: `${corner}px`,
          ...(style.box === null || shownAsCover ? {} : { background: style.box }),
        }}
      >
        {body}
      </div>
      {/* On the box's corner, outside it like the notification badge, so it never hides an app of the preview. */}
      {kind === 'dynamic' && !shownAsCover && (
        <span class="dynamic-mark" style={{ left: `${box.x + corner * 0.29 - 7}px`, top: `${box.y + corner * 0.29 - 7}px` }}>
          <MenuIcon name="rules" />
        </span>
      )}
      {/* A 1 × 1 box shows the sum of its apps; a larger box shows the dot of each app. */}
      {small && typeof total === 'string' && (
        <span class="folder-badge" style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}>
          <Badge text={total} size={box.width} />
        </span>
      )}
      {box.labelY !== null && !style.hideName && (
        <div class="label folder-label" dir="auto" style={{ top: `${box.labelY}px` }} {...(small ? {} : { role: 'button', tabIndex: 0, 'aria-label': `Open ${name}` })}>
          {name}
        </div>
      )}
    </div>
  );
}
