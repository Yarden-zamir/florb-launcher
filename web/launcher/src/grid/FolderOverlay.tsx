import { useEffect, useState } from 'preact/hooks';
import type { FolderTile, GridSettings } from '../model';
import { press } from '../press';
import type { AppEntry } from '../protocol';
import { Icon } from '../ui/Icon';
import { OVERLAY_COLUMNS, OVERLAY_ROWS, PER_PAGE, type OverlayGeometry } from './overlayGeometry';

/**
 * An open folder, full screen over a dimmed launcher: its name (tap to rename) and its apps in pages of 3 × 4, with
 * dots. Swipe sideways between pages. A tap that is not on an app closes it.
 */
export function FolderOverlay({
  tile,
  order,
  apps,
  grid,
  geometry,
  locked,
  hidden,
  leaving,
  onPage,
  pressApp,
  onClose,
  onRename,
  badgeOf,
}: {
  tile: FolderTile;
  /** The apps in the order to show; while an app drags, the order with the gap where it would land. */
  order: ReadonlyArray<string>;
  apps: ReadonlyMap<string, AppEntry>;
  grid: GridSettings;
  geometry: OverlayGeometry;
  locked: boolean;
  hidden: string | null;
  /** The dragged app left the folder: fade out, but keep the elements until the drag ends. */
  leaving: boolean;
  onPage: (page: number) => void;
  pressApp: (packageName: string) => (event: PointerEvent) => void;
  onClose: () => void;
  onRename: (name: string) => void;
  badgeOf: (packageNames: ReadonlyArray<string>) => string | null;
}) {
  const [draft, setDraft] = useState(tile.name);
  const [page, setPage] = useState(0);
  useEffect(() => setDraft(tile.name), [tile.name]);
  const g = geometry;
  const pages = Array.from({ length: Math.max(1, Math.ceil(order.length / PER_PAGE)) }, (_, index) => index);
  const finishRename = () => {
    const name = draft.trim();
    if (name !== '' && name !== tile.name) {
      onRename(name.slice(0, 40));
    } else {
      setDraft(tile.name);
    }
  };
  return (
    <div class={`overlay${leaving ? ' leaving' : ''}`} onPointerDown={event => press(event, { onTap: onClose })}>
      <input
        class="overlay-title"
        style={{ position: 'absolute', top: `${g.titleTop}px` }}
        value={draft}
        readOnly={locked}
        maxLength={40}
        enterKeyHint="done"
        onPointerDown={event => event.stopPropagation()}
        onInput={event => setDraft(event.currentTarget.value)}
        onBlur={finishRename}
        onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
        aria-label="Folder name"
      />
      <div
        class="overlay-pages"
        style={{ position: 'absolute', overflowY: 'hidden', top: `${g.gridTop}px`, left: `${g.left}px`, width: `${g.gridW}px`, height: `${g.slotH * OVERLAY_ROWS}px` }}
        onScroll={event => {
          const next = Math.round(event.currentTarget.scrollLeft / g.gridW);
          if (next !== page) {
            setPage(next);
            onPage(next);
          }
        }}
      >
        {/* Snap points, one per folder page. The apps sit above them at fixed places, so a reorder slides. */}
        {pages.map((_, pageIndex) => (
          <div key={pageIndex} class="overlay-page" style={{ width: `${g.gridW}px`, height: '100%' }} />
        ))}
        {order.map((packageName, index) => {
          const pageIndex = Math.floor(index / PER_PAGE);
          const spot = index % PER_PAGE;
          const x = pageIndex * g.gridW + (spot % OVERLAY_COLUMNS) * g.slotW;
          const y = Math.floor(spot / OVERLAY_COLUMNS) * g.slotH;
          return (
            <div
              key={packageName}
              class="overlay-slot press"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                transform: `translate3d(${x}px, ${y}px, 0)`,
                width: `${g.slotW}px`,
                height: `${g.slotH}px`,
                opacity: packageName === hidden ? 0 : 1,
              }}
              onPointerDown={pressApp(packageName)}
              aria-label={apps.get(packageName)?.label ?? packageName}
            >
              <Icon app={apps.get(packageName)} size={g.icon} shape={grid.iconShape} badge={badgeOf([packageName])} />
              <div class="label">{apps.get(packageName)?.label ?? packageName}</div>
            </div>
          );
        })}
      </div>
      {pages.length > 1 && (
        <div class="overlay-dots" style={{ position: 'absolute', top: `${g.gridTop + g.slotH * OVERLAY_ROWS + 16}px` }}>
          {pages.map((_, index) => (
            <span key={index} class={index === page ? 'on' : ''} />
          ))}
        </div>
      )}
    </div>
  );
}
